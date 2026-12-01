import { pgTable, text, timestamp, numeric, integer } from "drizzle-orm/pg-core";
import { createInsertSchema } from "drizzle-zod";
import { z } from "zod/v4";

export const campaignsTable = pgTable("campaigns", {
  id: text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
  runId: text("run_id").notNull(),
  name: text("name").notNull(),
  // SEARCH | DISPLAY | PERFORMANCE_MAX — determines which fields/assets are
  // required and which Google Ads API resources get created at staging time.
  adType: text("ad_type").notNull().default("SEARCH"),
  biddingStrategy: text("bidding_strategy").notNull().default("MANUAL_CPC"),
  status: text("status").notNull().default("draft"), // draft | staged | live | paused
  googleCampaignId: text("google_campaign_id"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow().$onUpdate(() => new Date()),
});

export const campaignBudgetsTable = pgTable("campaign_budgets", {
  id: text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
  // unique() is required: the budget upsert in campaigns.ts targets this
  // column with onConflictDoUpdate, which Postgres requires a matching
  // unique/exclusion constraint for (one budget row per campaign).
  campaignId: text("campaign_id").notNull().unique().references(() => campaignsTable.id),
  totalBudget: numeric("total_budget", { precision: 12, scale: 2 }).notNull(),
  currency: text("currency").notNull().default("INR"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

export const budgetAllocationsTable = pgTable("budget_allocations", {
  id: text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
  campaignId: text("campaign_id").notNull().references(() => campaignsTable.id),
  keyword: text("keyword").notNull(),
  adGroupName: text("ad_group_name").notNull(),
  allocatedAmount: numeric("allocated_amount", { precision: 12, scale: 2 }).notNull(),
  pctOfTotal: numeric("pct_of_total", { precision: 6, scale: 2 }).notNull(),
  // BROAD | PHRASE | EXACT — Google Ads keyword match type for this ad group's keyword.
  matchType: text("match_type").notNull().default("BROAD"),
  googleAdGroupId: text("google_ad_group_id"),
});

export const campaignTargetingTable = pgTable("campaign_targeting", {
  id: text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
  // unique() required — onConflictDoUpdate targets this column (one targeting row per campaign).
  campaignId: text("campaign_id").notNull().unique().references(() => campaignsTable.id),
  // JSON array of city names, e.g. ["Delhi","Gurgaon"] — resolved to Google
  // geoTargetConstant IDs at staging time via GeoTargetConstantService.
  geoTargets: text("geo_targets").notNull().default("[]"),
  // Google Ads bid modifier multipliers: 1.0 = no change, 1.2 = +20%, 0 = exclude device.
  deviceBidModifierMobile: numeric("device_bid_modifier_mobile", { precision: 4, scale: 2 }).notNull().default("1.00"),
  deviceBidModifierDesktop: numeric("device_bid_modifier_desktop", { precision: 4, scale: 2 }).notNull().default("1.00"),
  deviceBidModifierTablet: numeric("device_bid_modifier_tablet", { precision: 4, scale: 2 }).notNull().default("1.00"),
  // JSON array of { dayOfWeek: "MONDAY".."SUNDAY", startHour: 0-23, endHour: 1-24 }.
  // Empty array = no schedule restriction (serves all day, every day).
  adSchedule: text("ad_schedule").notNull().default("[]"),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow().$onUpdate(() => new Date()),
});

// Creative fields for DISPLAY and PERFORMANCE_MAX campaigns — these ad types
// don't use per-keyword ad groups the way Search does; both are built from
// one shared asset group / responsive display ad per campaign instead.
export const campaignCreativeTable = pgTable("campaign_creative", {
  id: text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
  // unique() required — onConflictDoUpdate targets this column.
  campaignId: text("campaign_id").notNull().unique().references(() => campaignsTable.id),
  businessName: text("business_name").notNull().default(""),
  // JSON string[] — short headlines, ≤30 chars each (3-15 for PMax, up to 5 for Display)
  headlines: text("headlines").notNull().default("[]"),
  // JSON string[] — long headline(s), ≤90 chars each (Display uses exactly 1; PMax allows 1-5)
  longHeadlines: text("long_headlines").notNull().default("[]"),
  // JSON string[] — descriptions, ≤90 chars each
  descriptions: text("descriptions").notNull().default("[]"),
  finalUrl: text("final_url").notNull().default("https://example.com"),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow().$onUpdate(() => new Date()),
});

export const campaignAssetsTable = pgTable("campaign_assets", {
  id: text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
  campaignId: text("campaign_id").notNull().references(() => campaignsTable.id),
  // MARKETING_IMAGE (1.91:1) | SQUARE_MARKETING_IMAGE (1:1) | LOGO (1:1)
  assetType: text("asset_type").notNull(),
  // Raw base64 (no data: prefix) — small enough per-image (<=5MB per Google's
  // own limit) that Postgres storage is simpler than standing up object
  // storage for this. Passed straight through to Google Ads' AssetService
  // at staging time, which also accepts inline base64 image data.
  imageData: text("image_data").notNull(),
  mimeType: text("mime_type").notNull(),
  fileName: text("file_name").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

export const publishActionsTable = pgTable("publish_actions", {
  id: text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
  campaignId: text("campaign_id").notNull().references(() => campaignsTable.id),
  action: text("action").notNull(), // staged | enabled | paused
  performedAt: timestamp("performed_at", { withTimezone: true }).notNull().defaultNow(),
  performedBy: text("performed_by").notNull(),
});

export const insertCampaignSchema = createInsertSchema(campaignsTable).omit({ id: true, createdAt: true, updatedAt: true });
export type InsertCampaign = z.infer<typeof insertCampaignSchema>;
export type Campaign = typeof campaignsTable.$inferSelect;
export type CampaignBudget = typeof campaignBudgetsTable.$inferSelect;
export type BudgetAllocation = typeof budgetAllocationsTable.$inferSelect;
export type PublishAction = typeof publishActionsTable.$inferSelect;
export type CampaignTargeting = typeof campaignTargetingTable.$inferSelect;
export type CampaignCreative = typeof campaignCreativeTable.$inferSelect;
export type CampaignAsset = typeof campaignAssetsTable.$inferSelect;
