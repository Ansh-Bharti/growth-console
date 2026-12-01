import { Router, type IRouter } from "express";
import { db } from "@workspace/db";
import { adCopyTable } from "@workspace/db";
import { eq, and } from "drizzle-orm";
import { getSupabaseClient } from "../lib/supabase-client";
import {
  generateRSACopy,
  generateCreativeCopy,
  type KeywordData,
  type CreativeAdType,
} from "../lib/gemini-client";
import {
  ListAdCopyParams,
  GenerateAdCopyParams,
  UpdateAdCopyParams,
  UpdateAdCopyBody,
  GenerateCreativeCopyParams,
  GenerateCreativeCopyBody,
} from "@workspace/api-zod";

const router: IRouter = Router();

function parseJsonArray(raw: string): string[] {
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function getValidationWarnings(headlines: string[], descriptions: string[]): string[] {
  const warnings: string[] = [];
  headlines.forEach((h, i) => {
    if (h.length > 30) warnings.push(`Headline ${i + 1} exceeds 30 chars (${h.length})`);
  });
  descriptions.forEach((d, i) => {
    if (d.length > 90) warnings.push(`Description ${i + 1} exceeds 90 chars (${d.length})`);
  });
  if (headlines.length < 3) warnings.push("Fewer than 3 headlines (minimum 3 required)");
  if (descriptions.length < 2) warnings.push("Fewer than 2 descriptions (minimum 2 required)");
  return warnings;
}

router.get("/runs/:runId/copy", async (req, res): Promise<void> => {
  if (!req.isAuthenticated()) { res.status(401).json({ error: "Unauthorized" }); return; }

  const params = ListAdCopyParams.safeParse(req.params);
  if (!params.success) { res.status(400).json({ error: params.error.message }); return; }

  const { runId } = params.data;
  const rows = await db.select().from(adCopyTable).where(eq(adCopyTable.runId, runId));

  const result = rows.map((r) => {
    const headlines = parseJsonArray(r.headlines);
    const descriptions = parseJsonArray(r.descriptions);
    return {
      id: r.id,
      run_id: r.runId,
      keyword: r.keyword,
      headlines,
      descriptions,
      validation_warnings: getValidationWarnings(headlines, descriptions),
    };
  });

  res.json(result);
});

// Gemini-generates the text for a Display / Performance Max / Demand Gen
// creative from the run's market data — the image-campaign equivalent of
// /copy/generate. Not persisted: the campaign form fills itself with the
// result and the operator can still edit before staging.
router.post("/runs/:runId/creative-copy/generate", async (req, res): Promise<void> => {
  if (!req.isAuthenticated()) { res.status(401).json({ error: "Unauthorized" }); return; }

  const params = GenerateCreativeCopyParams.safeParse(req.params);
  if (!params.success) { res.status(400).json({ error: params.error.message }); return; }
  const body = GenerateCreativeCopyBody.safeParse(req.body);
  if (!body.success) { res.status(400).json({ error: body.error.message }); return; }

  const { runId } = params.data;
  const adType = body.data.ad_type as CreativeAdType;

  try {
    const supabase = await getSupabaseClient();
    const [{ data: trends }, { data: volumes }, { data: run }] = await Promise.all([
      supabase.from("mi_keyword_trends").select("keyword, overall_avg, trend").eq("run_id", runId),
      supabase.from("mi_volume_cascade").select("keyword, delhi_volume").eq("run_id", runId),
      supabase.from("runs").select("notes").eq("id", runId).single(),
    ]);

    if (!trends || trends.length === 0) {
      res.status(400).json({ error: "No keyword trends found for this run — run market intelligence first" }); return;
    }

    const volumeMap = new Map<string, number>();
    for (const v of volumes ?? []) {
      volumeMap.set(v.keyword, Math.max(volumeMap.get(v.keyword) ?? 0, v.delhi_volume ?? 0));
    }
    const mapDir = (t: string | null) => {
      const s = (t ?? "").toLowerCase();
      if (s === "rising" || s === "increasing") return "rising";
      if (s === "declining" || s === "falling" || s === "decreasing") return "falling";
      return "stable" as const;
    };
    const keywords: KeywordData[] = trends.map((t) => ({
      keyword: t.keyword,
      trend_score: t.overall_avg ?? 0,
      trend_direction: mapDir(t.trend),
      delhi_volume: volumeMap.get(t.keyword) ?? 0,
    }));

    const copy = await generateCreativeCopy(adType, keywords, (run as any)?.notes ?? undefined);
    res.json(copy);
  } catch (err) {
    req.log.error({ err }, "Failed to generate creative copy");
    res.status(400).json({ error: err instanceof Error ? err.message : "Failed to generate creative copy" });
  }
});

router.post("/runs/:runId/copy/generate", async (req, res): Promise<void> => {
  if (!req.isAuthenticated()) { res.status(401).json({ error: "Unauthorized" }); return; }

  const params = GenerateAdCopyParams.safeParse(req.params);
  if (!params.success) { res.status(400).json({ error: params.error.message }); return; }

  const { runId } = params.data;

  try {
    // Fetch keyword data from Supabase
    const supabase = await getSupabaseClient();
    const [{ data: trends }, { data: volumes }, { data: run }] = await Promise.all([
      supabase.from("mi_keyword_trends").select("keyword, overall_avg, trend").eq("run_id", runId),
      supabase.from("mi_volume_cascade").select("keyword, delhi_volume").eq("run_id", runId),
      supabase.from("runs").select("notes").eq("id", runId).single(),
    ]);

    if (!trends || trends.length === 0) {
      res.status(400).json({ error: "No keyword trends found for this run" }); return;
    }

    const volumeMap = new Map<string, number>();
    for (const v of volumes ?? []) {
      volumeMap.set(v.keyword, Math.max(volumeMap.get(v.keyword) ?? 0, v.delhi_volume ?? 0));
    }

    const mapDir = (t: string | null) => {
      const s = (t ?? "").toLowerCase();
      if (s === "rising" || s === "increasing") return "rising";
      if (s === "declining" || s === "falling" || s === "decreasing") return "falling";
      return "stable" as const;
    };

    const keywords: KeywordData[] = trends.map((t) => ({
      keyword: t.keyword,
      trend_score: t.overall_avg ?? 0,
      trend_direction: mapDir(t.trend),
      delhi_volume: volumeMap.get(t.keyword) ?? 0,
      strategist_report: (run as any)?.notes ?? undefined,
    }));

    const generated = await generateRSACopy(keywords);

    // Upsert into our local DB
    const results = [];
    for (const item of generated) {
      const [existing] = await db
        .select()
        .from(adCopyTable)
        .where(and(eq(adCopyTable.runId, runId), eq(adCopyTable.keyword, item.keyword)));

      if (existing) {
        const [updated] = await db
          .update(adCopyTable)
          .set({
            headlines: JSON.stringify(item.headlines),
            descriptions: JSON.stringify(item.descriptions),
          })
          .where(eq(adCopyTable.id, existing.id))
          .returning();
        results.push(updated);
      } else {
        const [inserted] = await db
          .insert(adCopyTable)
          .values({
            runId,
            keyword: item.keyword,
            headlines: JSON.stringify(item.headlines),
            descriptions: JSON.stringify(item.descriptions),
          })
          .returning();
        results.push(inserted);
      }
    }

    res.json(
      results.map((r) => {
        const headlines = parseJsonArray(r.headlines);
        const descriptions = parseJsonArray(r.descriptions);
        const match = generated.find((g) => g.keyword === r.keyword);
        return {
          id: r.id,
          run_id: r.runId,
          keyword: r.keyword,
          headlines,
          descriptions,
          validation_warnings: match?.validation_warnings ?? getValidationWarnings(headlines, descriptions),
        };
      })
    );
  } catch (err) {
    req.log.error({ err }, "Failed to generate ad copy");
    res.status(400).json({ error: err instanceof Error ? err.message : "Failed to generate copy" });
  }
});

router.put("/copy/:copyId", async (req, res): Promise<void> => {
  if (!req.isAuthenticated()) { res.status(401).json({ error: "Unauthorized" }); return; }

  const params = UpdateAdCopyParams.safeParse(req.params);
  if (!params.success) { res.status(400).json({ error: params.error.message }); return; }

  const body = UpdateAdCopyBody.safeParse(req.body);
  if (!body.success) { res.status(400).json({ error: body.error.message }); return; }

  // Hard cap — Google Ads rejects any RSA description over 90 characters at
  // staging time, so refuse to persist a violation here rather than saving
  // it and letting the failure surface later against the real API.
  const overLimit = body.data.descriptions
    .map((d, i) => ({ i, len: d.length }))
    .filter((d) => d.len > 90);
  if (overLimit.length > 0) {
    res.status(400).json({
      error: `Description(s) exceed the 90-character Google Ads limit: ${overLimit
        .map((d) => `#${d.i + 1} is ${d.len} chars`)
        .join(", ")}`,
    });
    return;
  }

  const [updated] = await db
    .update(adCopyTable)
    .set({
      headlines: JSON.stringify(body.data.headlines),
      descriptions: JSON.stringify(body.data.descriptions),
    })
    .where(eq(adCopyTable.id, params.data.copyId))
    .returning();

  if (!updated) { res.status(404).json({ error: "Ad copy not found" }); return; }

  const headlines = parseJsonArray(updated.headlines);
  const descriptions = parseJsonArray(updated.descriptions);

  res.json({
    id: updated.id,
    run_id: updated.runId,
    keyword: updated.keyword,
    headlines,
    descriptions,
    validation_warnings: getValidationWarnings(headlines, descriptions),
  });
});

export default router;
