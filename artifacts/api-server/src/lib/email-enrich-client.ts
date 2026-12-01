import { orchestrate } from "./email-enrich";

export interface EmailEnrichLookup {
  email: string;
  confidence: number;
  /** True only when SMTP actually confirmed the mailbox exists, or the
   * address was found published verbatim on the company's own site. */
  verified: boolean;
}

/**
 * Free, zero-credit alternative to BetterContact's paid email lookup — tries
 * to find a real address for a named lead by scraping their company's public
 * pages, inferring the domain's naming pattern, and SMTP-probing candidates.
 * Runs entirely in this process (vendored from github.com/waterdoog/email-enrich,
 * see lib/email-enrich/VENDORED.md). Returns null if nothing confident was found.
 */
export async function findLeadEmail(input: {
  fullName: string;
  company: string;
  website: string;
}): Promise<EmailEnrichLookup | null> {
  if (!input.fullName.trim() || !input.company.trim() || !input.website.trim()) return null;

  const result = await orchestrate("growth-console", {
    person_name: input.fullName,
    company_name: input.company,
    // OpenOutFind's `website` field is a bare domain (e.g. "planhub.com"),
    // not a full URL — company_domain accepts that shape via normalizeDomain().
    // company_website requires `new URL(...)` to succeed, which throws on a
    // bare domain and silently produced needs_user_input for every lead.
    company_domain: input.website,
    use_case: "cold_outreach",
  });

  if (result.status !== "ok" || !result.best_email) return null;

  const verified =
    result.evidence.verification.result === "valid" ||
    (result.confidence ?? 0) >= 0.9;

  return {
    email: result.best_email,
    confidence: result.confidence ?? 0,
    verified,
  };
}
