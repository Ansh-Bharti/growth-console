import { Router, type IRouter } from "express";
import { db } from "@workspace/db";
import { campaignsTable, campaignCreativeTable, campaignAssetsTable } from "@workspace/db";
import { eq, and } from "drizzle-orm";
import {
  GetCampaignCreativeParams,
  UpdateCampaignCreativeParams,
  UpdateCampaignCreativeBody,
  ListCampaignAssetsParams,
  UploadCampaignAssetParams,
  UploadCampaignAssetBody,
  DeleteCampaignAssetParams,
} from "@workspace/api-zod";

const router: IRouter = Router();

// 5MB is Google Ads' own per-image limit — reject bigger uploads outright
// rather than storing something that'll only fail at staging time.
const MAX_ASSET_BYTES = 5 * 1024 * 1024;

function parseJsonArray(raw: string): string[] {
  try {
    return JSON.parse(raw);
  } catch {
    return [];
  }
}

function defaultCreative() {
  return {
    business_name: "",
    headlines: [] as string[],
    long_headlines: [] as string[],
    descriptions: [] as string[],
    final_url: "https://example.com",
  };
}

router.get("/campaigns/:campaignId/creative", async (req, res): Promise<void> => {
  if (!req.isAuthenticated()) { res.status(401).json({ error: "Unauthorized" }); return; }

  const params = GetCampaignCreativeParams.safeParse(req.params);
  if (!params.success) { res.status(400).json({ error: params.error.message }); return; }

  const [row] = await db
    .select()
    .from(campaignCreativeTable)
    .where(eq(campaignCreativeTable.campaignId, params.data.campaignId));

  if (!row) { res.json(defaultCreative()); return; }

  res.json({
    business_name: row.businessName,
    headlines: parseJsonArray(row.headlines),
    long_headlines: parseJsonArray(row.longHeadlines),
    descriptions: parseJsonArray(row.descriptions),
    final_url: row.finalUrl,
  });
});

router.put("/campaigns/:campaignId/creative", async (req, res): Promise<void> => {
  if (!req.isAuthenticated()) { res.status(401).json({ error: "Unauthorized" }); return; }

  const params = UpdateCampaignCreativeParams.safeParse(req.params);
  if (!params.success) { res.status(400).json({ error: params.error.message }); return; }

  const body = UpdateCampaignCreativeBody.safeParse(req.body);
  if (!body.success) { res.status(400).json({ error: body.error.message }); return; }

  const { campaignId } = params.data;
  const { business_name, headlines, long_headlines, descriptions, final_url } = body.data;

  // Demand Gen's multi-asset ad has no long-headline field, so that
  // requirement doesn't apply to a Demand Gen campaign's creative.
  const [campaignRow] = await db
    .select({ adType: campaignsTable.adType })
    .from(campaignsTable)
    .where(eq(campaignsTable.id, campaignId));
  const isDemandGen = campaignRow?.adType === "DEMAND_GEN";

  // Hard caps matching Google Ads' actual asset limits (see
  // ResponsiveDisplayAdInfo / Performance Max asset group requirements) —
  // reject here rather than letting staging fail against the real API.
  const errors: string[] = [];
  if (!business_name.trim()) errors.push("Business name is required");
  if (business_name.length > 25) errors.push(`Business name is ${business_name.length} chars (max 25)`);
  headlines.forEach((h, i) => {
    if (h.length > 30) errors.push(`Headline ${i + 1} is ${h.length} chars (max 30)`);
  });
  if (headlines.length < 3) errors.push("Need at least 3 headlines");
  long_headlines.forEach((h, i) => {
    if (h.length > 90) errors.push(`Long headline ${i + 1} is ${h.length} chars (max 90)`);
  });
  if (!isDemandGen && long_headlines.length < 1) errors.push("Need at least 1 long headline");
  descriptions.forEach((d, i) => {
    if (d.length > 90) errors.push(`Description ${i + 1} is ${d.length} chars (max 90)`);
  });
  if (descriptions.length < 2) errors.push("Need at least 2 descriptions");
  if (!final_url.trim()) errors.push("Final URL is required");
  else {
    try {
      new URL(final_url);
    } catch {
      errors.push("Final URL must be a valid URL");
    }
  }

  if (errors.length > 0) {
    res.status(400).json({ error: errors.join("; ") });
    return;
  }

  await db
    .insert(campaignCreativeTable)
    .values({
      campaignId,
      businessName: business_name,
      headlines: JSON.stringify(headlines),
      longHeadlines: JSON.stringify(long_headlines),
      descriptions: JSON.stringify(descriptions),
      finalUrl: final_url,
    })
    .onConflictDoUpdate({
      target: campaignCreativeTable.campaignId,
      set: {
        businessName: business_name,
        headlines: JSON.stringify(headlines),
        longHeadlines: JSON.stringify(long_headlines),
        descriptions: JSON.stringify(descriptions),
        finalUrl: final_url,
        updatedAt: new Date(),
      },
    });

  res.json({ business_name, headlines, long_headlines, descriptions, final_url });
});

router.get("/campaigns/:campaignId/assets", async (req, res): Promise<void> => {
  if (!req.isAuthenticated()) { res.status(401).json({ error: "Unauthorized" }); return; }

  const params = ListCampaignAssetsParams.safeParse(req.params);
  if (!params.success) { res.status(400).json({ error: params.error.message }); return; }

  const rows = await db
    .select()
    .from(campaignAssetsTable)
    .where(eq(campaignAssetsTable.campaignId, params.data.campaignId));

  res.json(
    rows.map((a) => ({
      id: a.id,
      asset_type: a.assetType,
      mime_type: a.mimeType,
      file_name: a.fileName,
      data_url: `data:${a.mimeType};base64,${a.imageData}`,
    })),
  );
});

router.post("/campaigns/:campaignId/assets", async (req, res): Promise<void> => {
  if (!req.isAuthenticated()) { res.status(401).json({ error: "Unauthorized" }); return; }

  const params = UploadCampaignAssetParams.safeParse(req.params);
  if (!params.success) { res.status(400).json({ error: params.error.message }); return; }

  const body = UploadCampaignAssetBody.safeParse(req.body);
  if (!body.success) { res.status(400).json({ error: body.error.message }); return; }

  const [campaign] = await db
    .select()
    .from(campaignsTable)
    .where(eq(campaignsTable.id, params.data.campaignId));
  if (!campaign) { res.status(404).json({ error: "Campaign not found" }); return; }

  const { asset_type, mime_type, file_name, data } = body.data;

  // Rough size check on the decoded byte length (base64 is ~4/3 the size of raw bytes).
  const approxBytes = Math.ceil((data.length * 3) / 4);
  if (approxBytes > MAX_ASSET_BYTES) {
    res.status(400).json({
      error: `Image is ~${(approxBytes / 1024 / 1024).toFixed(1)}MB — Google Ads' limit is 5MB per image`,
    });
    return;
  }

  const [inserted] = await db
    .insert(campaignAssetsTable)
    .values({
      campaignId: params.data.campaignId,
      assetType: asset_type,
      imageData: data,
      mimeType: mime_type,
      fileName: file_name,
    })
    .returning();

  res.status(201).json({
    id: inserted.id,
    asset_type: inserted.assetType,
    mime_type: inserted.mimeType,
    file_name: inserted.fileName,
    data_url: `data:${inserted.mimeType};base64,${inserted.imageData}`,
  });
});

router.delete("/campaigns/:campaignId/assets/:assetId", async (req, res): Promise<void> => {
  if (!req.isAuthenticated()) { res.status(401).json({ error: "Unauthorized" }); return; }

  const params = DeleteCampaignAssetParams.safeParse(req.params);
  if (!params.success) { res.status(400).json({ error: params.error.message }); return; }

  const deleted = await db
    .delete(campaignAssetsTable)
    .where(
      and(
        eq(campaignAssetsTable.id, params.data.assetId),
        eq(campaignAssetsTable.campaignId, params.data.campaignId),
      ),
    )
    .returning();

  if (deleted.length === 0) { res.status(404).json({ error: "Asset not found" }); return; }

  res.json({ success: true });
});

export default router;
