import { db } from "@workspace/db";
import {
  credentialsTable,
  verticalStatsTable,
  OUTREACH_VERTICALS,
  type OutreachVertical,
  type CredentialType,
} from "@workspace/db";
import { eq, and } from "drizzle-orm";
import { safeDecrypt } from "./encryption";

async function readCredential(type: CredentialType, isConfig: boolean): Promise<string | null> {
  const [row] = await db.select().from(credentialsTable).where(eq(credentialsTable.type, type));
  if (!row) return null;
  if (isConfig) return row.encryptedValue.trim();
  const result = safeDecrypt(row.encryptedValue);
  return result.ok ? result.value.trim() : null;
}

/** Human-readable label for each vertical, used in LLM prompts. */
export const VERTICAL_LABELS: Record<OutreachVertical, string> = {
  business_lending: "business lending, working capital, or trade/invoice finance",
  commercial_insurance: "commercial insurance brokerage",
  b2b_saas: "B2B SaaS or software",
  legal_services: "legal services or a law firm",
  accounting: "accounting or a CA firm",
  compliance_regtech: "compliance or regtech",
  hr_recruitment_training: "HR consulting, recruitment/staffing, or corporate training and L&D",
  commercial_real_estate: "commercial real estate advisory",
  logistics_supply_chain: "logistics, freight brokerage, or B2B supply chain",
};

/**
 * Chat completion, called directly (not through OpenOutreach's own
 * pydantic-ai agent — this is our own small classify/generate/synthesize
 * calls). Only supports the `openai_compatible` shape (covers Ollama and
 * plain OpenAI), since that's what `outreach_llm_api_base` being set
 * actually signals — see core/llm.py's own note that api_base is "required
 * for openai_compatible:*". Native Anthropic/Google/Groq/Mistral/Cohere use
 * different request shapes we haven't built a client for here; those fall
 * through to returning null rather than guessing at their APIs.
 *
 * Tries Ollama's *native* /api/chat first when the configured base looks
 * like an OpenAI-compat shim over Ollama (ends in /v1) — confirmed
 * empirically that Ollama's native `think: false` reliably skips Qwen3's
 * reasoning trace, while neither the OpenAI-compatible endpoint's `think`
 * field nor the documented `/no_think` prompt convention have any effect on
 * this build: a short classification call spirals into a long internal
 * monologue and frequently hits the token cap before ever producing
 * `content`. Falls back to the OpenAI-compatible endpoint (with a generous
 * token budget, so a stuck reasoning trace still has room to finish) for
 * every other provider.
 */
async function callLLM(systemPrompt: string, userPrompt: string): Promise<string | null> {
  const apiBase = await readCredential("outreach_llm_api_base", true);
  const apiKey = await readCredential("outreach_llm_api_key", false);
  const rawModel = await readCredential("outreach_ai_model", true);
  if (!apiBase || !apiKey || !rawModel) return null;

  // Strip a known provider prefix ("openai_compatible:qwen3:8b" -> "qwen3:8b").
  const model = rawModel.includes(":") ? rawModel.split(":").slice(1).join(":") : rawModel;
  const messages = [
    { role: "system", content: systemPrompt },
    { role: "user", content: userPrompt },
  ];

  const nativeBase = apiBase.replace(/\/v1\/?$/, "");
  if (nativeBase !== apiBase) {
    try {
      const resp = await fetch(`${nativeBase}/api/chat`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ model, messages, think: false, stream: false }),
      });
      if (resp.ok) {
        const data = (await resp.json()) as { message?: { content?: string } };
        const content = data.message?.content?.trim();
        if (content) return content;
      }
    } catch {
      // Not actually Ollama, or it's unreachable — fall through below.
    }
  }

  try {
    const resp = await fetch(`${apiBase.replace(/\/$/, "")}/chat/completions`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${apiKey}` },
      body: JSON.stringify({ model, messages, max_tokens: 3000, temperature: 0.3 }),
    });
    if (!resp.ok) return null;
    const data = (await resp.json()) as { choices?: { message?: { content?: string } }[] };
    return data.choices?.[0]?.message?.content?.trim() || null;
  } catch {
    return null;
  }
}

/** Picks the best-fit vertical for a discovered lead, or null if none fit well enough. */
export async function classifyLeadVertical(input: {
  company: string;
  title: string;
  reason: string;
}): Promise<OutreachVertical | null> {
  const options = OUTREACH_VERTICALS.map((v) => `${v} — ${VERTICAL_LABELS[v]}`).join("\n");
  const content = await callLLM(
    `You classify a B2B lead into exactly one vertical from a fixed list, or "none" if it genuinely doesn't fit any of them. Reply with only the vertical's key (e.g. "b2b_saas") or the word "none" — no other text.`,
    `Verticals:\n${options}\n\nLead:\nCompany: ${input.company}\nTitle: ${input.title}\nWhy they were qualified: ${input.reason}\n\nWhich vertical?`,
  );
  if (!content) return null;
  const key = content.toLowerCase().trim().replace(/[^a-z0-9_]/g, "");
  return (OUTREACH_VERTICALS as readonly string[]).includes(key) ? (key as OutreachVertical) : null;
}

async function generateVerticalKeywords(vertical: OutreachVertical, region: string): Promise<string[]> {
  const content = await callLLM(
    `You generate real, specific search-volume keywords buyers in a given B2B vertical would actually search on Google. Reply with 3-5 keywords, one per line, no numbering, no extra text.`,
    `Vertical: ${VERTICAL_LABELS[vertical]}\nRegion: ${region}\n\nKeywords a potential buyer of these services would search:`,
  );
  if (!content) return [];
  return content
    .split("\n")
    .map((line) => line.replace(/^[-*\d.)\s]+/, "").trim())
    .filter(Boolean)
    .slice(0, 5);
}

interface KeywordTrend {
  keyword: string;
  overallAvg: number;
  recentInterest: number;
  trend: "rising" | "declining" | "stable" | "insufficient data";
}

/**
 * Google Trends TIMESERIES for one keyword, via SerpAPI — adapted from the
 * Garment Market Intelligence n8n workflow's "TS – Per Keyword" +
 * "Score Keywords" nodes, simplified to just what a one-line stat needs
 * (no locality/city breakdown — that workflow's fuller sophistication isn't
 * needed for a cold-email callout).
 */
async function fetchKeywordTrend(keyword: string, geo: string, serpApiKey: string): Promise<KeywordTrend | null> {
  try {
    const url = new URL("https://serpapi.com/search.json");
    url.searchParams.set("engine", "google_trends");
    url.searchParams.set("q", keyword);
    url.searchParams.set("geo", geo);
    url.searchParams.set("date", "today 12-m");
    url.searchParams.set("data_type", "TIMESERIES");
    url.searchParams.set("api_key", serpApiKey);

    const resp = await fetch(url.toString());
    if (!resp.ok) return null;
    const data = (await resp.json()) as {
      interest_over_time?: { timeline_data?: { timestamp?: string; values?: { extracted_value?: number; value?: string }[] }[] };
    };
    const timeline = data.interest_over_time?.timeline_data ?? [];
    if (timeline.length < 4) return null;

    const values = timeline.map((point) => {
      const v = point.values?.[0];
      const val = v?.extracted_value ?? Number.parseInt(v?.value ?? "", 10);
      return Number.isFinite(val) ? val : 0;
    });

    const recent = values.slice(-3);
    const prior = values.slice(0, -3);
    const recentAvg = recent.reduce((a, b) => a + b, 0) / recent.length;
    const priorAvg = prior.length ? prior.reduce((a, b) => a + b, 0) / prior.length : recentAvg;
    const trend: KeywordTrend["trend"] =
      priorAvg === 0
        ? "insufficient data"
        : recentAvg > priorAvg * 1.15
          ? "rising"
          : recentAvg < priorAvg * 0.85
            ? "declining"
            : "stable";

    return {
      keyword,
      overallAvg: Math.round(values.reduce((a, b) => a + b, 0) / values.length),
      recentInterest: values[values.length - 1] ?? 0,
      trend,
    };
  } catch {
    return null;
  }
}

async function synthesizeStatBlurb(
  vertical: OutreachVertical,
  region: string,
  trends: KeywordTrend[],
): Promise<string> {
  if (trends.length === 0) return "";
  const content = await callLLM(
    `You write one short, specific, credible sentence (max 30 words) citing a real search-interest trend, suitable as supporting evidence in a cold B2B email. No hype, no exclamation marks, no "game-changer"-style language — just the fact and why it matters. If nothing in the data is genuinely notable, reply with exactly "none".`,
    `Vertical: ${VERTICAL_LABELS[vertical]}\nRegion: ${region}\n\nTrend data (Google Trends, 12 months, 0-100 relative interest, independent per keyword):\n${trends
      .map((t) => `- "${t.keyword}": ${t.trend}, recent interest ${t.recentInterest}, 12-month average ${t.overallAvg}`)
      .join("\n")}\n\nOne sentence:`,
  );
  if (!content || content.toLowerCase().includes("none")) return "";
  return content.replace(/^["']|["']$/g, "").trim();
}

/** Regenerates and caches market intelligence for one (vertical, region) pair. */
export async function refreshVerticalStats(vertical: OutreachVertical, region: string): Promise<string> {
  const serpApiKey = await readCredential("outreach_serpapi_key", false);
  const keywords = await generateVerticalKeywords(vertical, region);

  let trends: KeywordTrend[] = [];
  if (serpApiKey && keywords.length > 0) {
    const results = await Promise.all(keywords.map((k) => fetchKeywordTrend(k, region, serpApiKey)));
    trends = results.filter((t): t is KeywordTrend => t !== null);
  }

  const statBlurb = await synthesizeStatBlurb(vertical, region, trends);

  await db
    .insert(verticalStatsTable)
    .values({ vertical, region, keywords, rawStats: { trends }, statBlurb })
    .onConflictDoUpdate({
      target: [verticalStatsTable.vertical, verticalStatsTable.region],
      set: { keywords, rawStats: { trends }, statBlurb, generatedAt: new Date(), updatedAt: new Date() },
    });

  return statBlurb;
}

const MAX_STATS_AGE_MS = 30 * 24 * 60 * 60 * 1000; // 30 days — market trends don't move hour to hour

/** Cached stat blurb for a vertical, refreshing it first if missing or stale. */
export async function getVerticalStatBlurb(vertical: OutreachVertical, region: string): Promise<string> {
  const [row] = await db
    .select()
    .from(verticalStatsTable)
    .where(and(eq(verticalStatsTable.vertical, vertical), eq(verticalStatsTable.region, region)));

  const isStale = !row || Date.now() - new Date(row.generatedAt).getTime() > MAX_STATS_AGE_MS;
  if (!isStale) return row.statBlurb;

  try {
    return await refreshVerticalStats(vertical, region);
  } catch {
    // Best-effort — an existing (if stale) blurb beats nothing.
    return row?.statBlurb ?? "";
  }
}
