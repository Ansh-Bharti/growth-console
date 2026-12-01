/**
 * Temporary diagnostic route — remove before deploy.
 * GET /api/debug/supabase — introspects the connected Supabase project.
 */
import { Router, type IRouter } from "express";
import { getSupabaseClient } from "../lib/supabase-client";
import { diagnoseGoogleAdsAccount, resolveGeoTargetIds, debugGeoRaw, debugRemoveCampaign, debugGaql } from "../lib/google-ads-client";

const router: IRouter = Router();

router.get("/debug/google-ads/gaql", async (req, res): Promise<void> => {
  if (!req.isAuthenticated()) { res.status(401).json({ error: "Unauthorized" }); return; }
  try {
    res.json(await debugGaql(String(req.query.q ?? "")));
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : String(err) });
  }
});

router.get("/debug/google-ads/resolve-geo", async (req, res): Promise<void> => {
  if (!req.isAuthenticated()) { res.status(401).json({ error: "Unauthorized" }); return; }
  try {
    const names = String(req.query.names ?? "").split(",").filter(Boolean);
    res.json(await resolveGeoTargetIds(names));
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : String(err) });
  }
});

router.post("/debug/google-ads/remove-campaign/:googleCampaignId", async (req, res): Promise<void> => {
  if (!req.isAuthenticated()) { res.status(401).json({ error: "Unauthorized" }); return; }
  try {
    await debugRemoveCampaign(req.params.googleCampaignId);
    res.json({ ok: true });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : String(err) });
  }
});

router.get("/debug/google-ads/geo-raw", async (req, res): Promise<void> => {
  if (!req.isAuthenticated()) { res.status(401).json({ error: "Unauthorized" }); return; }
  try {
    const names = String(req.query.names ?? "").split(",").filter(Boolean);
    res.json(await debugGeoRaw(names));
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : String(err) });
  }
});

router.get("/debug/google-ads", async (req, res): Promise<void> => {
  if (!req.isAuthenticated()) { res.status(401).json({ error: "Unauthorized" }); return; }

  try {
    const result = await diagnoseGoogleAdsAccount();
    res.json(result);
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : String(err) });
  }
});

router.get("/debug/supabase", async (req, res): Promise<void> => {
  if (!req.isAuthenticated()) { res.status(401).json({ error: "Unauthorized" }); return; }

  try {
    const supabase = await getSupabaseClient();

    // List all tables in the public schema
    const { data: tables, error: tablesError } = await supabase
      .from("information_schema.tables")
      .select("table_name")
      .eq("table_schema", "public")
      .eq("table_type", "BASE TABLE");

    const probe = async (table: string) => {
      const { data, error } = await (supabase as any).from(table).select("*").limit(1);
      return { columns: data?.[0] ? Object.keys(data[0]) : null, sample: data?.[0] ?? null, error: error ?? null };
    };

    const probeTables = String(req.query.tables ?? "")
      .split(",")
      .map((t) => t.trim())
      .filter(Boolean);

    const defaults = [
      "runs",
      "mi_keyword_trends",
      "mi_volume_cascade",
      "mi_daily_interest",
      "mi_hourly_interest",
      "mi_intraday_interest",
      "mi_keyword_intraday",
    ];

    const names = probeTables.length > 0 ? probeTables : defaults;
    const probed: Record<string, unknown> = {};
    await Promise.all(
      names.map(async (name) => {
        probed[name] = await probe(name);
      }),
    );

    let intraday: unknown = null;
    const intradayRun = String(req.query.intradayRun ?? "");
    if (intradayRun === "*") {
      const { data, error } = await (supabase as any)
        .from("mi_intraday_interest")
        .select("run_id, keyword, hour_key, hour_of_day, interest")
        .order("id", { ascending: false })
        .limit(5000);
      const byRun: Record<string, { rows: number; keywords: Set<string> }> = {};
      for (const r of data ?? []) {
        byRun[r.run_id] ??= { rows: 0, keywords: new Set() };
        byRun[r.run_id].rows += 1;
        byRun[r.run_id].keywords.add(r.keyword);
      }
      intraday = {
        error: error ?? null,
        totalRows: data?.length ?? 0,
        runs: Object.fromEntries(
          Object.entries(byRun).map(([k, v]) => [k, { rows: v.rows, keywords: [...v.keywords] }]),
        ),
      };
    } else if (intradayRun) {
      const { data, error } = await (supabase as any)
        .from("mi_intraday_interest")
        .select("keyword, hour_key, hour_of_day, interest, estimated_searches, delhi_estimated_searches")
        .eq("run_id", intradayRun)
        .order("keyword")
        .order("hour_key");
      const byKeyword: Record<string, number> = {};
      for (const r of data ?? []) byKeyword[r.keyword] = (byKeyword[r.keyword] ?? 0) + 1;
      intraday = { error: error ?? null, rowCount: data?.length ?? 0, rowsPerKeyword: byKeyword, sample: (data ?? []).slice(0, 60) };
    }

    res.json({ tables: tables ?? null, tablesError: tablesError ?? null, probed, intraday });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : String(err) });
  }
});

export default router;
