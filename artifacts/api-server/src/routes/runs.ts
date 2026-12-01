import { Router, type IRouter } from "express";
import { getSupabaseClient } from "../lib/supabase-client";
import { GetRunParams, GetRunTrendsSummaryParams } from "@workspace/api-zod";
import {
  fetchIntradayRows,
  deriveIntradaySchedule,
  peakHourByKeyword,
} from "../lib/intraday-schedule";

const router: IRouter = Router();

function mapTrendDirection(trend: string | null): "rising" | "stable" | "falling" {
  const t = (trend ?? "").toLowerCase();
  if (t === "rising" || t === "increasing" || t === "up") return "rising";
  if (t === "declining" || t === "falling" || t === "decreasing" || t === "down") return "falling";
  return "stable";
}

router.get("/runs", async (req, res): Promise<void> => {
  if (!req.isAuthenticated()) { res.status(401).json({ error: "Unauthorized" }); return; }

  try {
    const supabase = await getSupabaseClient();

    const { data: runs, error: runsError } = await supabase
      .from("runs")
      .select("id, run_at, keywords")
      .order("run_at", { ascending: false });

    if (runsError) {
      req.log.error({ supabaseError: runsError }, "Supabase runs query failed");
      res.status(400).json({ error: runsError.message }); return;
    }
    if (!runs || runs.length === 0) { res.json([]); return; }

    const runIds = runs.map((r) => r.id);

    const { data: trends, error: trendsError } = await supabase
      .from("mi_keyword_trends")
      .select("run_id, keyword, overall_avg, trend")
      .in("run_id", runIds);

    if (trendsError) req.log.warn({ supabaseError: trendsError }, "mi_keyword_trends query failed");

    const trendsByRun = new Map<string, Array<{ keyword: string; trend_score: number; trend_direction: "rising" | "stable" | "falling" }>>();
    for (const t of trends ?? []) {
      const arr = trendsByRun.get(t.run_id) ?? [];
      arr.push({
        keyword: t.keyword,
        trend_score: t.overall_avg ?? 0,
        trend_direction: mapTrendDirection(t.trend),
      });
      trendsByRun.set(t.run_id, arr);
    }

    const result = runs.map((run) => {
      // Prefer mi_keyword_trends data; fall back to keywords array on the run itself
      const trendData = trendsByRun.get(run.id);
      const keywords = trendData ?? (Array.isArray(run.keywords) ? run.keywords.map((kw: string) => ({
        keyword: kw,
        trend_score: 0,
        trend_direction: "stable" as const,
      })) : []);

      return {
        id: String(run.id),
        created_at: run.run_at,
        keyword_count: keywords.length,
        keywords,
      };
    });

    res.json(result);
  } catch (err) {
    req.log.error({ err }, "Failed to fetch runs");
    res.status(400).json({ error: err instanceof Error ? err.message : "Failed to fetch runs" });
  }
});

router.get("/runs/:runId/trends-summary", async (req, res): Promise<void> => {
  if (!req.isAuthenticated()) { res.status(401).json({ error: "Unauthorized" }); return; }

  const params = GetRunTrendsSummaryParams.safeParse(req.params);
  if (!params.success) { res.status(400).json({ error: params.error.message }); return; }

  try {
    const supabase = await getSupabaseClient();
    const { data, error } = await supabase
      .from("mi_keyword_trends")
      .select("keyword, overall_avg, trend")
      .eq("run_id", params.data.runId);

    if (error) { res.status(400).json({ error: error.message }); return; }

    const result = (data ?? []).map((t) => ({
      keyword: t.keyword,
      trend_score: t.overall_avg ?? 0,
      trend_direction: mapTrendDirection(t.trend),
    }));

    res.json(result);
  } catch (err) {
    req.log.error({ err }, "Failed to fetch trends summary");
    res.status(400).json({ error: err instanceof Error ? err.message : "Failed to fetch trends" });
  }
});

// Derives an ad schedule from the run's per-keyword intraday demand curve:
// the hours of day with real search demand, fanned out to all seven days,
// ready to drop into a campaign's ad_schedule so it only serves then.
// `?keywords=a,b,c` optionally narrows it to one campaign's keywords.
router.get("/runs/:runId/intraday-schedule", async (req, res): Promise<void> => {
  if (!req.isAuthenticated()) { res.status(401).json({ error: "Unauthorized" }); return; }

  const params = GetRunParams.safeParse(req.params);
  if (!params.success) { res.status(400).json({ error: params.error.message }); return; }

  const keywords = String(req.query.keywords ?? "")
    .split(",")
    .map((k) => k.trim())
    .filter(Boolean);

  try {
    const supabase = await getSupabaseClient();
    const rows = await fetchIntradayRows(
      supabase,
      params.data.runId,
      keywords.length > 0 ? keywords : undefined,
    );
    res.json(deriveIntradaySchedule(rows));
  } catch (err) {
    req.log.error({ err }, "Failed to derive intraday schedule");
    res.status(400).json({ error: err instanceof Error ? err.message : "Failed to derive intraday schedule" });
  }
});

router.get("/runs/:runId", async (req, res): Promise<void> => {
  if (!req.isAuthenticated()) { res.status(401).json({ error: "Unauthorized" }); return; }

  const params = GetRunParams.safeParse(req.params);
  if (!params.success) { res.status(400).json({ error: params.error.message }); return; }

  const { runId } = params.data;

  try {
    const supabase = await getSupabaseClient();

    const [
      { data: run, error: runError },
      { data: trends, error: trendsError },
      { data: volumes, error: volumesError },
      { data: intraday, error: intradayError },
    ] = await Promise.all([
      supabase.from("runs").select("id, run_at, notes, geo").eq("id", runId).single(),
      supabase.from("mi_keyword_trends").select("keyword, overall_avg, recent_interest, peak_month, trend").eq("run_id", runId),
      supabase.from("mi_volume_cascade").select("keyword, delhi_volume, national_volume, ncr_breakdown, area_breakdown").eq("run_id", runId),
      supabase.from("mi_intraday_interest").select("keyword, hour_of_day, interest").eq("run_id", runId),
    ]);

    if (intradayError) req.log.warn({ intradayError }, "mi_intraday_interest query failed");
    const peakHours = peakHourByKeyword(intraday ?? []);

    if (runError || !run) {
      req.log.error({ runError }, "Run not found");
      res.status(404).json({ error: "Run not found" }); return;
    }

    if (trendsError) req.log.warn({ trendsError }, "mi_keyword_trends query failed");
    if (volumesError) req.log.warn({ volumesError }, "mi_volume_cascade query failed");

    // Build volume map keyed by keyword
    const volumeMap = new Map<string, {
      delhi_volume: number;
      national_volume: number;
      city_demand: Array<{ city: string; value: number }>;
      area_demand: Array<{ area: string; value: number }>;
    }>();

    for (const v of volumes ?? []) {
      let city_demand: Array<{ city: string; value: number }> = [];
      let area_demand: Array<{ area: string; value: number }> = [];

      try {
        const ncr = typeof v.ncr_breakdown === "string" ? JSON.parse(v.ncr_breakdown) : (v.ncr_breakdown ?? []);
        city_demand = ncr.map((c: any) => ({ city: c.city, value: c.est_volume ?? c.interest ?? 0 }));
      } catch { /* ignore parse error */ }

      try {
        const area = typeof v.area_breakdown === "string" ? JSON.parse(v.area_breakdown) : (v.area_breakdown ?? []);
        area_demand = area.map((a: any) => ({ area: a.area ?? a.name, value: a.est_volume ?? a.value ?? 0 }));
      } catch { /* ignore parse error */ }

      volumeMap.set(v.keyword, {
        delhi_volume: v.delhi_volume ?? 0,
        national_volume: v.national_volume ?? 0,
        city_demand,
        area_demand,
      });
    }

    const keywords = (trends ?? []).map((t) => {
      const vol = volumeMap.get(t.keyword);
      return {
        keyword: t.keyword,
        trend_score: t.overall_avg ?? 0,
        trend_direction: mapTrendDirection(t.trend),
        delhi_volume: vol?.delhi_volume ?? 0,
        peak_demand_hour: peakHours[t.keyword] ?? null,
        area_demand: vol?.area_demand ?? [],
        city_demand: vol?.city_demand ?? [],
        volume_cascade: vol ? [{ month: t.peak_month ?? "Current", volume: vol.delhi_volume }] : [],
      };
    });

    res.json({
      id: String(run.id),
      created_at: run.run_at,
      strategist_report: run.notes ?? null,
      keywords,
    });
  } catch (err) {
    req.log.error({ err }, "Failed to fetch run detail");
    res.status(400).json({ error: err instanceof Error ? err.message : "Failed to fetch run" });
  }
});

export default router;
