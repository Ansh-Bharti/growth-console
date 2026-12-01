import { pgTable, text, timestamp, integer, boolean, jsonb, unique } from "drizzle-orm/pg-core";

// The fixed set of verticals Growth Console targets (see README positioning
// section) — both the sales and marketing halves of the product are scoped
// to these, chosen because they overlap: information/trust-priority B2B
// where a named role is the buyer, not a visual/aesthetic purchase.
export const OUTREACH_VERTICALS = [
  "business_lending",
  "commercial_insurance",
  "b2b_saas",
  "legal_services",
  "accounting",
  "compliance_regtech",
  "hr_recruitment_training",
  "commercial_real_estate",
  "logistics_supply_chain",
] as const;
export type OutreachVertical = (typeof OUTREACH_VERTICALS)[number];

// One row per OpenOutreach `find`/`send` invocation, since that external CLI
// can run for minutes (LLM calls + paid lookups + SMTP sends) and this app
// has no job queue — the route spawns the subprocess, writes this row, and
// the frontend polls it until status leaves "running".
export const outreachRunsTable = pgTable("outreach_runs", {
  id: text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
  kind: text("kind").notNull(), // find | send
  status: text("status").notNull().default("running"), // running | succeeded | failed
  args: jsonb("args").notNull().default({}),
  // Accumulated stdout+stderr, capped (see openoutreach-client.ts) so a long
  // run can't grow this column unbounded.
  log: text("log").notNull().default(""),
  leadsFound: integer("leads_found").notNull().default(0),
  exitCode: integer("exit_code"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  finishedAt: timestamp("finished_at", { withTimezone: true }),
});

// Mirrors the CSV columns `openoutreach find` prints
// (email, first_name, last_name, company, title, website, linkedin_url,
// reason, lead_id, qualified_at) plus our own status tracking.
//
// A QUALIFIED lead exports with a blank email — per OpenOutFind's own
// export.py, "an address is an enrichment on top, never a precondition" of
// discovery. So email is nullable and NOT the dedupe key; `externalLeadId`
// (OpenOutFind's own stable `lead_id`, always present) is.
export const leadsTable = pgTable("leads", {
  id: text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
  // OpenOutFind's own `lead_id` — the stable identity for this person across
  // every run that ever surfaces them, and the onConflictDoUpdate target.
  externalLeadId: text("external_lead_id").notNull().unique(),
  email: text("email").notNull().default(""), // may be blank until enriched
  // OpenOutFind's CSV export only ever carries first_name/last_name, which it
  // only populates via *paid* enrichment — a free find's discovery response
  // does capture a name, but only as `full_name` in OpenOutFind's own SQLite
  // DB, never exported. We read it directly from that DB (see
  // openoutreach-client.ts's readFullNames()) since it's what email-enrich
  // actually needs to do anything for a free-tier lead.
  fullName: text("full_name").notNull().default(""),
  firstName: text("first_name").notNull().default(""),
  lastName: text("last_name").notNull().default(""),
  company: text("company").notNull().default(""),
  title: text("title").notNull().default(""),
  website: text("website").notNull().default(""),
  linkedinUrl: text("linkedin_url").notNull().default(""),
  reason: text("reason").notNull().default(""), // the LLM's qualification verdict
  // One of OUTREACH_VERTICALS, classified from company/title/reason at find
  // time — null until classified. See vertical-intelligence.ts.
  vertical: text("vertical"),
  qualifiedAt: timestamp("qualified_at", { withTimezone: true }),
  status: text("status").notNull().default("found"), // found | emailed | rejected
  hasVerifiedEmail: boolean("has_verified_email").notNull().default(false),
  // Where `email` came from: 'openoutfind' (BetterContact, paid) |
  // 'email_enrich' (our own free lookup) | null (no email yet).
  emailSource: text("email_source"),
  runId: text("run_id").references(() => outreachRunsTable.id),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow().$onUpdate(() => new Date()),
});

// The long free-text ICP fields (product description, target market) that
// OpenOutreach reads as OPENOUTFIND_PRODUCT_DOCS / OPENOUTFIND_CAMPAIGN_TARGET.
// Kept out of the generic `credentials` table on purpose: those rows are
// short single-line values rendered in a masked input, and these are
// multi-paragraph text that needs its own textarea UI. Single row, fixed id
// — there's no per-user scoping anywhere else in this app either.
export const outreachProfileTable = pgTable("outreach_profile", {
  id: text("id").primaryKey().default("default"),
  productDocs: text("product_docs").notNull().default(""),
  campaignTarget: text("campaign_target").notNull().default(""),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow().$onUpdate(() => new Date()),
});

// Cached market intelligence per (vertical, region) — generated once per
// entry, reused by every lead in that vertical, refreshed on a slow cycle
// rather than recomputed per-company. Genericized version of the old
// Garment-Market-Intelligence n8n workflow: LLM-generated keywords for the
// vertical, Google Trends/Shopping stats for those keywords, and a short
// (1-3 sentence) pitch-ready blurb synthesized from them. See
// vertical-intelligence.ts.
export const verticalStatsTable = pgTable("vertical_stats", {
  id: text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
  vertical: text("vertical").notNull(),
  region: text("region").notNull(),
  keywords: jsonb("keywords").notNull().default([]),
  // Raw SerpAPI Trends/Shopping responses per keyword — kept for debugging
  // and for re-synthesizing the blurb without re-fetching, same spirit as
  // outreach_runs.log.
  rawStats: jsonb("raw_stats").notNull().default({}),
  // The short, pitch-ready sentence(s) — what actually gets spliced into
  // product_docs before a send targeting this vertical.
  statBlurb: text("stat_blurb").notNull().default(""),
  generatedAt: timestamp("generated_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow().$onUpdate(() => new Date()),
}, (table) => [unique().on(table.vertical, table.region)]);

export type OutreachRun = typeof outreachRunsTable.$inferSelect;
export type Lead = typeof leadsTable.$inferSelect;
export type OutreachProfile = typeof outreachProfileTable.$inferSelect;
export type VerticalStats = typeof verticalStatsTable.$inferSelect;
