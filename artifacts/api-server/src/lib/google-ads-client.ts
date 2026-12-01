import { db } from "@workspace/db";
import { credentialsTable } from "@workspace/db";
import { inArray } from "drizzle-orm";
import { safeDecrypt } from "./encryption";

interface GoogleAdsCredentials {
  clientId: string;
  clientSecret: string;
  refreshToken: string;
  developerToken: string;
  customerId: string; // digits only, no hyphens — the target customer account
  loginCustomerId?: string; // digits only — only set when using a Manager (MCC) account
}

const GOOGLE_ADS_REQUIRED_CRED_TYPES = [
  "google_ads_client_id",
  "google_ads_client_secret",
  "google_ads_refresh_token",
  "google_ads_developer_token",
  "google_ads_customer_id",
] as const;

async function getGoogleAdsCredentials(): Promise<GoogleAdsCredentials> {
  // Fetch required creds + the optional login_customer_id in one query
  const allTypes = [
    ...GOOGLE_ADS_REQUIRED_CRED_TYPES,
    "google_ads_login_customer_id",
  ] as const;
  const rows = await db
    .select()
    .from(credentialsTable)
    .where(inArray(credentialsTable.type, [...allTypes]));

  const rawMap = new Map(rows.map((r) => [r.type, r.encryptedValue]));

  const missing = GOOGLE_ADS_REQUIRED_CRED_TYPES.filter((t) => !rawMap.has(t));
  if (missing.length > 0)
    throw new Error(`Missing Google Ads credentials: ${missing.join(", ")}`);

  // Decrypt each required credential individually
  const decrypted = new Map<string, string>();
  for (const type of GOOGLE_ADS_REQUIRED_CRED_TYPES) {
    const result = safeDecrypt(rawMap.get(type)!);
    if (!result.ok)
      throw new Error(`Credential needs to be reconfigured: ${type}`);
    decrypted.set(type, result.value);
  }

  // Decrypt optional login_customer_id only if it exists in the DB
  let loginCustomerId: string | undefined;
  const rawLoginId = rawMap.get("google_ads_login_customer_id");
  if (rawLoginId !== undefined) {
    const result = safeDecrypt(rawLoginId);
    if (!result.ok)
      throw new Error(
        "Credential needs to be reconfigured: google_ads_login_customer_id",
      );
    loginCustomerId = result.value.replace(/-/g, "");
  }

  return {
    clientId: decrypted.get("google_ads_client_id")!,
    clientSecret: decrypted.get("google_ads_client_secret")!,
    refreshToken: decrypted.get("google_ads_refresh_token")!,
    developerToken: decrypted.get("google_ads_developer_token")!,
    customerId: decrypted.get("google_ads_customer_id")!.replace(/-/g, ""),
    loginCustomerId,
  };
}

async function refreshAccessToken(
  creds: GoogleAdsCredentials,
): Promise<string> {
  const resp = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      client_id: creds.clientId,
      client_secret: creds.clientSecret,
      refresh_token: creds.refreshToken,
      grant_type: "refresh_token",
    }),
  });
  if (!resp.ok) {
    let body: Record<string, string> = {};
    try {
      body = (await resp.json()) as Record<string, string>;
    } catch {
      /* non-JSON */
    }
    const code = body["error"] ?? "";
    if (code === "invalid_client")
      throw new Error(
        "Invalid OAuth credentials (check Client ID and Client Secret)",
      );
    if (code === "invalid_grant")
      throw new Error(
        "Invalid or expired refresh token — re-enter the Refresh Token in Settings",
      );
    if (code === "unauthorized_client")
      throw new Error("OAuth client is not authorized to use this grant type");
    throw new Error(
      `OAuth2 token refresh failed (${resp.status}): ${body["error_description"] ?? code}`,
    );
  }
  const data = (await resp.json()) as { access_token: string };
  return data.access_token;
}

/** Parse a Google Ads API error response into a human-readable message. */
async function parseAdsApiError(resp: Response): Promise<string> {
  const raw = await resp.text();

  // Google's generic routing 404 comes back as HTML — never show it to the user
  if (raw.trimStart().startsWith("<")) {
    console.error(
      `[google-ads] HTTP ${resp.status} — HTML error page (endpoint not found)`,
    );
    return `Google Ads API endpoint error (HTTP ${resp.status}) — possible API version or URL format issue`;
  }

  let body: Record<string, unknown> = {};
  try {
    body = JSON.parse(raw) as Record<string, unknown>;
  } catch {
    /* non-JSON */
  }

  // Log the full technical detail server-side (no secrets in the object)
  console.error(`[google-ads] HTTP ${resp.status}`, JSON.stringify(body));

  const error = body["error"] as Record<string, unknown> | undefined;
  const status = (error?.["status"] as string) ?? "";
  const message = (error?.["message"] as string) ?? "";

  // Try to pull the Google Ads-specific error code from the details array
  let adsErrorCode = "";
  const details = error?.["details"] as unknown[] | undefined;
  if (Array.isArray(details)) {
    for (const detail of details) {
      const d = detail as Record<string, unknown>;
      const errors = d["errors"] as unknown[] | undefined;
      if (Array.isArray(errors) && errors.length > 0) {
        const first = errors[0] as Record<string, unknown>;
        const ec = first["errorCode"] as Record<string, string> | undefined;
        if (ec) adsErrorCode = Object.values(ec)[0] ?? "";
      }
    }
  }

  if (status === "UNAUTHENTICATED" || resp.status === 401)
    return "Invalid OAuth credentials or access token";
  if (
    status === "PERMISSION_DENIED" ||
    adsErrorCode === "USER_PERMISSION_DENIED"
  )
    return "No access to this Google Ads customer account";
  if (adsErrorCode === "DEVELOPER_TOKEN_NOT_APPROVED")
    return "Developer token is not approved for production access";
  if (adsErrorCode === "DEVELOPER_TOKEN_PROHIBITED")
    return "Developer token is prohibited";
  if (adsErrorCode === "CUSTOMER_NOT_FOUND")
    return "Customer account not found — check the Customer ID";
  if (resp.status === 404)
    return "Customer account not found — check the Customer ID";
  if (message) return message.slice(0, 300);
  return `Google Ads API error (HTTP ${resp.status})`;
}

// Current stable Google Ads API version
const ADS_API_VERSION = "v24";
const ADS_API_BASE = `https://googleads.googleapis.com/${ADS_API_VERSION}`;

function adsApiHeaders(
  accessToken: string,
  developerToken: string,
  loginCustomerId?: string,
) {
  return {
    Authorization: `Bearer ${accessToken}`,
    "developer-token": developerToken,
    "Content-Type": "application/json",
    // login-customer-id is only sent when explicitly configured (MCC/Manager Account access).
    // For direct advertiser account access this header must be omitted.
    ...(loginCustomerId ? { "login-customer-id": loginCustomerId } : {}),
  };
}

export async function testGoogleAdsConnection(): Promise<{
  ok: boolean;
  message: string;
}> {
  try {
    const creds = await getGoogleAdsCredentials();

    // Step 1: verify OAuth credentials and get an access token
    const accessToken = await refreshAccessToken(creds);

    // Step 2: verify Google Ads API access with a minimal GAQL query.
    // POST /customers/{id}/googleAdsService:search is the canonical test —
    // there is no GET /customers/{id} REST endpoint in the Google Ads API.

    const customerId = creds.customerId.replace(/[-\s]/g, "");

    const url = `${ADS_API_BASE}/customers/${customerId}/googleAds:search`;
    const resp = await fetch(url, {
      method: "POST",
      headers: adsApiHeaders(
        accessToken,
        creds.developerToken,
        creds.loginCustomerId,
      ),
      body: JSON.stringify({
        query:
          "SELECT customer.id, customer.descriptive_name, customer.currency_code FROM customer LIMIT 1",
      }),
    });

    if (!resp.ok) {
      const message = await parseAdsApiError(resp);
      return { ok: false, message };
    }

    const data = (await resp.json()) as {
      results?: Array<{
        customer?: { descriptiveName?: string; currencyCode?: string };
      }>;
    };
    const name =
      data.results?.[0]?.customer?.descriptiveName ?? creds.customerId;
    const currency = data.results?.[0]?.customer?.currencyCode ?? "";
    return {
      ok: true,
      message: `Connected to Google Ads account "${name}"${currency ? ` (${currency})` : ""}`,
    };
  } catch (err) {
    return {
      ok: false,
      message: err instanceof Error ? err.message : "Connection failed",
    };
  }
}

/**
 * Read-only diagnostic: figures out whether the configured customer_id is a
 * manager (MCC) account (campaigns can't be created there directly) or a
 * client account that needs a login_customer_id to be reachable through its
 * manager. Uses listAccessibleCustomers, which works without a
 * login-customer-id header.
 */
export async function diagnoseGoogleAdsAccount(): Promise<{
  configuredCustomerId: string;
  configuredLoginCustomerId: string | null;
  accessibleCustomers: Array<{
    id: string;
    descriptiveName: string | null;
    isManager: boolean | null;
    error: string | null;
  }>;
  configuredIsDirectlyAccessible: boolean;
  diagnosis: string;
}> {
  const creds = await getGoogleAdsCredentials();
  const accessToken = await refreshAccessToken(creds);
  const headers = adsApiHeaders(accessToken, creds.developerToken); // no login-customer-id — this call doesn't need it

  const listResp = await fetch(`${ADS_API_BASE}/customers:listAccessibleCustomers`, {
    method: "GET",
    headers,
  });
  if (!listResp.ok) {
    throw new Error(`listAccessibleCustomers failed: ${await parseAdsApiError(listResp)}`);
  }
  const listData = (await listResp.json()) as { resourceNames?: string[] };
  const accessibleIds = (listData.resourceNames ?? []).map((rn) => rn.split("/").pop()!);

  const accessibleCustomers = await Promise.all(
    accessibleIds.map(async (id) => {
      try {
        const resp = await fetch(`${ADS_API_BASE}/customers/${id}/googleAds:search`, {
          method: "POST",
          headers,
          body: JSON.stringify({
            query: "SELECT customer.id, customer.descriptive_name, customer.manager FROM customer LIMIT 1",
          }),
        });
        if (!resp.ok) {
          return { id, descriptiveName: null, isManager: null, error: await parseAdsApiError(resp) };
        }
        const data = (await resp.json()) as {
          results?: Array<{ customer?: { descriptiveName?: string; manager?: boolean } }>;
        };
        const c = data.results?.[0]?.customer;
        return { id, descriptiveName: c?.descriptiveName ?? null, isManager: c?.manager ?? null, error: null };
      } catch (err) {
        return { id, descriptiveName: null, isManager: null, error: err instanceof Error ? err.message : String(err) };
      }
    }),
  );

  const configuredIsDirectlyAccessible = accessibleIds.includes(creds.customerId);
  const managers = accessibleCustomers.filter((c) => c.isManager === true);

  let diagnosis: string;
  if (configuredIsDirectlyAccessible) {
    const self = accessibleCustomers.find((c) => c.id === creds.customerId);
    if (self?.isManager) {
      diagnosis = `google_ads_customer_id (${creds.customerId}) IS a Manager (MCC) account — campaigns can only be created on a client account. Use one of your client account IDs instead.`;
    } else {
      diagnosis = `google_ads_customer_id (${creds.customerId}) is a directly-accessible client account, not a manager account — the OPERATION_NOT_PERMITTED_FOR_CONTEXT error is likely something else (e.g. account permissions/role of the OAuth user, or account setup state).`;
    }
  } else if (managers.length > 0) {
    diagnosis = `google_ads_customer_id (${creds.customerId}) is NOT directly accessible to your OAuth credentials — it's likely a client account managed by one of these manager account(s): ${managers.map((m) => `${m.id}${m.descriptiveName ? ` (${m.descriptiveName})` : ""}`).join(", ")}. Set google_ads_login_customer_id in Settings to the correct manager account's ID.`;
  } else {
    diagnosis = `google_ads_customer_id (${creds.customerId}) is not directly accessible and no manager accounts were found on this OAuth identity — the refresh token may belong to the wrong Google user, or lack access to this account entirely.`;
  }

  return {
    configuredCustomerId: creds.customerId,
    configuredLoginCustomerId: creds.loginCustomerId ?? null,
    accessibleCustomers,
    configuredIsDirectlyAccessible,
    diagnosis,
  };
}

/**
 * How much of the Google Ads account's approved budget is left to spend.
 * Only meaningful for prepaid-style accounts with an account_budget resource
 * (the common case in India) — invoiced/postpaid accounts have no spending
 * limit to report, in which case this returns available_to_spend: null.
 */
export async function getAccountBudget(): Promise<{
  availableToSpend: number | null;
  currency: string;
  approvedSpendingLimit: number | null;
  amountServed: number;
}> {
  const creds = await getGoogleAdsCredentials();
  const accessToken = await refreshAccessToken(creds);
  const headers = adsApiHeaders(accessToken, creds.developerToken, creds.loginCustomerId);
  const base = `${ADS_API_BASE}/customers/${creds.customerId}`;

  async function gaql(query: string) {
    const resp = await fetch(`${base}/googleAds:search`, {
      method: "POST",
      headers,
      body: JSON.stringify({ query }),
    });
    if (!resp.ok) throw new Error(`Account budget query failed: ${await parseAdsApiError(resp)}`);
    return await resp.json();
  }

  const [customerData, budgetData] = await Promise.all([
    gaql("SELECT customer.currency_code FROM customer LIMIT 1"),
    gaql(
      "SELECT account_budget.approved_spending_limit_micros, account_budget.total_adjustments_micros, account_budget.amount_served_micros FROM account_budget WHERE account_budget.status = 'APPROVED'",
    ),
  ]) as [
    { results?: Array<{ customer?: { currencyCode?: string } }> },
    {
      results?: Array<{
        accountBudget?: {
          approvedSpendingLimitMicros?: string;
          totalAdjustmentsMicros?: string;
          amountServedMicros?: string;
        };
      }>;
    },
  ];

  const currency = customerData.results?.[0]?.customer?.currencyCode ?? "INR";
  const microsToUnits = (micros?: string) => (micros !== undefined ? Number(micros) / 1_000_000 : 0);

  // Multiple account_budget rows are possible (e.g. renewed budgets); sum them.
  let approvedSpendingLimit = 0;
  let amountServed = 0;
  let hasSpendingLimit = false;
  for (const row of budgetData.results ?? []) {
    const b = row.accountBudget;
    if (!b) continue;
    amountServed += microsToUnits(b.amountServedMicros);
    if (b.approvedSpendingLimitMicros !== undefined) {
      hasSpendingLimit = true;
      approvedSpendingLimit += microsToUnits(b.approvedSpendingLimitMicros) + microsToUnits(b.totalAdjustmentsMicros);
    }
  }

  return {
    availableToSpend: hasSpendingLimit ? Math.max(0, approvedSpendingLimit - amountServed) : null,
    currency,
    approvedSpendingLimit: hasSpendingLimit ? approvedSpendingLimit : null,
    amountServed,
  };
}

/** TEMP — archives a campaign (Google Ads has no hard delete, only REMOVED status). */
export async function debugRemoveCampaign(googleCampaignId: string): Promise<void> {
  const creds = await getGoogleAdsCredentials();
  const accessToken = await refreshAccessToken(creds);
  const headers = adsApiHeaders(accessToken, creds.developerToken, creds.loginCustomerId);
  const base = `${ADS_API_BASE}/customers/${creds.customerId}`;
  const resourceName = `customers/${creds.customerId}/campaigns/${googleCampaignId}`;
  const resp = await fetch(`${base}/campaigns:mutate`, {
    method: "POST",
    headers,
    body: JSON.stringify({ operations: [{ remove: resourceName }] }),
  });
  if (!resp.ok) throw new Error(`Remove campaign failed: ${await parseAdsApiError(resp)}`);
}

/** TEMP — runs an arbitrary read-only GAQL query for verifying staged state. */
export async function debugGaql(query: string): Promise<unknown> {
  const creds = await getGoogleAdsCredentials();
  const accessToken = await refreshAccessToken(creds);
  const headers = adsApiHeaders(accessToken, creds.developerToken, creds.loginCustomerId);
  const resp = await fetch(`${ADS_API_BASE}/customers/${creds.customerId}/googleAds:search`, {
    method: "POST",
    headers,
    body: JSON.stringify({ query }),
  });
  if (!resp.ok) return { error: await parseAdsApiError(resp) };
  return await resp.json();
}

/** TEMP — raw suggest response for debugging country-filtering behavior. */
export async function debugGeoRaw(names: string[]): Promise<unknown> {
  const creds = await getGoogleAdsCredentials();
  const accessToken = await refreshAccessToken(creds);
  const headers = adsApiHeaders(accessToken, creds.developerToken, creds.loginCustomerId);
  const resp = await fetch(`${ADS_API_BASE}/geoTargetConstants:suggest`, {
    method: "POST",
    headers,
    body: JSON.stringify({ locale: "en", countryCode: "IN", locationNames: { names } }),
  });
  if (!resp.ok) return { error: await parseAdsApiError(resp) };
  return await resp.json();
}

// Known official-name renames where Google Ads' geo database uses a name
// that differs from what the market intelligence data / common usage uses.
// Confirmed cases only — this is not a fuzzy-matching escape hatch.
const GEO_NAME_ALIASES: Record<string, string> = {
  gurgaon: "gurugram", // renamed 2016; NCR market intelligence data still uses "Gurgaon"
};

/**
 * Resolves city names to Google Ads geoTargetConstant IDs via
 * GeoTargetConstantService.SuggestGeoTargetConstants. Filters to
 * targetType "City" specifically (a name search returns city, state,
 * district, etc. — using the wrong one would silently target the wrong
 * geography). Names that don't resolve to a city are omitted, not guessed.
 */
export async function resolveGeoTargetIds(
  names: string[],
): Promise<Array<{ name: string; id: string; resourceName: string }>> {
  if (names.length === 0) return [];

  const creds = await getGoogleAdsCredentials();
  const accessToken = await refreshAccessToken(creds);
  const headers = adsApiHeaders(accessToken, creds.developerToken, creds.loginCustomerId);

  const resp = await fetch(`${ADS_API_BASE}/geoTargetConstants:suggest`, {
    method: "POST",
    headers,
    body: JSON.stringify({
      locale: "en",
      countryCode: "IN",
      locationNames: { names },
    }),
  });
  if (!resp.ok) throw new Error(`Geo target lookup failed: ${await parseAdsApiError(resp)}`);

  const data = (await resp.json()) as {
    geoTargetConstantSuggestions?: Array<{
      geoTargetConstant?: { resourceName?: string; id?: string; name?: string; targetType?: string };
      searchTerm?: string;
      reach?: string;
    }>;
  };

  const normalize = (s: string) => s.trim().toLowerCase();

  const resolved: Array<{ name: string; id: string; resourceName: string }> = [];
  for (const searchName of names) {
    // IMPORTANT: SuggestGeoTargetConstants does NOT reliably return "no
    // results" for unmatched input — it can return fuzzy/unrelated
    // suggestions instead (observed: "Atlantis" → "Ernakulam", a real
    // Kerala city with no textual relationship). targetType === "City"
    // alone is not enough to trust a match; the returned name must also
    // exactly equal (case-insensitively) what was searched for, otherwise
    // we'd silently target the wrong geography.
    const expectedName = GEO_NAME_ALIASES[normalize(searchName)] ?? normalize(searchName);
    const cityMatches = (data.geoTargetConstantSuggestions ?? []).filter(
      (s) =>
        s.searchTerm === searchName &&
        s.geoTargetConstant?.targetType === "City" &&
        normalize(s.geoTargetConstant?.name ?? "") === expectedName,
    );
    const best = cityMatches.sort((a, b) => Number(b.reach ?? 0) - Number(a.reach ?? 0))[0];
    if (best?.geoTargetConstant?.id && best.geoTargetConstant.resourceName) {
      resolved.push({
        name: searchName,
        id: best.geoTargetConstant.id,
        resourceName: best.geoTargetConstant.resourceName,
      });
    }
  }
  return resolved;
}

export interface AdGroupSpec {
  name: string;
  keyword: string;
  dailyBudgetMicros: number;
  headlines: string[];
  descriptions: string[];
  matchType: "BROAD" | "PHRASE" | "EXACT";
}

export interface CampaignTargetingSpec {
  geoTargets: string[]; // city names — resolved to geoTargetConstant IDs here
  deviceBidModifiers: { mobile: number; desktop: number; tablet: number };
  adSchedule: Array<{ dayOfWeek: string; startHour: number; endHour: number }>;
}

export interface StagedCampaignResult {
  googleCampaignId: string;
  adGroups: Array<{ keyword: string; googleAdGroupId: string }>;
  unresolvedGeoTargets: string[];
}

export interface CampaignCreativeSpec {
  businessName: string;
  headlines: string[];
  longHeadlines: string[];
  descriptions: string[];
  finalUrl: string;
}

export interface CampaignAssetSpec {
  assetType: "MARKETING_IMAGE" | "SQUARE_MARKETING_IMAGE" | "LOGO";
  imageData: string; // base64, no data: prefix
  mimeType: string;
  fileName: string;
}

/** Shared by all campaign types — creates the CampaignBudget resource. */
async function createCampaignBudget(
  headers: Record<string, string>,
  base: string,
  name: string,
  amountMicros: number,
): Promise<string> {
  const resp = await fetch(`${base}/campaignBudgets:mutate`, {
    method: "POST",
    headers,
    body: JSON.stringify({
      // explicitlyShared: false — every campaign here gets its own
      // freshly-created budget that's never actually shared with another
      // campaign, but Google Ads defaults new budgets to shared=true unless
      // told otherwise. Performance Max specifically rejects shared budgets
      // outright (BIDDING_STRATEGY_TYPE_INCOMPATIBLE_WITH_SHARED_BUDGET), so
      // this needs to be explicit for all campaign types, not just PMax.
      operations: [{ create: { name, amountMicros, deliveryMethod: "STANDARD", explicitlyShared: false } }],
    }),
  });
  if (!resp.ok) throw new Error(`Campaign budget creation failed: ${await parseAdsApiError(resp)}`);
  const data = (await resp.json()) as { results: [{ resourceName: string }] };
  return data.results[0].resourceName;
}

/**
 * Shared by all campaign types — applies geo/device/schedule targeting via
 * CampaignCriterionService. `allowDeviceAndSchedule` should be false for
 * Performance Max, which doesn't support manual device bid modifiers or ad
 * scheduling (bidding and placement/timing decisions are fully automated) —
 * only location targeting applies there.
 */
async function applyCampaignTargeting(
  headers: Record<string, string>,
  base: string,
  campaignResourceName: string,
  targeting: CampaignTargetingSpec,
  allowDeviceAndSchedule: boolean,
): Promise<string[]> {
  const criterionOps: unknown[] = [];

  const resolvedGeo = await resolveGeoTargetIds(targeting.geoTargets);
  const unresolvedGeoTargets = targeting.geoTargets.filter(
    (name) => !resolvedGeo.some((r) => r.name === name),
  );
  for (const geo of resolvedGeo) {
    criterionOps.push({
      create: { campaign: campaignResourceName, location: { geoTargetConstant: geo.resourceName } },
    });
  }

  if (allowDeviceAndSchedule) {
    const deviceTypeMap: Record<"mobile" | "desktop" | "tablet", "MOBILE" | "DESKTOP" | "TABLET"> = {
      mobile: "MOBILE",
      desktop: "DESKTOP",
      tablet: "TABLET",
    };
    for (const [key, type] of Object.entries(deviceTypeMap) as Array<
      [keyof typeof deviceTypeMap, (typeof deviceTypeMap)[keyof typeof deviceTypeMap]]
    >) {
      const modifier = targeting.deviceBidModifiers[key];
      // Only create a criterion when there's an actual adjustment — 1.0 (no
      // change) is Google Ads' implicit default, so omitting it is equivalent
      // and keeps the account free of no-op criteria.
      if (modifier !== undefined && modifier !== 1) {
        criterionOps.push({ create: { campaign: campaignResourceName, device: { type }, bidModifier: modifier } });
      }
    }

    for (const block of targeting.adSchedule) {
      criterionOps.push({
        create: {
          campaign: campaignResourceName,
          adSchedule: {
            dayOfWeek: block.dayOfWeek,
            startHour: block.startHour,
            startMinute: "ZERO",
            endHour: block.endHour,
            endMinute: "ZERO",
          },
        },
      });
    }
  }

  if (criterionOps.length > 0) {
    const resp = await fetch(`${base}/campaignCriteria:mutate`, {
      method: "POST",
      headers,
      body: JSON.stringify({ operations: criterionOps }),
    });
    if (!resp.ok) throw new Error(`Campaign targeting setup failed: ${await parseAdsApiError(resp)}`);
  }

  return unresolvedGeoTargets;
}

/** Shared by Display and Performance Max — uploads one image as an Asset resource. */
async function uploadImageAsset(
  headers: Record<string, string>,
  base: string,
  asset: CampaignAssetSpec,
): Promise<string> {
  const resp = await fetch(`${base}/assets:mutate`, {
    method: "POST",
    headers,
    body: JSON.stringify({
      operations: [
        {
          create: {
            name: asset.fileName,
            type: "IMAGE",
            imageAsset: { data: asset.imageData },
          },
        },
      ],
    }),
  });
  if (!resp.ok)
    throw new Error(`Image asset upload failed for "${asset.fileName}": ${await parseAdsApiError(resp)}`);
  const data = (await resp.json()) as { results: [{ resourceName: string }] };
  return data.results[0].resourceName;
}

/**
 * Creates: CampaignBudget → Campaign → Targeting criteria → AdGroups → RSA Ads — all PAUSED
 */
export async function stageCampaign(
  campaignName: string,
  totalDailyBudgetMicros: number,
  adGroups: AdGroupSpec[],
  targeting: CampaignTargetingSpec,
): Promise<StagedCampaignResult> {
  const creds = await getGoogleAdsCredentials();
  const accessToken = await refreshAccessToken(creds);
  const headers = adsApiHeaders(
    accessToken,
    creds.developerToken,
    creds.loginCustomerId,
  );
  const customerId = creds.customerId;
  const base = `${ADS_API_BASE}/customers/${customerId}`;

  // 1. Create CampaignBudget
  const budgetResourceName = await createCampaignBudget(headers, base, `${campaignName} Budget`, totalDailyBudgetMicros);

  // 2. Create Campaign (PAUSED, Manual CPC)
  const campaignResp = await fetch(`${base}/campaigns:mutate`, {
    method: "POST",
    headers,
    body: JSON.stringify({
      operations: [
        {
          create: {
            name: campaignName,
            status: "PAUSED",
            campaignBudget: budgetResourceName,
            advertisingChannelType: "SEARCH",
            manualCpc: {},
            // Mandatory since Google's 2025 EU political advertising
            // transparency rules — Google rejects (and since April 2026,
            // blocks ALL campaign mutates on the account for) any campaign
            // missing this declaration. Growth Console ads are not
            // political advertising.
            containsEuPoliticalAdvertising:
              "DOES_NOT_CONTAIN_EU_POLITICAL_ADVERTISING",
            networkSettings: {
              targetGoogleSearch: true,
              targetSearchNetwork: true,
              targetContentNetwork: false,
            },
          },
        },
      ],
    }),
  });
  if (!campaignResp.ok)
    throw new Error(`Campaign creation failed: ${await parseAdsApiError(campaignResp)}`);
  const campaignData = (await campaignResp.json()) as {
    results: [{ resourceName: string }];
  };
  const campaignResourceName = campaignData.results[0].resourceName;
  const googleCampaignId = campaignResourceName.split("/").pop()!;

  // 2b. Campaign-level targeting: geo, device bid modifiers, ad schedule.
  const unresolvedGeoTargets = await applyCampaignTargeting(headers, base, campaignResourceName, targeting, true);

  // 3. Create AdGroups + RSA Ads
  const createdAdGroups: Array<{ keyword: string; googleAdGroupId: string }> =
    [];

  for (const ag of adGroups) {
    // Create Ad Group
    const agResp = await fetch(`${base}/adGroups:mutate`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        operations: [
          {
            create: {
              name: ag.name,
              campaign: campaignResourceName,
              status: "PAUSED",
              type: "SEARCH_STANDARD",
              cpcBidMicros: 500000, // ₹0.50 default CPC
            },
          },
        ],
      }),
    });
    if (!agResp.ok)
      throw new Error(
        `Ad group creation failed for "${ag.name}": ${await parseAdsApiError(agResp)}`,
      );
    const agData = (await agResp.json()) as {
      results: [{ resourceName: string }];
    };
    const agResourceName = agData.results[0].resourceName;
    const googleAdGroupId = agResourceName.split("/").pop()!;

    // Add keyword to ad group
    await fetch(`${base}/adGroupCriteria:mutate`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        operations: [
          {
            create: {
              adGroup: agResourceName,
              status: "ENABLED",
              keyword: {
                text: ag.keyword,
                matchType: ag.matchType,
              },
            },
          },
        ],
      }),
    });

    // Create RSA ad
    const adResp = await fetch(`${base}/adGroupAds:mutate`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        operations: [
          {
            create: {
              adGroup: agResourceName,
              status: "PAUSED",
              ad: {
                responsiveSearchAd: {
                  headlines: ag.headlines.map((text) => ({ text })),
                  descriptions: ag.descriptions.map((text) => ({ text })),
                },
                finalUrls: ["https://example.com"],
              },
            },
          },
        ],
      }),
    });
    if (!adResp.ok)
      throw new Error(
        `RSA ad creation failed for "${ag.name}": ${await parseAdsApiError(adResp)}`,
      );

    createdAdGroups.push({ keyword: ag.keyword, googleAdGroupId });
  }

  return { googleCampaignId, adGroups: createdAdGroups, unresolvedGeoTargets };
}

export interface StagedCreativeCampaignResult {
  googleCampaignId: string;
  unresolvedGeoTargets: string[];
}

/**
 * Creates: CampaignBudget → Campaign(DISPLAY) → Targeting → image Assets →
 * AdGroup → Responsive Display Ad — all PAUSED. Display's text fields
 * (headlines/long headline/descriptions/business name) are inline on the ad,
 * same as Search RSA — only images need separate Asset resources first.
 */
export async function stageDisplayCampaign(
  campaignName: string,
  totalDailyBudgetMicros: number,
  creative: CampaignCreativeSpec,
  assets: CampaignAssetSpec[],
  targeting: CampaignTargetingSpec,
): Promise<StagedCreativeCampaignResult> {
  const creds = await getGoogleAdsCredentials();
  const accessToken = await refreshAccessToken(creds);
  const headers = adsApiHeaders(accessToken, creds.developerToken, creds.loginCustomerId);
  const base = `${ADS_API_BASE}/customers/${creds.customerId}`;

  const budgetResourceName = await createCampaignBudget(headers, base, `${campaignName} Budget`, totalDailyBudgetMicros);

  const campaignResp = await fetch(`${base}/campaigns:mutate`, {
    method: "POST",
    headers,
    body: JSON.stringify({
      operations: [
        {
          create: {
            name: campaignName,
            status: "PAUSED",
            campaignBudget: budgetResourceName,
            advertisingChannelType: "DISPLAY",
            manualCpc: {},
            containsEuPoliticalAdvertising: "DOES_NOT_CONTAIN_EU_POLITICAL_ADVERTISING",
          },
        },
      ],
    }),
  });
  if (!campaignResp.ok) throw new Error(`Campaign creation failed: ${await parseAdsApiError(campaignResp)}`);
  const campaignData = (await campaignResp.json()) as { results: [{ resourceName: string }] };
  const campaignResourceName = campaignData.results[0].resourceName;
  const googleCampaignId = campaignResourceName.split("/").pop()!;

  const unresolvedGeoTargets = await applyCampaignTargeting(headers, base, campaignResourceName, targeting, true);

  // Upload every image asset first, grouped by field type.
  const uploaded = await Promise.all(
    assets.map(async (a) => ({ type: a.assetType, resourceName: await uploadImageAsset(headers, base, a) })),
  );
  const byType = (t: CampaignAssetSpec["assetType"]) =>
    uploaded.filter((u) => u.type === t).map((u) => ({ asset: u.resourceName }));

  const agResp = await fetch(`${base}/adGroups:mutate`, {
    method: "POST",
    headers,
    body: JSON.stringify({
      operations: [
        {
          create: {
            name: `${campaignName} Ad Group`,
            campaign: campaignResourceName,
            status: "PAUSED",
            type: "DISPLAY_STANDARD",
          },
        },
      ],
    }),
  });
  if (!agResp.ok) throw new Error(`Ad group creation failed: ${await parseAdsApiError(agResp)}`);
  const agData = (await agResp.json()) as { results: [{ resourceName: string }] };
  const agResourceName = agData.results[0].resourceName;

  const adResp = await fetch(`${base}/adGroupAds:mutate`, {
    method: "POST",
    headers,
    body: JSON.stringify({
      operations: [
        {
          create: {
            adGroup: agResourceName,
            status: "PAUSED",
            ad: {
              responsiveDisplayAd: {
                marketingImages: byType("MARKETING_IMAGE"),
                squareMarketingImages: byType("SQUARE_MARKETING_IMAGE"),
                logoImages: byType("LOGO"),
                headlines: creative.headlines.map((text) => ({ text })),
                longHeadline: { text: creative.longHeadlines[0] },
                descriptions: creative.descriptions.map((text) => ({ text })),
                businessName: creative.businessName,
              },
              finalUrls: [creative.finalUrl],
            },
          },
        },
      ],
    }),
  });
  if (!adResp.ok) throw new Error(`Responsive display ad creation failed: ${await parseAdsApiError(adResp)}`);

  return { googleCampaignId, unresolvedGeoTargets };
}

/**
 * Creates: CampaignBudget → Campaign(DEMAND_GEN) → Targeting (location only) →
 * image Assets → AdGroup → Demand Gen Multi-Asset Ad — all PAUSED.
 *
 * Demand Gen is the image-and-text sibling of the (now retired) Discovery
 * campaign type: it runs the same creative shape as Display — headlines,
 * descriptions and a business name inline on the ad, images uploaded as
 * separate Asset resources — but with three differences that matter here:
 *   1. Bidding must be automated. Manual CPC is rejected, so this uses
 *      Maximize Conversions (no target value, works without conversion-goal
 *      setup already in place), same as Performance Max.
 *   2. The ad is a `demandGenMultiAssetAd`, which has no long-headline field,
 *      so long headlines from the creative record are ignored for this type.
 *   3. Placement, device and timing are automated — only location targeting
 *      is applied at the campaign level (device bid modifiers and ad
 *      scheduling are passed through as no-ops, matching Performance Max).
 */
export async function stageDemandGenCampaign(
  campaignName: string,
  totalDailyBudgetMicros: number,
  creative: CampaignCreativeSpec,
  assets: CampaignAssetSpec[],
  targeting: CampaignTargetingSpec,
): Promise<StagedCreativeCampaignResult> {
  const creds = await getGoogleAdsCredentials();
  const accessToken = await refreshAccessToken(creds);
  const headers = adsApiHeaders(accessToken, creds.developerToken, creds.loginCustomerId);
  const base = `${ADS_API_BASE}/customers/${creds.customerId}`;

  const budgetResourceName = await createCampaignBudget(headers, base, `${campaignName} Budget`, totalDailyBudgetMicros);

  const campaignResp = await fetch(`${base}/campaigns:mutate`, {
    method: "POST",
    headers,
    body: JSON.stringify({
      operations: [
        {
          create: {
            name: campaignName,
            status: "PAUSED",
            campaignBudget: budgetResourceName,
            advertisingChannelType: "DEMAND_GEN",
            // Demand Gen requires an automated bidding strategy — Manual CPC
            // is rejected. Maximize Conversions needs no target value.
            maximizeConversions: {},
            containsEuPoliticalAdvertising: "DOES_NOT_CONTAIN_EU_POLITICAL_ADVERTISING",
          },
        },
      ],
    }),
  });
  if (!campaignResp.ok) throw new Error(`Campaign creation failed: ${await parseAdsApiError(campaignResp)}`);
  const campaignData = (await campaignResp.json()) as { results: [{ resourceName: string }] };
  const campaignResourceName = campaignData.results[0].resourceName;
  const googleCampaignId = campaignResourceName.split("/").pop()!;

  // Demand Gen automates device/placement/timing — only location targeting applies.
  const unresolvedGeoTargets = await applyCampaignTargeting(headers, base, campaignResourceName, targeting, false);

  // Upload every image asset first, grouped by field type.
  const uploaded = await Promise.all(
    assets.map(async (a) => ({ type: a.assetType, resourceName: await uploadImageAsset(headers, base, a) })),
  );
  const byType = (t: CampaignAssetSpec["assetType"]) =>
    uploaded.filter((u) => u.type === t).map((u) => ({ asset: u.resourceName }));

  // Demand Gen ad groups take no explicit `type` — Google sets it from the
  // campaign's advertising channel type.
  const agResp = await fetch(`${base}/adGroups:mutate`, {
    method: "POST",
    headers,
    body: JSON.stringify({
      operations: [
        {
          create: {
            name: `${campaignName} Ad Group`,
            campaign: campaignResourceName,
            status: "PAUSED",
          },
        },
      ],
    }),
  });
  if (!agResp.ok) throw new Error(`Ad group creation failed: ${await parseAdsApiError(agResp)}`);
  const agData = (await agResp.json()) as { results: [{ resourceName: string }] };
  const agResourceName = agData.results[0].resourceName;

  const adResp = await fetch(`${base}/adGroupAds:mutate`, {
    method: "POST",
    headers,
    body: JSON.stringify({
      operations: [
        {
          create: {
            adGroup: agResourceName,
            status: "PAUSED",
            ad: {
              demandGenMultiAssetAd: {
                marketingImages: byType("MARKETING_IMAGE"),
                squareMarketingImages: byType("SQUARE_MARKETING_IMAGE"),
                logoImages: byType("LOGO"),
                headlines: creative.headlines.map((text) => ({ text })),
                descriptions: creative.descriptions.map((text) => ({ text })),
                businessName: creative.businessName,
              },
              finalUrls: [creative.finalUrl],
            },
          },
        },
      ],
    }),
  });
  if (!adResp.ok) throw new Error(`Demand Gen ad creation failed: ${await parseAdsApiError(adResp)}`);

  return { googleCampaignId, unresolvedGeoTargets };
}

/**
 * Creates: CampaignBudget → Campaign(PERFORMANCE_MAX) → Targeting → all
 * Assets → AssetGroup + AssetGroupAsset links — all PAUSED.
 *
 * Unlike every other ad type, Performance Max's asset-group creation and its
 * asset links must be submitted as ONE atomic mixed mutate request (Google's
 * own docs: "AssetGroupOperation requests must be atomic. Partial failure is
 * not supported.") — so this uses the cross-resource googleAds:mutate
 * endpoint instead of the per-resource :mutate endpoints everything else in
 * this file uses, and references the not-yet-committed asset group by a
 * temporary negative resource name within that same request.
 */
export async function stagePerformanceMaxCampaign(
  campaignName: string,
  totalDailyBudgetMicros: number,
  creative: CampaignCreativeSpec,
  assets: CampaignAssetSpec[],
  targeting: CampaignTargetingSpec,
): Promise<StagedCreativeCampaignResult> {
  const creds = await getGoogleAdsCredentials();
  const accessToken = await refreshAccessToken(creds);
  const headers = adsApiHeaders(accessToken, creds.developerToken, creds.loginCustomerId);
  const base = `${ADS_API_BASE}/customers/${creds.customerId}`;

  const budgetResourceName = await createCampaignBudget(headers, base, `${campaignName} Budget`, totalDailyBudgetMicros);

  // Upload every image asset and create every text asset first — these
  // don't reference the campaign, so they can be created independently.
  const uploadedImages = await Promise.all(
    assets.map(async (a) => ({ type: a.assetType, resourceName: await uploadImageAsset(headers, base, a) })),
  );

  type TextAssetType = "HEADLINE" | "LONG_HEADLINE" | "DESCRIPTION" | "BUSINESS_NAME";
  const textAssets: Array<{ fieldType: TextAssetType; text: string }> = [
    ...creative.headlines.map((text) => ({ fieldType: "HEADLINE" as const, text })),
    ...creative.longHeadlines.map((text) => ({ fieldType: "LONG_HEADLINE" as const, text })),
    ...creative.descriptions.map((text) => ({ fieldType: "DESCRIPTION" as const, text })),
    { fieldType: "BUSINESS_NAME" as const, text: creative.businessName },
  ];
  const textAssetResp = await fetch(`${base}/assets:mutate`, {
    method: "POST",
    headers,
    body: JSON.stringify({
      operations: textAssets.map((t) => ({ create: { textAsset: { text: t.text } } })),
    }),
  });
  if (!textAssetResp.ok)
    throw new Error(`Text asset creation failed: ${await parseAdsApiError(textAssetResp)}`);
  const textAssetData = (await textAssetResp.json()) as { results: Array<{ resourceName: string }> };
  const uploadedText = textAssets.map((t, i) => ({
    fieldType: t.fieldType,
    resourceName: textAssetData.results[i].resourceName,
  }));

  // Everything from here on references the campaign, and — on accounts with
  // Google's "Brand Guidelines" feature enabled — campaign creation itself
  // is rejected unless business name + logo are ALREADY linked as
  // CampaignAssets in the SAME request (confirmed by testing: linking them
  // in a follow-up call after the campaign exists is too late; Google
  // validates this at creation time, not after). So campaign creation,
  // campaign-level targeting, the business-name/logo CampaignAsset links,
  // and the AssetGroup + AssetGroupAsset links all have to be one atomic
  // mixed mutate, with the not-yet-real campaign referenced by a temporary
  // negative resource name throughout.
  const tempCampaignResourceName = `customers/${creds.customerId}/campaigns/-1`;
  const tempAssetGroupResourceName = `customers/${creds.customerId}/assetGroups/-2`;

  const businessNameAsset = uploadedText.find((t) => t.fieldType === "BUSINESS_NAME");
  const logoAsset = uploadedImages.find((i) => i.type === "LOGO");

  const resolvedGeo = await resolveGeoTargetIds(targeting.geoTargets);
  const unresolvedGeoTargets = targeting.geoTargets.filter((name) => !resolvedGeo.some((r) => r.name === name));

  const mutateOperations: unknown[] = [
    {
      campaignOperation: {
        create: {
          resourceName: tempCampaignResourceName,
          name: campaignName,
          status: "PAUSED",
          campaignBudget: budgetResourceName,
          advertisingChannelType: "PERFORMANCE_MAX",
          // Performance Max requires fully-automated bidding — Manual CPC is
          // not allowed. Maximize Conversions needs no target value and
          // works without conversion-goal configuration already in place.
          maximizeConversions: {},
          containsEuPoliticalAdvertising: "DOES_NOT_CONTAIN_EU_POLITICAL_ADVERTISING",
        },
      },
    },
    // Performance Max only supports location/language targeting at the
    // campaign level — device bid modifiers and ad scheduling aren't
    // available since placement/timing/device decisions are fully automated.
    ...resolvedGeo.map((geo) => ({
      campaignCriterionOperation: {
        create: { campaign: tempCampaignResourceName, location: { geoTargetConstant: geo.resourceName } },
      },
    })),
    ...(businessNameAsset
      ? [{
          campaignAssetOperation: {
            create: { campaign: tempCampaignResourceName, asset: businessNameAsset.resourceName, fieldType: "BUSINESS_NAME" },
          },
        }]
      : []),
    ...(logoAsset
      ? [{
          campaignAssetOperation: {
            create: { campaign: tempCampaignResourceName, asset: logoAsset.resourceName, fieldType: "LOGO" },
          },
        }]
      : []),
    {
      assetGroupOperation: {
        create: {
          resourceName: tempAssetGroupResourceName,
          campaign: tempCampaignResourceName,
          name: `${campaignName} Asset Group`,
          finalUrls: [creative.finalUrl],
          status: "PAUSED",
        },
      },
    },
    // Business name and logo are linked at the CAMPAIGN level above (via
    // campaignAssetOperation) — on accounts with Brand Guidelines enabled,
    // Google rejects the request if they're ALSO linked at the asset-group
    // level (BRAND_ASSETS_NOT_LINKED_AT_CAMPAIGN_LEVEL / a double-link
    // error), so LOGO is excluded here and BUSINESS_NAME isn't a valid
    // AssetGroupAsset field type at all.
    ...uploadedImages
      .filter((img) => img.type !== "LOGO")
      .map((img) => ({
        assetGroupAssetOperation: {
          create: { assetGroup: tempAssetGroupResourceName, asset: img.resourceName, fieldType: img.type },
        },
      })),
    ...uploadedText
      .filter((t) => t.fieldType !== "BUSINESS_NAME")
      .map((t) => ({
        assetGroupAssetOperation: {
          create: { assetGroup: tempAssetGroupResourceName, asset: t.resourceName, fieldType: t.fieldType },
        },
      })),
  ];

  const mixedResp = await fetch(`${base}/googleAds:mutate`, {
    method: "POST",
    headers,
    body: JSON.stringify({ mutateOperations }),
  });
  if (!mixedResp.ok) throw new Error(`Campaign creation failed: ${await parseAdsApiError(mixedResp)}`);
  const mixedData = (await mixedResp.json()) as {
    mutateOperationResponses: Array<{ campaignResult?: { resourceName: string } }>;
  };
  const realCampaignResourceName = mixedData.mutateOperationResponses[0].campaignResult!.resourceName;
  const googleCampaignId = realCampaignResourceName.split("/").pop()!;

  return { googleCampaignId, unresolvedGeoTargets };
}

/**
 * Takes a staged campaign fully live.
 *
 * Staging creates the campaign AND every child (ad groups, the ad itself,
 * and — for Performance Max — the asset group) as PAUSED, so flipping only
 * the campaign to ENABLED leaves nothing actually serving. This enables the
 * children first, then the campaign, so "Go Live" really goes live for
 * every ad type.
 */
export async function enableCampaign(googleCampaignId: string): Promise<void> {
  const creds = await getGoogleAdsCredentials();
  const accessToken = await refreshAccessToken(creds);
  const headers = adsApiHeaders(
    accessToken,
    creds.developerToken,
    creds.loginCustomerId,
  );
  const base = `${ADS_API_BASE}/customers/${creds.customerId}`;
  const campaignResourceName = `customers/${creds.customerId}/campaigns/${googleCampaignId}`;

  async function gaql(query: string): Promise<Array<Record<string, any>>> {
    const resp = await fetch(`${base}/googleAds:search`, {
      method: "POST",
      headers,
      body: JSON.stringify({ query }),
    });
    if (!resp.ok) throw new Error(`Enable campaign lookup failed: ${await parseAdsApiError(resp)}`);
    const data = (await resp.json()) as { results?: Array<Record<string, any>> };
    return data.results ?? [];
  }

  async function enableAll(
    endpoint: string,
    resourceNames: string[],
    label: string,
  ): Promise<void> {
    if (resourceNames.length === 0) return;
    const resp = await fetch(`${base}/${endpoint}:mutate`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        operations: resourceNames.map((resourceName) => ({
          update: { resourceName, status: "ENABLED" },
          updateMask: "status",
        })),
      }),
    });
    if (!resp.ok) throw new Error(`Enable ${label} failed: ${await parseAdsApiError(resp)}`);
  }

  // Children first — order doesn't affect the end state, but this way the
  // campaign is never ENABLED with its ads still paused.
  const [adGroups, adGroupAds, assetGroups] = await Promise.all([
    gaql(
      `SELECT ad_group.resource_name FROM ad_group WHERE campaign.id = ${googleCampaignId} AND ad_group.status != 'REMOVED'`,
    ),
    gaql(
      `SELECT ad_group_ad.resource_name FROM ad_group_ad WHERE campaign.id = ${googleCampaignId} AND ad_group_ad.status != 'REMOVED'`,
    ),
    gaql(
      `SELECT asset_group.resource_name FROM asset_group WHERE campaign.id = ${googleCampaignId} AND asset_group.status != 'REMOVED'`,
    ),
  ]);

  await enableAll("adGroups", adGroups.map((r) => r.adGroup.resourceName), "ad groups");
  await enableAll("adGroupAds", adGroupAds.map((r) => r.adGroupAd.resourceName), "ads");
  await enableAll("assetGroups", assetGroups.map((r) => r.assetGroup.resourceName), "asset group");

  const resp = await fetch(`${base}/campaigns:mutate`, {
    method: "POST",
    headers,
    body: JSON.stringify({
      operations: [
        {
          update: {
            resourceName: campaignResourceName,
            status: "ENABLED",
          },
          updateMask: "status",
        },
      ],
    }),
  });
  if (!resp.ok) throw new Error(`Enable campaign failed: ${await parseAdsApiError(resp)}`);
}

export interface DisapprovalSummary {
  resource_type: string;
  resource_id: string;
  resource_name: string;
  disapproval_reasons: string[];
  entity_name?: string;
}

export async function getDisapprovals(): Promise<DisapprovalSummary[]> {
  const creds = await getGoogleAdsCredentials();
  const accessToken = await refreshAccessToken(creds);
  const headers = adsApiHeaders(accessToken, creds.developerToken, creds.loginCustomerId);
  const base = `${ADS_API_BASE}/customers/${creds.customerId}`;

  // Query ads with disapprovals
  const adResp = await fetch(`${base}/googleAds:search`, {
    method: "POST",
    headers,
    body: JSON.stringify({
      query: `SELECT ad_group_ad.resource_name, ad_group_ad.ad.id,
              ad_group.name, ad_group_ad.policy_summary.approval_status,
              ad_group_ad.policy_summary.review_status,
              ad_group_ad.policy_summary.disapproval_reasons
       FROM ad_group_ad
       WHERE ad_group_ad.policy_summary.disapproval_reasons IS NOT NULL`,
    }),
  });

  const disapprovals: DisapprovalSummary[] = [];

  if (adResp.ok) {
    const adData = (await adResp.json()) as any;
    if (adData.results) {
      adData.results.forEach((result: any) => {
        const resourceName = result.adGroupAd?.resourceName || "";
        const disapprovalReasons = result.adGroupAd?.policySummary?.disapprovalReasons || [];
        if (disapprovalReasons.length > 0) {
          disapprovals.push({
            resource_type: "ad",
            resource_id: result.adGroupAd?.ad?.id || "unknown",
            resource_name: resourceName,
            disapproval_reasons: disapprovalReasons,
            entity_name: result.adGroup?.name,
          });
        }
      });
    }
  }

  // Query assets with disapprovals
  const assetResp = await fetch(`${base}/googleAds:search`, {
    method: "POST",
    headers,
    body: JSON.stringify({
      query: `SELECT asset.resource_name, asset.id, asset.type,
              asset.policy_summary.approval_status,
              asset.policy_summary.review_status,
              asset.policy_summary.disapproval_reasons
       FROM asset
       WHERE asset.policy_summary.disapproval_reasons IS NOT NULL`,
    }),
  });

  if (assetResp.ok) {
    const assetData = (await assetResp.json()) as any;
    if (assetData.results) {
      assetData.results.forEach((result: any) => {
        const disapprovalReasons = result.asset?.policySummary?.disapprovalReasons || [];
        if (disapprovalReasons.length > 0) {
          disapprovals.push({
            resource_type: `asset_${result.asset?.type || "unknown"}`,
            resource_id: result.asset?.id || "unknown",
            resource_name: result.asset?.resourceName || "",
            disapproval_reasons: disapprovalReasons,
          });
        }
      });
    }
  }

  return disapprovals;
}
