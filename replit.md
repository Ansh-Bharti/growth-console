# Growth Console

A single-operator command center for going from Supabase market intelligence data to live Google Ads campaigns. Built for Ansh managing ads for Your Company Name.

## Run & Operate

- `pnpm --filter @workspace/api-server run dev` — run the API server (port 8080, proxied at `/api`)
- `pnpm --filter @workspace/growth-console run dev` — run the frontend (port auto-assigned, proxied at `/`)
- `pnpm run typecheck` — full typecheck across all packages
- `pnpm --filter @workspace/api-spec run codegen` — regenerate API hooks and Zod schemas from OpenAPI spec
- `pnpm --filter @workspace/db run push` — push DB schema changes (dev only)

## Stack

- pnpm workspaces, Node.js 24, TypeScript 5.9
- Frontend: React 18 + Vite, Tailwind v4, Wouter routing, TanStack Query, Recharts
- API: Express 5
- DB: PostgreSQL + Drizzle ORM (Replit built-in)
- Auth: Replit OIDC (`openid-client` v6, sessions in PostgreSQL)
- Validation: Zod (`zod/v4`), `drizzle-zod`
- API codegen: Orval (from OpenAPI spec)
- Integrations: Supabase JS client, Google Generative AI (Gemini), Google Ads REST API v24
- Encryption: AES-256-GCM via Node `crypto`, key derived from `SESSION_SECRET`

## Campaign types

Four `AdType` values (`lib/api-spec/openapi.yaml`), each with its own staging function in `artifacts/api-server/src/lib/google-ads-client.ts`:

- **SEARCH** — RSAs built from the Gemini copy, one ad group per keyword, Manual CPC.
- **DISPLAY** — one Responsive Display Ad from the creative record + image assets, Manual CPC.
- **PERFORMANCE_MAX** — asset group via atomic `googleAds:mutate`, Maximize Conversions, logo required.
- **DEMAND_GEN** — `demandGenMultiAssetAd` (image + text, no long headline), Maximize Conversions, location-only targeting.

The **Growth Console brand logo** (`artifacts/api-server/src/brand/brand-logo.ts`, square 1200×1200) is **always** the `LOGO` asset on every Display / Performance Max / Demand Gen campaign — staging drops any other `LOGO` and attaches the brand logo, so it's fixed and identical across campaigns. There is no logo upload in `CampaignSetup`. Regenerate `brand-logo.ts` from `growth-console-logo-1200.jpg` (same folder) with the 8%-margin square-pad recipe if the mark changes.

Every ad-copy prompt in `gemini-client.ts` (`generateRSACopy`, `generateCreativeCopy`) opens with the shared **`FIRM_DESCRIPTION`** constant so paid and organic content name the same Growth Console service lines (working capital, term/project/construction finance, MSME & business loans, SME funding + SME-IPO access, home loans, loans against property/machinery/securities) — kept in step with the finance social workflow's taxonomy.

A campaign can source its Display / Performance Max / Demand Gen image from the finance side instead of an upload. `CampaignSetup`'s Image Assets step has a **"Use an image from a finance post"** picker with three sources, and whichever image is chosen is client-side center-cropped to **1200×628** (marketing) and **1200×1200** (square) and fills both slots:

- **Generate a fresh image** — `POST /api/creative-images/generate` triggers the `finance_image_webhook_url` n8n webhook synchronously and returns `{ slide, scene, caption, gmb_caption }` (each image `{ data, mime_type }` base64). Point the credential at the **`Finance Post - webhook.json`** workflow — the finance social workflow with the Telegram entry, the Telegram review/approve/reject subgraph and the Make publish call removed and a `Webhook` trigger + `Respond to Webhook` put in their place; the Supabase nodes (recent-posts dedup, `finance_social_posts` insert, storage uploads), all five Gemini prompts, the HTML slide builder, the browserless render and the validation/retry loops are unchanged.
- **Fitting to the two Google Ads slots** (`fitToFile` in `CampaignSetup`): the **AI scene** (a photo) cover-crops into the 1.91:1 Marketing Image slot; the **rendered slide** (a 1:1 design) goes into the 1:1 Square slot as-is, and is *letterboxed* (contain, background = its own edge colour) rather than cropped if it ever has to fill the landscape slot — so its headline is never chopped off.
- **Reuse a finance post** — `GET /api/creative-images` lists recent `finance_social_posts` from the separate **Finance Content Supabase** (`finance_supabase_url` / `finance_supabase_key` — that table isn't in the market-intelligence project), each with `scene_url` (the AI image) and `slide_url` (the rendered Insight slide).
- **Paste a URL** — fallback. `POST /api/creative-images/fetch` `{ url }` downloads any Supabase-storage image server-side (SSRF-guarded to `https` `*.supabase.co` `/storage/v1/object/`, ≤12 MB) and returns it base64.

The **creative text** (headlines, long headlines, descriptions) for Display / Performance Max / Demand Gen is Gemini-generated the same way Search RSAs are: `POST /api/runs/:runId/creative-copy/generate` `{ ad_type }` → `generateCreativeCopy()` in `gemini-client.ts` builds copy from the run's keyword data + strategist report and hard-caps it to that ad type's Google Ads limits (headlines ≤30 chars / ≤40 for Demand Gen, 5 or 10 of them; long headlines ≤90, 1 for Display / 3 for PMax / none for Demand Gen; descriptions ≤90). The **"Generate with Gemini"** button in `CampaignSetup`'s Ad Creative step fills the form; the operator can still edit. Business name is the constant `BRAND_BUSINESS_NAME` ("Growth Console"), not generated. The result is not persisted server-side — it goes straight into the form like typed input.

## Triggering the market-intelligence workflow

`POST /api/intel/garment/run` (`routes/intel.ts`) takes `{ keywords: string[] }` (1-5), reads the `garment_intel_webhook_url` credential, and POSTs `{ keywords }` to that n8n production webhook — fire-and-forget; the finished run appears under `/runs` once the workflow writes to Supabase. The **"Run Market Intelligence"** card at the top of `RunsList` is the UI. Set the webhook URL under Settings → "Market Intelligence Workflow". The n8n side needs its `Keyword Input` form-trigger swapped for a POST **Webhook** node at path `garment-intel` (the downstream `Keywords` code node already reads `$json.body.keywords`) and the workflow **activated**.

`RunDetail` keyword cards show a **Peak Hour** stat — the hour-of-day (IST) with the highest mean `interest` in `mi_intraday_interest`, computed by `peakHourByKeyword()` in `intraday-schedule.ts` and returned as `peak_demand_hour` on each `RunDetail` keyword.

The Ad Schedule step offers two derivation modes (`CampaignSetup`, client-side over the endpoint's `hourly` curve): **"Busiest stretch (auto)"** uses the API's threshold windows; **"Serve only the busiest N hours/day"** picks the N highest-demand hours (scattered or not), merges adjacent ones into windows, and caps at Google's 6-entries-per-day limit by closing the smallest gaps first. The panel always shows the exact **Serving** and **Paused** windows (the paused list is the complement of serving within 0–24h) plus the resulting Google Ads schedule-entry count. Google ad schedule is allow-list only — no criterion for an hour = the campaign doesn't serve then.

`GET /api/intel/garment/status` reports the latest n8n execution's progress — status (running/success/error), node count done, last node executed — by calling the n8n public API (`/api/v1/executions?limit=1&includeData=true`) with the `n8n_api_key` credential, deriving the n8n base URL from `garment_intel_webhook_url`. The `RunsList` "Run Market Intelligence" card polls it (4s while running, 20s otherwise) and shows a live status line; it refetches the runs list when a run finishes.

## Intraday ad scheduling

`GET /api/runs/:runId/intraday-schedule` reads the run's `mi_intraday_interest` rows (per-keyword hourly Google-Trends demand), aggregates by hour-of-day, and returns an ad schedule that serves only during peak hours — `artifacts/api-server/src/lib/intraday-schedule.ts` does the derivation (per-keyword normalise → union → 3-point smooth → threshold at 45% of peak → merge ≤2h gaps → contiguous windows → fan out to all 7 days). `CampaignSetup`'s Ad Schedule step shows the 24-hour demand chart with a **"Restrict to peak-demand hours"** toggle (on by default when the run has intraday data); when on, the derived `blocks` are saved as the campaign's `ad_schedule` and applied at staging by `applyCampaignTargeting()`. Runs with no intraday rows return `has_data: false` and fall back to the manual day/hour picker (all-day if untouched). Only applies to SEARCH and DISPLAY — Performance Max and Demand Gen automate timing.

## Where things live

- `lib/api-spec/openapi.yaml` — single source of truth for all API contracts
- `lib/db/src/schema/` — Drizzle schema: `auth.ts`, `campaigns.ts`, `credentials.ts`, `ad-copy.ts`
- `artifacts/api-server/src/lib/` — encryption, Supabase client, Gemini client, Google Ads client
- `artifacts/api-server/src/routes/` — credentials, runs, copy, campaigns, auth
- `artifacts/growth-console/src/pages/` — Dashboard, Settings, RunsList, RunDetail, AdCopyEditor, CampaignSetup, CampaignDetail, CampaignStage, CampaignLive
- `lib/replit-auth-web/` — `useAuth()` hook for browser auth state

## Architecture decisions

- **Credentials encrypted at rest** using AES-256-GCM with a key derived from `SESSION_SECRET` (PBKDF2 + scrypt). Raw credential values are never returned to the browser — only masked values (`••••1a2b`).
- **All external API calls are server-side only** — Supabase, Gemini, and Google Ads calls happen in Express routes. API keys never reach the browser bundle.
- **Replit built-in DB** stores: session data, encrypted credentials, campaigns, budget allocations, publish actions, and generated ad copy. The app reads existing market intelligence tables from Supabase (user-configured).
- **Stage and Go Live are separate steps** — staging pushes everything to Google Ads as PAUSED (safe, no spending). Going live requires typing "ENABLE" explicitly. `enableCampaign()` flips the campaign AND every child staging left paused (ad groups, the ad itself, and the Performance Max asset group) to ENABLED — enabling only the campaign shell would leave nothing serving.
- **Local-dev auth bypass** — when `NODE_ENV !== 'production'` and `REPL_ID` is unset, `/api/login` skips Replit OIDC and mints a session for a fixed `local-dev-user` (`routes/auth.ts`). No Replit environment needed to run locally.
- **Budget allocation** defaults to proportional to `delhi_volume` from the volume cascade table, with a 5% floor per keyword.

## Product

Flow: Dashboard → select Run → view market intelligence → generate ad copy via Gemini → review/edit RSA copy → create campaign → set budget with proportional sliders → preview → stage to Google Ads (PAUSED) → explicit Go Live confirmation.

## User preferences

_Populate as you build._

## Gotchas

- Google Ads API v24 uses micros for currency (1 INR = 1,000,000 micros). All budget amounts in the DB are stored in ₹; conversion happens in `stageCampaign()`.
- The Google Ads **business-name asset caps at 25 characters** — `CampaignSetup` defaults it to `Growth Console`, not the legal entity name. The legal name lives in the Gemini RSA prompt only.
- The `runs` table is read from the user's Supabase instance — the exact column names assume the n8n pipeline schema described in the PRD. If columns differ, update the SELECT queries in `routes/runs.ts`.
- After any `lib/db/src/schema/` change, run `pnpm --filter @workspace/db run push` then `pnpm run typecheck:libs` to rebuild declarations before running the server.
- `SESSION_SECRET` env var is required for both auth sessions and credential encryption — it's already set as a Replit secret.
- After copying/cloning this repo without the `lib/*/dist` folders, delete any stale `lib/*/tsconfig.tsbuildinfo` and run `pnpm exec tsc --build --force` before `pnpm run typecheck`, otherwise `tsc --build` treats the libs as up-to-date and emits no `.d.ts`, producing spurious `TS6305` / implicit-`any` errors in `artifacts/api-server`.
- Orval 8.21 types each generated query hook's `options.query` as the full `UseQueryOptions<...>` (where `@tanstack/react-query` v5 makes `queryKey` mandatory), which broke `pnpm run typecheck` with ~12 `TS2741` errors at call sites passing `{ query: { enabled } }`. `lib/api-spec/scripts/patch-generated.mjs` rewrites that param to `Partial<UseQueryOptions<...>>` and runs automatically as part of `codegen` — if you regenerate with plain `orval` instead, run the patch script (or the full `codegen`) afterwards.
- Running locally without the Replit-injected env: the API server needs `PORT` (8080); the Vite dev server needs `PORT`, `BASE_PATH=/`, and `API_PROXY_TARGET=http://localhost:8080` (on Git Bash prefix with `MSYS_NO_PATHCONV=1` so `BASE_PATH=/` isn't rewritten to a Windows path).

## Pointers

- See the `pnpm-workspace` skill for workspace structure, TypeScript setup, and package details
- Google Ads REST API docs: https://developers.google.com/google-ads/api/rest/reference/rest/v24
