import { Router, type IRouter } from "express";
import { db } from "@workspace/db";
import {
  campaignsTable,
  campaignBudgetsTable,
  budgetAllocationsTable,
  campaignTargetingTable,
  campaignCreativeTable,
  campaignAssetsTable,
  publishActionsTable,
  adCopyTable,
} from "@workspace/db";
import { eq, sql, and } from "drizzle-orm";
import {
  stageCampaign,
  stageDisplayCampaign,
  stagePerformanceMaxCampaign,
  stageDemandGenCampaign,
  enableCampaign,
  getAccountBudget,
  getDisapprovals,
  type AdGroupSpec,
  type CampaignTargetingSpec,
  type CampaignCreativeSpec,
  type CampaignAssetSpec,
} from "../lib/google-ads-client";
import { getSupabaseClient } from "../lib/supabase-client";
import {
  BRAND_LOGO_BASE64,
  BRAND_LOGO_MIME_TYPE,
  BRAND_LOGO_FILE_NAME,
} from "../brand/brand-logo";
import {
  CreateCampaignBody,
  GetCampaignParams,
  GetCampaignAllocationsParams,
  UpdateCampaignAllocationsParams,
  UpdateCampaignAllocationsBody,
  GetCampaignPreviewParams,
  StageCampaignParams,
  EnableCampaignParams,
  EnableCampaignBody,
  ListCampaignActionsParams,
  GetCampaignTargetingParams,
  UpdateCampaignTargetingParams,
  UpdateCampaignTargetingBody,
} from "@workspace/api-zod";

const router: IRouter = Router();

function parseJsonArray(raw: string): string[] {
  try {
    return JSON.parse(raw);
  } catch {
    return [];
  }
}

// Default geo targeting for a new campaign — the Delhi-NCR cities the
// market intelligence pipeline already reports per-keyword demand for
// (see mi_volume_cascade's ncr_breakdown in routes/runs.ts).
const DEFAULT_GEO_TARGETS = ["Delhi", "Gurgaon", "Noida", "Ghaziabad", "Faridabad"];

type CampaignTargetingOut = {
  geo_targets: string[];
  device_bid_modifiers: { mobile: number; desktop: number; tablet: number };
  ad_schedule: Array<{ day_of_week: string; start_hour: number; end_hour: number }>;
};

function defaultTargeting(): CampaignTargetingOut {
  return {
    geo_targets: DEFAULT_GEO_TARGETS,
    device_bid_modifiers: { mobile: 1, desktop: 1, tablet: 1 },
    ad_schedule: [],
  };
}

async function getTargetingForCampaign(campaignId: string): Promise<CampaignTargetingOut> {
  const [row] = await db
    .select()
    .from(campaignTargetingTable)
    .where(eq(campaignTargetingTable.campaignId, campaignId));
  if (!row) return defaultTargeting();
  return {
    geo_targets: JSON.parse(row.geoTargets),
    device_bid_modifiers: {
      mobile: Number(row.deviceBidModifierMobile),
      desktop: Number(row.deviceBidModifierDesktop),
      tablet: Number(row.deviceBidModifierTablet),
    },
    ad_schedule: JSON.parse(row.adSchedule),
  };
}

// ─── GET /campaigns/summary ────────────────────────────────────────────────
router.get("/campaigns/summary", async (req, res): Promise<void> => {
  if (!req.isAuthenticated()) {
    res.status(401).json({ error: "Unauthorized" });
    return;
  }

  const rows = await db
    .select({ status: campaignsTable.status })
    .from(campaignsTable);
  const counts = {
    total: rows.length,
    draft: 0,
    staged: 0,
    live: 0,
    paused: 0,
  };
  for (const r of rows) {
    const s = r.status as keyof typeof counts;
    if (s in counts) counts[s]++;
  }
  res.json(counts);
});

// ─── GET /campaigns/account-budget ─────────────────────────────────────────
router.get("/campaigns/account-budget", async (req, res): Promise<void> => {
  if (!req.isAuthenticated()) {
    res.status(401).json({ error: "Unauthorized" });
    return;
  }

  try {
    const budget = await getAccountBudget();
    res.json({
      available_to_spend: budget.availableToSpend,
      currency: budget.currency,
      approved_spending_limit: budget.approvedSpendingLimit,
      amount_served: budget.amountServed,
    });
  } catch (err) {
    req.log.error({ err }, "Failed to fetch account budget");
    res.status(400).json({
      error: err instanceof Error ? err.message : "Failed to fetch account budget",
    });
  }
});

// ─── GET/PUT /campaigns/:campaignId/targeting ──────────────────────────────
router.get("/campaigns/:campaignId/targeting", async (req, res): Promise<void> => {
  if (!req.isAuthenticated()) {
    res.status(401).json({ error: "Unauthorized" });
    return;
  }

  const params = GetCampaignTargetingParams.safeParse(req.params);
  if (!params.success) {
    res.status(400).json({ error: params.error.message });
    return;
  }

  res.json(await getTargetingForCampaign(params.data.campaignId));
});

router.put("/campaigns/:campaignId/targeting", async (req, res): Promise<void> => {
  if (!req.isAuthenticated()) {
    res.status(401).json({ error: "Unauthorized" });
    return;
  }

  const params = UpdateCampaignTargetingParams.safeParse(req.params);
  if (!params.success) {
    res.status(400).json({ error: params.error.message });
    return;
  }

  const body = UpdateCampaignTargetingBody.safeParse(req.body);
  if (!body.success) {
    res.status(400).json({ error: body.error.message });
    return;
  }

  const { campaignId } = params.data;
  const { geo_targets, device_bid_modifiers, ad_schedule } = body.data;

  await db
    .insert(campaignTargetingTable)
    .values({
      campaignId,
      geoTargets: JSON.stringify(geo_targets),
      deviceBidModifierMobile: String(device_bid_modifiers.mobile),
      deviceBidModifierDesktop: String(device_bid_modifiers.desktop),
      deviceBidModifierTablet: String(device_bid_modifiers.tablet),
      adSchedule: JSON.stringify(ad_schedule),
    })
    .onConflictDoUpdate({
      target: campaignTargetingTable.campaignId,
      set: {
        geoTargets: JSON.stringify(geo_targets),
        deviceBidModifierMobile: String(device_bid_modifiers.mobile),
        deviceBidModifierDesktop: String(device_bid_modifiers.desktop),
        deviceBidModifierTablet: String(device_bid_modifiers.tablet),
        adSchedule: JSON.stringify(ad_schedule),
        updatedAt: new Date(),
      },
    });

  res.json(await getTargetingForCampaign(campaignId));
});

// ─── GET /campaigns ────────────────────────────────────────────────────────
router.get("/campaigns", async (req, res): Promise<void> => {
  if (!req.isAuthenticated()) {
    res.status(401).json({ error: "Unauthorized" });
    return;
  }

  const campaigns = await db
    .select()
    .from(campaignsTable)
    .orderBy(sql`${campaignsTable.createdAt} DESC`);

  res.json(
    campaigns.map((c) => ({
      id: c.id,
      run_id: c.runId,
      name: c.name,
      ad_type: c.adType,
      bidding_strategy: c.biddingStrategy,
      status: c.status,
      google_campaign_id: c.googleCampaignId ?? null,
      created_at: c.createdAt.toISOString(),
    })),
  );
});

// ─── POST /campaigns ────────────────────────────────────────────────────────
router.post("/campaigns", async (req, res): Promise<void> => {
  if (!req.isAuthenticated()) {
    res.status(401).json({ error: "Unauthorized" });
    return;
  }

  const body = CreateCampaignBody.safeParse(req.body);
  if (!body.success) {
    res.status(400).json({ error: body.error.message });
    return;
  }

  const [campaign] = await db
    .insert(campaignsTable)
    .values({
      runId: body.data.run_id,
      name: body.data.name,
      adType: body.data.ad_type ?? "SEARCH",
      biddingStrategy: body.data.bidding_strategy,
    })
    .returning();

  res.status(201).json({
    id: campaign.id,
    run_id: campaign.runId,
    name: campaign.name,
    ad_type: campaign.adType,
    bidding_strategy: campaign.biddingStrategy,
    status: campaign.status,
    google_campaign_id: campaign.googleCampaignId ?? null,
    created_at: campaign.createdAt.toISOString(),
  });
});

// ─── GET /campaigns/:campaignId ────────────────────────────────────────────
router.get("/campaigns/:campaignId", async (req, res): Promise<void> => {
  if (!req.isAuthenticated()) {
    res.status(401).json({ error: "Unauthorized" });
    return;
  }

  const params = GetCampaignParams.safeParse(req.params);
  if (!params.success) {
    res.status(400).json({ error: params.error.message });
    return;
  }

  const [campaign] = await db
    .select()
    .from(campaignsTable)
    .where(eq(campaignsTable.id, params.data.campaignId));

  if (!campaign) {
    res.status(404).json({ error: "Campaign not found" });
    return;
  }

  const [budget] = await db
    .select()
    .from(campaignBudgetsTable)
    .where(eq(campaignBudgetsTable.campaignId, campaign.id));

  const allocations = await db
    .select()
    .from(budgetAllocationsTable)
    .where(eq(budgetAllocationsTable.campaignId, campaign.id));

  res.json({
    id: campaign.id,
    run_id: campaign.runId,
    name: campaign.name,
    ad_type: campaign.adType,
    bidding_strategy: campaign.biddingStrategy,
    status: campaign.status,
    google_campaign_id: campaign.googleCampaignId ?? null,
    created_at: campaign.createdAt.toISOString(),
    budget: budget
      ? { total_budget: Number(budget.totalBudget), currency: budget.currency }
      : { total_budget: 0, currency: "INR" },
    allocations: allocations.map((a) => ({
      keyword: a.keyword,
      ad_group_name: a.adGroupName,
      allocated_amount: Number(a.allocatedAmount),
      pct_of_total: Number(a.pctOfTotal),
      match_type: a.matchType,
    })),
  });
});

// ─── GET /campaigns/:campaignId/allocations ──────────────────────────────
router.get(
  "/campaigns/:campaignId/allocations",
  async (req, res): Promise<void> => {
    if (!req.isAuthenticated()) {
      res.status(401).json({ error: "Unauthorized" });
      return;
    }

    const params = GetCampaignAllocationsParams.safeParse(req.params);
    if (!params.success) {
      res.status(400).json({ error: params.error.message });
      return;
    }

    const { campaignId } = params.data;

    const [campaign] = await db
      .select()
      .from(campaignsTable)
      .where(eq(campaignsTable.id, campaignId));
    if (!campaign) {
      res.status(404).json({ error: "Campaign not found" });
      return;
    }

    const [budget] = await db
      .select()
      .from(campaignBudgetsTable)
      .where(eq(campaignBudgetsTable.campaignId, campaignId));
    const allocations = await db
      .select()
      .from(budgetAllocationsTable)
      .where(eq(budgetAllocationsTable.campaignId, campaignId));

    // If no allocations yet, try to compute defaults from Supabase volume data
    if (allocations.length === 0 && budget) {
      try {
        const supabase = await getSupabaseClient();
        const { data: volumes } = await supabase
          .from("mi_volume_cascade")
          .select("keyword, delhi_volume")
          .eq("run_id", campaign.runId);

        if (volumes && volumes.length > 0) {
          // Aggregate max delhi_volume per keyword
          const kwVol = new Map<string, number>();
          for (const v of volumes) {
            kwVol.set(
              v.keyword,
              Math.max(kwVol.get(v.keyword) ?? 0, v.delhi_volume ?? 0),
            );
          }

          const totalVol =
            Array.from(kwVol.values()).reduce((a, b) => a + b, 0) || 1;
          const FLOOR_PCT = 5;
          const keywords = Array.from(kwVol.entries());
          const n = keywords.length;
          const floorTotal = n * FLOOR_PCT;
          const remaining = 100 - floorTotal;

          const totalBudget = Number(budget.totalBudget);
          const proposed = keywords.map(([kw, vol]) => {
            const pct = Math.max(
              FLOOR_PCT,
              FLOOR_PCT + (vol / totalVol) * remaining,
            );
            return {
              keyword: kw,
              ad_group_name: `${campaign.name} - ${kw}`,
              pct_of_total: Math.round(pct * 100) / 100,
              allocated_amount:
                Math.round((pct / 100) * totalBudget * 100) / 100,
            };
          });

          // Normalize to exactly 100%
          const sum = proposed.reduce((a, p) => a + p.pct_of_total, 0);
          if (Math.abs(sum - 100) > 0.01) {
            const scale = 100 / sum;
            proposed.forEach((p) => {
              p.pct_of_total = Math.round(p.pct_of_total * scale * 100) / 100;
              p.allocated_amount =
                Math.round((p.pct_of_total / 100) * totalBudget * 100) / 100;
            });
          }

          res.json({
            total_budget: totalBudget,
            currency: budget.currency,
            allocations: proposed,
          });
          return;
        }
      } catch (err) {
        req.log.warn(
          { err },
          "Could not compute volume-based allocation defaults",
        );
      }
    }

    res.json({
      total_budget: budget ? Number(budget.totalBudget) : 0,
      currency: budget?.currency ?? "INR",
      allocations: allocations.map((a) => ({
        keyword: a.keyword,
        ad_group_name: a.adGroupName,
        allocated_amount: Number(a.allocatedAmount),
        pct_of_total: Number(a.pctOfTotal),
        match_type: a.matchType,
      })),
    });
  },
);

// ─── PUT /campaigns/:campaignId/allocations ──────────────────────────────
router.put(
  "/campaigns/:campaignId/allocations",
  async (req, res): Promise<void> => {
    if (!req.isAuthenticated()) {
      res.status(401).json({ error: "Unauthorized" });
      return;
    }

    const params = UpdateCampaignAllocationsParams.safeParse(req.params);
    if (!params.success) {
      res.status(400).json({ error: params.error.message });
      return;
    }

    const body = UpdateCampaignAllocationsBody.safeParse(req.body);
    if (!body.success) {
      res.status(400).json({ error: body.error.message });
      return;
    }

    const { campaignId } = params.data;
    const { total_budget, currency, allocations } = body.data;

    // Display/Performance Max don't split budget across keywords — they're
    // one asset group per campaign — so only enforce the 100% rule when
    // allocations are actually being set (Search).
    if (allocations.length > 0) {
      const totalPct = allocations.reduce((a, b) => a + b.pct_of_total, 0);
      if (Math.abs(totalPct - 100) > 1) {
        res.status(400).json({
          error: `Allocations must sum to 100% (got ${totalPct.toFixed(2)}%)`,
        });
        return;
      }
    }

    // Upsert budget
    await db
      .insert(campaignBudgetsTable)
      .values({ campaignId, totalBudget: String(total_budget), currency })
      .onConflictDoUpdate({
        target: campaignBudgetsTable.campaignId,
        set: { totalBudget: String(total_budget), currency },
      });

    // Replace allocations
    await db
      .delete(budgetAllocationsTable)
      .where(eq(budgetAllocationsTable.campaignId, campaignId));
    if (allocations.length > 0) {
      await db.insert(budgetAllocationsTable).values(
        allocations.map((a) => ({
          campaignId,
          keyword: a.keyword,
          adGroupName: a.ad_group_name,
          allocatedAmount: String(a.allocated_amount),
          pctOfTotal: String(a.pct_of_total),
          matchType: a.match_type ?? "BROAD",
        })),
      );
    }

    res.json({ total_budget, currency, allocations });
  },
);

// ─── GET /campaigns/:campaignId/preview ──────────────────────────────────
router.get(
  "/campaigns/:campaignId/preview",
  async (req, res): Promise<void> => {
    if (!req.isAuthenticated()) {
      res.status(401).json({ error: "Unauthorized" });
      return;
    }

    const params = GetCampaignPreviewParams.safeParse(req.params);
    if (!params.success) {
      res.status(400).json({ error: params.error.message });
      return;
    }

    const { campaignId } = params.data;

    const [campaign] = await db
      .select()
      .from(campaignsTable)
      .where(eq(campaignsTable.id, campaignId));
    if (!campaign) {
      res.status(404).json({ error: "Campaign not found" });
      return;
    }

    const [budget] = await db
      .select()
      .from(campaignBudgetsTable)
      .where(eq(campaignBudgetsTable.campaignId, campaignId));

    const campaignOut = {
      id: campaign.id,
      run_id: campaign.runId,
      name: campaign.name,
      bidding_strategy: campaign.biddingStrategy,
      ad_type: campaign.adType,
      status: campaign.status,
      google_campaign_id: campaign.googleCampaignId ?? null,
      created_at: campaign.createdAt.toISOString(),
    };
    const budgetOut = budget
      ? { total_budget: Number(budget.totalBudget), currency: budget.currency }
      : { total_budget: 0, currency: "INR" };

    if (campaign.adType !== "SEARCH") {
      const [creativeRow] = await db
        .select()
        .from(campaignCreativeTable)
        .where(eq(campaignCreativeTable.campaignId, campaignId));
      const assetRows = await db
        .select()
        .from(campaignAssetsTable)
        .where(eq(campaignAssetsTable.campaignId, campaignId));

      res.json({
        campaign: campaignOut,
        budget: budgetOut,
        ad_groups: [],
        creative: creativeRow
          ? {
              business_name: creativeRow.businessName,
              headlines: parseJsonArray(creativeRow.headlines),
              long_headlines: parseJsonArray(creativeRow.longHeadlines),
              descriptions: parseJsonArray(creativeRow.descriptions),
              final_url: creativeRow.finalUrl,
            }
          : { business_name: "", headlines: [], long_headlines: [], descriptions: [], final_url: "" },
        assets: assetRows.map((a) => ({
          id: a.id,
          asset_type: a.assetType,
          mime_type: a.mimeType,
          file_name: a.fileName,
          data_url: `data:${a.mimeType};base64,${a.imageData}`,
        })),
      });
      return;
    }

    const allocations = await db
      .select()
      .from(budgetAllocationsTable)
      .where(eq(budgetAllocationsTable.campaignId, campaignId));
    const adCopies = await db
      .select()
      .from(adCopyTable)
      .where(eq(adCopyTable.runId, campaign.runId));

    const copyMap = new Map(adCopies.map((c) => [c.keyword, c]));

    const adGroups = allocations.map((a) => {
      const copy = copyMap.get(a.keyword);
      return {
        name: a.adGroupName,
        keyword: a.keyword,
        allocated_budget: Number(a.allocatedAmount),
        match_type: a.matchType,
        headlines: copy ? parseJsonArray(copy.headlines) : [],
        descriptions: copy ? parseJsonArray(copy.descriptions) : [],
      };
    });

    res.json({
      campaign: campaignOut,
      budget: budgetOut,
      ad_groups: adGroups,
    });
  },
);

// ─── POST /campaigns/:campaignId/stage ────────────────────────────────────
router.post("/campaigns/:campaignId/stage", async (req, res): Promise<void> => {
  if (!req.isAuthenticated()) {
    res.status(401).json({ error: "Unauthorized" });
    return;
  }

  const params = StageCampaignParams.safeParse(req.params);
  if (!params.success) {
    res.status(400).json({ error: params.error.message });
    return;
  }

  const { campaignId } = params.data;

  const [campaign] = await db
    .select()
    .from(campaignsTable)
    .where(eq(campaignsTable.id, campaignId));
  if (!campaign) {
    res.status(404).json({ error: "Campaign not found" });
    return;
  }
  if (campaign.status === "staged" || campaign.status === "live") {
    res.status(400).json({ error: "Campaign is already staged or live" });
    return;
  }

  const [budget] = await db
    .select()
    .from(campaignBudgetsTable)
    .where(eq(campaignBudgetsTable.campaignId, campaignId));
  if (!budget) {
    res.status(400).json({ error: "Budget not configured" });
    return;
  }

  const targeting = await getTargetingForCampaign(campaignId);
  const targetingSpec: CampaignTargetingSpec = {
    geoTargets: targeting.geo_targets,
    deviceBidModifiers: targeting.device_bid_modifiers,
    adSchedule: targeting.ad_schedule.map((b) => ({
      dayOfWeek: b.day_of_week,
      startHour: b.start_hour,
      endHour: b.end_hour,
    })),
  };

  const totalDailyMicros = Math.round(Number(budget.totalBudget) * 1_000_000);
  // Google Ads requires campaign and budget names to be unique account-wide,
  // and staging isn't transactional — a prior attempt that failed partway
  // (e.g. budget created, then a later step rejected) leaves an orphaned
  // budget behind with that name, so every retry needs a fresh one.
  const googleAdsCampaignName = `${campaign.name} — ${campaignId.slice(0, 8)}-${Date.now().toString(36)}`;

  const finishStaging = async (googleCampaignId: string, unresolvedGeoTargets: string[], adGroupsCreated: number) => {
    await db
      .update(campaignsTable)
      .set({ status: "staged", googleCampaignId })
      .where(eq(campaignsTable.id, campaignId));

    const performedBy = req.user?.id ?? "unknown";
    await db.insert(publishActionsTable).values({ campaignId, action: "staged", performedBy });

    const warnings =
      unresolvedGeoTargets.length > 0
        ? [`Could not resolve these locations to a Google Ads city target, so they were not applied: ${unresolvedGeoTargets.join(", ")}`]
        : undefined;

    res.json({
      campaign_id: campaignId,
      google_campaign_id: googleCampaignId,
      ad_groups_created: adGroupsCreated,
      status: "staged",
      ...(warnings ? { warnings } : {}),
    });
  };

  if (
    campaign.adType === "DISPLAY" ||
    campaign.adType === "PERFORMANCE_MAX" ||
    campaign.adType === "DEMAND_GEN"
  ) {
    const [creativeRow] = await db
      .select()
      .from(campaignCreativeTable)
      .where(eq(campaignCreativeTable.campaignId, campaignId));
    const assetRows = await db
      .select()
      .from(campaignAssetsTable)
      .where(eq(campaignAssetsTable.campaignId, campaignId));

    if (!creativeRow) {
      res.status(400).json({ error: "Creative not configured — fill in headlines, descriptions, business name, and final URL first" });
      return;
    }

    const creative: CampaignCreativeSpec = {
      businessName: creativeRow.businessName,
      headlines: parseJsonArray(creativeRow.headlines),
      longHeadlines: parseJsonArray(creativeRow.longHeadlines),
      descriptions: parseJsonArray(creativeRow.descriptions),
      finalUrl: creativeRow.finalUrl,
    };
    const assets: CampaignAssetSpec[] = assetRows.map((a) => ({
      assetType: a.assetType as CampaignAssetSpec["assetType"],
      imageData: a.imageData,
      mimeType: a.mimeType,
      fileName: a.fileName,
    }));

    // The Growth Console logo is constant across every Display / Performance
    // Max / Demand Gen ad — drop anything else and always attach the brand
    // logo, so it's guaranteed present and identical on every campaign.
    const nonLogoAssets = assets.filter((a) => a.assetType !== "LOGO");
    assets.length = 0;
    assets.push(...nonLogoAssets, {
      assetType: "LOGO",
      imageData: BRAND_LOGO_BASE64,
      mimeType: BRAND_LOGO_MIME_TYPE,
      fileName: BRAND_LOGO_FILE_NAME,
    });

    const errors: string[] = [];
    if (!creative.businessName.trim()) errors.push("Business name is required");
    if (creative.headlines.length < 3) errors.push("Need at least 3 headlines");
    // Demand Gen's multi-asset ad has no long-headline field, so it isn't required there.
    if (campaign.adType !== "DEMAND_GEN" && creative.longHeadlines.length < 1) errors.push("Need at least 1 long headline");
    if (creative.descriptions.length < 2) errors.push("Need at least 2 descriptions");
    if (!assets.some((a) => a.assetType === "MARKETING_IMAGE")) errors.push("Need at least 1 marketing image (landscape, 1.91:1)");
    if (!assets.some((a) => a.assetType === "SQUARE_MARKETING_IMAGE")) errors.push("Need at least 1 square marketing image (1:1)");
    if (errors.length > 0) {
      res.status(400).json({ error: `Creative is incomplete — fix before staging: ${errors.join("; ")}` });
      return;
    }

    try {
      const result =
        campaign.adType === "DISPLAY"
          ? await stageDisplayCampaign(googleAdsCampaignName, totalDailyMicros, creative, assets, targetingSpec)
          : campaign.adType === "DEMAND_GEN"
            ? await stageDemandGenCampaign(googleAdsCampaignName, totalDailyMicros, creative, assets, targetingSpec)
            : await stagePerformanceMaxCampaign(googleAdsCampaignName, totalDailyMicros, creative, assets, targetingSpec);

      await finishStaging(result.googleCampaignId, result.unresolvedGeoTargets, 1);
    } catch (err) {
      req.log.error({ err }, "Failed to stage campaign");
      res.status(400).json({ error: err instanceof Error ? err.message : "Failed to stage campaign" });
    }
    return;
  }

  // ── SEARCH ──────────────────────────────────────────────────────────────
  const allocations = await db
    .select()
    .from(budgetAllocationsTable)
    .where(eq(budgetAllocationsTable.campaignId, campaignId));
  if (allocations.length === 0) {
    res.status(400).json({ error: "Budget allocations not configured" });
    return;
  }

  const adCopies = await db
    .select()
    .from(adCopyTable)
    .where(eq(adCopyTable.runId, campaign.runId));
  if (adCopies.length === 0) {
    res.status(400).json({ error: "No ad copy found — generate copy first" });
    return;
  }

  const copyMap = new Map(adCopies.map((c) => [c.keyword, c]));
  const adGroupSpecs: AdGroupSpec[] = allocations.map((a) => {
    const copy = copyMap.get(a.keyword);
    return {
      name: a.adGroupName,
      keyword: a.keyword,
      dailyBudgetMicros: Math.round(Number(a.allocatedAmount) * 1_000_000),
      headlines: copy ? parseJsonArray(copy.headlines) : [],
      descriptions: copy ? parseJsonArray(copy.descriptions) : [],
      matchType: a.matchType as AdGroupSpec["matchType"],
    };
  });

  // Google Ads hard-rejects RSA ads that violate these limits — validate
  // before creating anything, so a bad description can't leave a partial
  // trail of orphaned (budget/campaign/ad group) resources in the account.
  const copyErrors: string[] = [];
  for (const ag of adGroupSpecs) {
    ag.headlines.forEach((h, i) => {
      if (h.length > 30) copyErrors.push(`"${ag.keyword}" headline ${i + 1} is ${h.length} chars (max 30): "${h}"`);
    });
    ag.descriptions.forEach((d, i) => {
      if (d.length > 90) copyErrors.push(`"${ag.keyword}" description ${i + 1} is ${d.length} chars (max 90): "${d}"`);
    });
    if (ag.headlines.length < 3) copyErrors.push(`"${ag.keyword}" has fewer than 3 headlines`);
    if (ag.descriptions.length < 2) copyErrors.push(`"${ag.keyword}" has fewer than 2 descriptions`);
  }
  if (copyErrors.length > 0) {
    res.status(400).json({
      error: `Ad copy violates Google Ads limits — fix before staging: ${copyErrors.join("; ")}`,
    });
    return;
  }

  try {
    const result = await stageCampaign(googleAdsCampaignName, totalDailyMicros, adGroupSpecs, targetingSpec);

    for (const ag of result.adGroups) {
      await db
        .update(budgetAllocationsTable)
        .set({ googleAdGroupId: ag.googleAdGroupId })
        .where(
          and(
            eq(budgetAllocationsTable.campaignId, campaignId),
            eq(budgetAllocationsTable.keyword, ag.keyword),
          ),
        );
    }

    await finishStaging(result.googleCampaignId, result.unresolvedGeoTargets, result.adGroups.length);
  } catch (err) {
    req.log.error({ err }, "Failed to stage campaign");
    res.status(400).json({
      error: err instanceof Error ? err.message : "Failed to stage campaign",
    });
  }
});

// ─── POST /campaigns/:campaignId/enable ────────────────────────────────────
router.post(
  "/campaigns/:campaignId/enable",
  async (req, res): Promise<void> => {
    if (!req.isAuthenticated()) {
      res.status(401).json({ error: "Unauthorized" });
      return;
    }

    const params = EnableCampaignParams.safeParse(req.params);
    if (!params.success) {
      res.status(400).json({ error: params.error.message });
      return;
    }

    const body = EnableCampaignBody.safeParse(req.body);
    if (!body.success) {
      res.status(400).json({ error: body.error.message });
      return;
    }

    if (body.data.confirmation_phrase !== "ENABLE") {
      res
        .status(400)
        .json({ error: "Confirmation phrase must be exactly 'ENABLE'" });
      return;
    }

    const { campaignId } = params.data;

    const [campaign] = await db
      .select()
      .from(campaignsTable)
      .where(eq(campaignsTable.id, campaignId));
    if (!campaign) {
      res.status(404).json({ error: "Campaign not found" });
      return;
    }
    if (campaign.status !== "staged") {
      res
        .status(400)
        .json({ error: "Campaign must be staged before enabling" });
      return;
    }
    if (!campaign.googleCampaignId) {
      res
        .status(400)
        .json({ error: "No Google Campaign ID — stage the campaign first" });
      return;
    }

    try {
      await enableCampaign(campaign.googleCampaignId);

      const enabledAt = new Date();
      await db
        .update(campaignsTable)
        .set({ status: "live" })
        .where(eq(campaignsTable.id, campaignId));

      const performedBy = req.user?.id ?? "unknown";
      await db.insert(publishActionsTable).values({
        campaignId,
        action: "enabled",
        performedBy,
      });

      res.json({
        campaign_id: campaignId,
        status: "live",
        enabled_at: enabledAt.toISOString(),
      });
    } catch (err) {
      req.log.error({ err }, "Failed to enable campaign");
      res.status(400).json({
        error: err instanceof Error ? err.message : "Failed to enable campaign",
      });
    }
  },
);

// ─── GET /campaigns/:campaignId/actions ────────────────────────────────────
router.get(
  "/campaigns/:campaignId/actions",
  async (req, res): Promise<void> => {
    if (!req.isAuthenticated()) {
      res.status(401).json({ error: "Unauthorized" });
      return;
    }

    const params = ListCampaignActionsParams.safeParse(req.params);
    if (!params.success) {
      res.status(400).json({ error: params.error.message });
      return;
    }

    const actions = await db
      .select()
      .from(publishActionsTable)
      .where(eq(publishActionsTable.campaignId, params.data.campaignId))
      .orderBy(sql`${publishActionsTable.performedAt} DESC`);

    res.json(
      actions.map((a) => ({
        id: a.id,
        campaign_id: a.campaignId,
        action: a.action,
        performed_at: a.performedAt.toISOString(),
        performed_by: a.performedBy,
      })),
    );
  },
);

// ─── GET /campaigns/disapprovals ───────────────────────────────────────────
router.get("/campaigns/disapprovals", async (req, res): Promise<void> => {
  if (!req.isAuthenticated()) {
    res.status(401).json({ error: "Unauthorized" });
    return;
  }

  try {
    const disapprovals = await getDisapprovals();
    res.json({
      count: disapprovals.length,
      items: disapprovals,
    });
  } catch (err) {
    req.log.error({ err }, "Failed to fetch disapprovals");
    res.status(400).json({
      error: err instanceof Error ? err.message : "Failed to fetch disapprovals",
    });
  }
});

export default router;
