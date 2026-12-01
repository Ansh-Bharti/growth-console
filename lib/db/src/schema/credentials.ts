import { pgTable, text, timestamp } from "drizzle-orm/pg-core";

export const credentialTypes = [
  "supabase_url",
  "supabase_service_key",
  "gemini_api_key",
  "gemini_content_model",
  "gemini_image_model",
  "google_ads_client_id",
  "google_ads_client_secret",
  "google_ads_refresh_token",
  "google_ads_developer_token",
  "google_ads_customer_id",
  "google_ads_login_customer_id", // optional — only set when accessing via a Manager (MCC) account
  "garment_intel_webhook_url", // n8n production webhook that runs the Garment Market Intelligence workflow
  "n8n_api_key", // n8n public API key — read-only, used to poll workflow execution progress
  "finance_supabase_url", // Supabase project holding finance_social_posts (the finance social workflow's output)
  "finance_supabase_key", // service key for the finance Supabase project
  "finance_image_webhook_url", // n8n webhook that generates a finance ad image and returns it synchronously

  // OpenOutreach (lead-finding + cold-email CLI, shelled out to by
  // lib/openoutreach-client.ts) — secrets:
  "outreach_llm_api_key", // mirrored into both OPENOUTFIND_LLM_API_KEY and OUTSEND_LLM_API_KEY
  "outreach_bettercontact_api_key", // OPENOUTFIND_BETTERCONTACT_API_KEY — paid lead-data/email-finder provider
  "outreach_mailbox_password", // OUTSEND_MAILBOX_PASSWORD — app password, not the mailbox login password

  // OpenOutreach — config values (plaintext, see configCredentialTypes below):
  "outreach_llm_api_base",
  "outreach_ai_model",
  "outreach_operator_email",
  "outreach_operator_name",
  "outreach_operator_country",
  "outreach_mailbox_address",
  "outreach_smtp_host",
  "outreach_smtp_port",
  "outreach_imap_host",
  "outreach_imap_port",
  "outreach_signature",
  "outreach_booking_link",
  "outreach_secret_key", // Django SECRET_KEY for the cold_outreach app — any fixed string; auto-generated if unset
  "outreach_accept_legal_notice", // "true" | "false"
  "outreach_enforce_work_hours", // "true" | "false"
  "outreach_enforce_weekend_pause", // "true" | "false"

  // Vertical market-intelligence generator (lib/vertical-intelligence.ts) —
  // genericized version of the old Garment-Market-Intelligence workflow's
  // SerpAPI calls, now driven by vertical name instead of a hardcoded brand.
  "outreach_serpapi_key", // secret
] as const;

/** These are config values, not secrets — stored and returned as plain text. */
export const configCredentialTypes = new Set<string>([
  "gemini_content_model",
  "gemini_image_model",
  "outreach_llm_api_base",
  "outreach_ai_model",
  "outreach_operator_email",
  "outreach_operator_name",
  "outreach_operator_country",
  "outreach_mailbox_address",
  "outreach_smtp_host",
  "outreach_smtp_port",
  "outreach_imap_host",
  "outreach_imap_port",
  "outreach_signature",
  "outreach_booking_link",
  "outreach_secret_key",
  "outreach_accept_legal_notice",
  "outreach_enforce_work_hours",
  "outreach_enforce_weekend_pause",
]);

export type CredentialType = (typeof credentialTypes)[number];

export const credentialsTable = pgTable("credentials", {
  type: text("type").primaryKey(),
  encryptedValue: text("encrypted_value").notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow().$onUpdate(() => new Date()),
});

export type Credential = typeof credentialsTable.$inferSelect;
