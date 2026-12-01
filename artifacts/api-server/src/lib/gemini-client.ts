import { GoogleGenerativeAI } from "@google/generative-ai";
import { db } from "@workspace/db";
import { credentialsTable } from "@workspace/db";
import { inArray } from "drizzle-orm";
import { safeDecrypt } from "./encryption";

export const DEFAULT_CONTENT_MODEL = "gemini-2.0-flash";
export const DEFAULT_IMAGE_MODEL = "imagen-3.0-generate-001";

// One description of the firm, shared by every ad-copy prompt so paid and
// organic content speak about the same service lines. Mirrors the taxonomy
// used by the Growth Console content workflow.
//
// TODO: replace with a description of your own business — company name,
// what you sell, and who the audience is. This text is fed directly into
// every ad-copy generation prompt.
export const FIRM_DESCRIPTION =
  "Your Company Name, a brief description of your business and what it offers. Service lines: list your main products or services here. Audience: describe your target customers here.";

async function getGeminiConfig(): Promise<{ key: string; contentModel: string; imageModel: string }> {
  const rows = await db
    .select()
    .from(credentialsTable)
    .where(inArray(credentialsTable.type, ["gemini_api_key", "gemini_content_model", "gemini_image_model"]));

  const map = new Map(rows.map((r) => [r.type, r.encryptedValue]));
  const keyRow = map.get("gemini_api_key");
  if (!keyRow) throw new Error("Gemini API key not configured");

  // gemini_api_key is a secret — must be encrypted
  const keyResult = safeDecrypt(keyRow);
  if (!keyResult.ok) throw new Error("Credential needs to be reconfigured: gemini_api_key");

  return {
    key: keyResult.value,
    // config types (gemini_content_model, gemini_image_model) are stored plain — no decryption needed
    contentModel: map.get("gemini_content_model") ?? DEFAULT_CONTENT_MODEL,
    imageModel: map.get("gemini_image_model") ?? DEFAULT_IMAGE_MODEL,
  };
}

export async function testGeminiConnection(): Promise<{ ok: boolean; message: string }> {
  try {
    const { key, contentModel } = await getGeminiConfig();
    const genai = new GoogleGenerativeAI(key);
    const model = genai.getGenerativeModel({ model: contentModel });
    await model.generateContent("ping");
    return { ok: true, message: `Connected — using model ${contentModel}` };
  } catch (err) {
    return { ok: false, message: err instanceof Error ? err.message : "Connection failed" };
  }
}

export interface KeywordData {
  keyword: string;
  trend_score: number;
  trend_direction: string;
  delhi_volume: number;
  area_demand?: Array<{ area: string; value: number }>;
  city_demand?: Array<{ city: string; value: number }>;
  strategist_report?: string;
}

export async function generateRSACopy(keywords: KeywordData[]): Promise<
  Array<{
    keyword: string;
    headlines: string[];
    descriptions: string[];
    validation_warnings: string[];
  }>
> {
  const { key, contentModel } = await getGeminiConfig();
  const genai = new GoogleGenerativeAI(key);
  const model = genai.getGenerativeModel({ model: contentModel });

  const prompt = `You are an expert Google Ads copywriter for ${FIRM_DESCRIPTION}

Generate RSA (Responsive Search Ad) copy for the following keywords based on the market intelligence data. Return ONLY valid JSON.

Keywords and data:
${JSON.stringify(keywords, null, 2)}

Requirements per keyword:
- 5 unique headlines, each ≤30 characters (count carefully, spaces count)
- 3 unique descriptions, each ≤90 characters (count carefully, spaces count)
- Headlines: benefit-focused, include keyword naturally where possible, no unsupported superlatives (best/top/world's), no exclamation marks
- Descriptions: clear call to action, feature a value proposition, end with a soft CTA
- Higher weight on keywords with higher trend_score and delhi_volume
- Brand voice: formal, authoritative, and credible — the tone of a respected financial advisory. Plain English, no jargon.
- No guaranteed-returns claims, no "get rich", no unverifiable performance figures, no pressure tactics — copy must be compliant for a regulated financial services advertiser
- Banned words: unlock, elevate, navigate, leverage, seamless, robust, transformative, game-changer
- Use ₹ for figures if mentioned, use Indian English (not US English)
- No emojis, no ALL CAPS, no special characters except ₹ and commas

Return a JSON array, one object per keyword:
[
  {
    "keyword": "...",
    "headlines": ["...", "...", "...", "...", "..."],
    "descriptions": ["...", "...", "..."]
  }
]

Return ONLY the JSON array, no markdown, no explanation.`;

  const result = await model.generateContent(prompt);
  const text = result.response.text().trim();

  // Strip markdown code fences if present
  const cleaned = text.replace(/^```(?:json)?\n?/, "").replace(/\n?```$/, "").trim();
  const parsed = JSON.parse(cleaned) as Array<{
    keyword: string;
    headlines: string[];
    descriptions: string[];
  }>;

  // Hard cap: Google Ads rejects any RSA description over 90 characters —
  // the prompt asks Gemini to respect this, but LLM output isn't
  // guaranteed to comply (it previously produced a 93-char description
  // that broke staging). Truncate at the last word boundary so generated
  // copy can never exceed the limit, instead of relying on a human to
  // notice a warning and fix it by hand.
  const DESCRIPTION_LIMIT = 90;
  function enforceDescriptionLimit(text: string): string {
    if (text.length <= DESCRIPTION_LIMIT) return text;
    const truncated = text.slice(0, DESCRIPTION_LIMIT);
    const lastSpace = truncated.lastIndexOf(" ");
    return (lastSpace > 0 ? truncated.slice(0, lastSpace) : truncated).trimEnd();
  }

  return parsed.map((item) => {
    const descriptions = item.descriptions.map(enforceDescriptionLimit);

    const warnings: string[] = [];
    item.headlines.forEach((h, i) => {
      if (h.length > 30) warnings.push(`Headline ${i + 1} exceeds 30 chars (${h.length})`);
    });
    if (item.headlines.length < 3) warnings.push("Fewer than 3 headlines");
    if (descriptions.length < 2) warnings.push("Fewer than 2 descriptions");
    return { ...item, descriptions, validation_warnings: warnings };
  });
}

/** Google Ads' business-name asset caps at 25 chars — the short brand name, not the legal entity. */
// TODO: replace with your business's actual name — used as the brand name
// in generated ad copy.
export const BRAND_BUSINESS_NAME = "Your Company Name";

export type CreativeAdType = "DISPLAY" | "PERFORMANCE_MAX" | "DEMAND_GEN";

export interface GeneratedCreativeCopy {
  business_name: string;
  headlines: string[];
  long_headlines: string[];
  descriptions: string[];
  validation_warnings: string[];
}

/** Per-ad-type asset limits Google Ads enforces at staging. */
const CREATIVE_LIMITS: Record<
  CreativeAdType,
  { headlineLen: number; headlineCount: number; longHeadlineLen: number; longHeadlineCount: number; descriptionCount: number }
> = {
  DISPLAY: { headlineLen: 30, headlineCount: 5, longHeadlineLen: 90, longHeadlineCount: 1, descriptionCount: 4 },
  PERFORMANCE_MAX: { headlineLen: 30, headlineCount: 10, longHeadlineLen: 90, longHeadlineCount: 3, descriptionCount: 4 },
  DEMAND_GEN: { headlineLen: 40, headlineCount: 5, longHeadlineLen: 90, longHeadlineCount: 0, descriptionCount: 4 },
};

/** Trim to `max` chars at the last word boundary — never exceed a Google Ads limit. */
function hardCap(text: string, max: number): string {
  if (text.length <= max) return text;
  const cut = text.slice(0, max);
  const lastSpace = cut.lastIndexOf(" ");
  return (lastSpace > 8 ? cut.slice(0, lastSpace) : cut).trimEnd();
}

/**
 * Generates the text for a Display / Performance Max / Demand Gen creative
 * with Gemini — the image-campaign equivalent of generateRSACopy(). Uses the
 * run's keywords and strategist report as context, then hard-enforces the
 * per-type character and count limits so staging can never be rejected on
 * copy. Business name is the constant brand name, not generated.
 */
export async function generateCreativeCopy(
  adType: CreativeAdType,
  keywords: KeywordData[],
  strategistReport?: string,
): Promise<GeneratedCreativeCopy> {
  const { key, contentModel } = await getGeminiConfig();
  const genai = new GoogleGenerativeAI(key);
  const model = genai.getGenerativeModel({ model: contentModel });

  const limits = CREATIVE_LIMITS[adType];
  const channelNote =
    adType === "DEMAND_GEN"
      ? "Demand Gen ads run in Discover, Gmail and YouTube feeds — visual, editorial, slightly more conversational than Search."
      : adType === "PERFORMANCE_MAX"
        ? "Performance Max assembles these across Search, Display, YouTube, Gmail and Maps — keep them broadly applicable."
        : "Display ads run as banners across the Google Display Network.";

  const prompt = `You are a Google Ads copywriter for ${FIRM_DESCRIPTION}

Write the text for one ${adType.replace("_", " ")} campaign creative. ${channelNote}

Context — keywords and demand for this run:
${JSON.stringify(
    keywords.map((k) => ({ keyword: k.keyword, trend_score: k.trend_score, trend_direction: k.trend_direction, delhi_volume: k.delhi_volume })),
    null,
    2,
  )}
${strategistReport ? `\nStrategist report (for tone and angle):\n${strategistReport.slice(0, 1500)}\n` : ""}
Produce, as JSON:
- "headlines": ${limits.headlineCount} short headlines, each <= ${limits.headlineLen} characters (count characters, spaces included)
${limits.longHeadlineCount > 0 ? `- "long_headlines": ${limits.longHeadlineCount} long headline(s), each <= ${limits.longHeadlineLen} characters\n` : `- "long_headlines": [] (this ad type has no long headline)\n`}- "descriptions": ${limits.descriptionCount} descriptions, each <= 90 characters, each ending on a complete sentence

Rules:
- Formal, authoritative, credible — the voice of a respected financial advisory. Plain English, no jargon.
- No guaranteed-returns claims, no "get rich", no unverifiable performance figures, no pressure tactics — must be compliant for a regulated financial services advertiser.
- Banned words: unlock, elevate, navigate, leverage, seamless, robust, transformative, game-changer.
- No emojis, no ALL CAPS, no exclamation marks. Indian English, ₹ for figures.
- Do not include the brand name as a headline — it is added separately.

Return ONLY this JSON, no markdown, no explanation:
{"headlines": ["..."], "long_headlines": ["..."], "descriptions": ["..."]}`;

  const result = await model.generateContent(prompt);
  const text = result.response.text().trim();
  const cleaned = text.replace(/^```(?:json)?\n?/, "").replace(/\n?```$/, "").trim();
  const parsed = JSON.parse(cleaned) as {
    headlines?: unknown;
    long_headlines?: unknown;
    descriptions?: unknown;
  };

  const asStrings = (v: unknown): string[] =>
    Array.isArray(v) ? v.filter((x): x is string => typeof x === "string" && x.trim().length > 0).map((s) => s.trim()) : [];

  const headlines = asStrings(parsed.headlines)
    .map((h) => hardCap(h, limits.headlineLen))
    .filter((h, i, arr) => arr.indexOf(h) === i)
    .slice(0, adType === "PERFORMANCE_MAX" ? 15 : 5);

  const longHeadlines =
    limits.longHeadlineCount === 0
      ? []
      : asStrings(parsed.long_headlines)
          .map((h) => hardCap(h, limits.longHeadlineLen))
          .filter((h, i, arr) => arr.indexOf(h) === i)
          .slice(0, adType === "PERFORMANCE_MAX" ? 5 : 1);

  const descriptions = asStrings(parsed.descriptions)
    .map((d) => hardCap(d, 90))
    .filter((d, i, arr) => arr.indexOf(d) === i)
    .slice(0, 5);

  const warnings: string[] = [];
  if (headlines.length < 3) warnings.push(`Only ${headlines.length} headlines generated (need at least 3) — regenerate`);
  if (descriptions.length < 2) warnings.push(`Only ${descriptions.length} descriptions generated (need at least 2) — regenerate`);
  if (limits.longHeadlineCount > 0 && longHeadlines.length < 1) warnings.push("No long headline generated — regenerate");

  return {
    business_name: BRAND_BUSINESS_NAME,
    headlines,
    long_headlines: longHeadlines,
    descriptions,
    validation_warnings: warnings,
  };
}
