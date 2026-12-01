# Growth Console — Engineering KT / Onboarding

> Knowledge transfer for whoever picks this up next. Read this top to bottom once,
> then keep it open as a reference. `replit.md` is the short version and the
> feature-by-feature narrative; **this** file is the full map: every package,
> every component, every credential, and how to run it from a cold clone.
>
> Sibling project `../ads-app-console` ("Figure Fit") is the **same codebase**
> with a different brand. Fixes usually apply to both.

---

## 1. What this is

A **single-operator** command center that takes market-intelligence data
(produced by an external n8n workflow, stored in Supabase) and turns it into
**live Google Ads campaigns** for **Your Company Name**
(SME/working-capital lender).

The operator's job, and the app's flow:

```
Dashboard
  → pick a market-intelligence Run
  → review keyword trends / volumes / intraday demand
  → generate ad copy with Gemini, review & edit
  → create a Campaign (SEARCH / DISPLAY / PERFORMANCE_MAX / DEMAND_GEN)
  → set budget (proportional sliders) + targeting (geo / device / ad schedule)
  → attach / generate creative (images + text)
  → Preview
  → Stage to Google Ads  ── everything created PAUSED, zero spend
  → Go Live  ── type "ENABLE" to flip it on
```

Nothing spends money until the explicit **Go Live** step.

---

## 2. Prerequisites

### 2.1 Tooling

| Tool | Version | Notes |
|---|---|---|
| Node.js | **24.x** (`nodejs-24` on Replit; `v24.14.1` is what's installed here) | ESM-only build output; needs `--env-file-if-exists` support (Node 20+). |
| pnpm | **9+** (`11.22.0` installed). **npm/yarn are actively blocked for `install`** by the `preinstall` hook (and can't resolve the `catalog:` / `workspace:*` protocols). `npm run …` works once installed — see the pnpm↔npm table in §4. | Workspace manager. |
| PostgreSQL | **16** | Local dev needs a reachable Postgres. Replit provides one via the `postgresql-16` module. |
| Git Bash / PowerShell | — | Windows dev. PowerShell is primary here. See §9 for Windows gotchas. |

No global installs beyond Node + pnpm. Everything else is in the workspace.

### 2.2 Accounts / secrets you must have before the app is useful

The app boots and lets you log in **without any of these**, but every real
feature needs credentials entered on the **Settings** page (stored encrypted in
the DB — see §5):

| Capability | What you need | Where it comes from |
|---|---|---|
| Read market-intelligence runs | **Supabase** project URL + service key | The Supabase project the n8n market-intel workflow writes to. |
| Generate ad copy / images | **Google Gemini API key** | Google AI Studio. |
| Push campaigns | **Google Ads API**: client ID, client secret, refresh token, developer token, customer ID (+ login-customer ID if via an MCC) | Google Ads API Center + an OAuth2 client + OAuth playground / your own consent flow for the refresh token. |
| Trigger the market-intel workflow from the console | **n8n production webhook URL** (`garment-intel` path) | The n8n instance running the "Garment Market Intelligence" workflow. |
| Show workflow progress | **n8n public API key** (read-only) | n8n → Settings → API. |
| Reuse / generate finance creative images | **Finance Content Supabase** URL + key, **finance image webhook URL** | The separate Supabase project + n8n workflow behind the finance social pipeline. |

### 2.3 Process-level environment variables

These are **not** in the credentials table — they're real env vars, set by
Replit in prod and by you locally (see §4):

| Var | Required | Purpose |
|---|---|---|
| `DATABASE_URL` | ✅ | Postgres connection string. Used by the API server and by `drizzle-kit`. |
| `SESSION_SECRET` | ✅ | Two jobs: signs/*is* the session store key material, **and** derives the AES-256-GCM key that encrypts every credential (`scrypt(SESSION_SECRET, salt)`). **If this changes, every stored credential becomes undecryptable.** |
| `PORT` | ✅ | API server listen port **and** Vite dev-server port (the Vite config throws without it). |
| `BASE_PATH` | ✅ (frontend) | Vite `base`. Use `/` locally. |
| `API_PROXY_TARGET` | frontend, local only | Makes the Vite dev server proxy `/api/*` to the API server. Set to `http://localhost:<api port>`. |
| `NODE_ENV` | — | `development` (default-ish) or `production`. Drives auth bypass (§6) and pino-pretty. |
| `LOG_LEVEL` | — | pino level, default `info`. |
| `REPL_ID` | Replit-injected | Presence + `NODE_ENV=production` → real Replit OIDC login. Absent + non-prod → **local-dev auth bypass**. |
| `ISSUER_URL` | — | OIDC issuer, default `https://replit.com/oidc`. |

---

## 3. Repository layout (pnpm workspace)

```
growth-console/
├── package.json            # workspace root; scripts: build, typecheck, typecheck:libs
├── pnpm-workspace.yaml      # package globs + dependency catalog + supply-chain guard
├── .replit / replit.nix     # Replit runtime + deployment config
├── replit.md                # short project doc / feature narrative
├── ONBOARDING.md            # ← this file
├── dev-api.ps1 / dev-web.ps1 # local dev launchers (added for Windows; see §4)
├── scripts/                 # workspace `@workspace/scripts` — throwaway task runner (only `hello.ts` today)
│
├── lib/                     # shared packages, all `@workspace/*`
│   ├── api-spec/            # ← SOURCE OF TRUTH for the API
│   │   ├── openapi.yaml     #   every endpoint, request/response schema
│   │   ├── orval.config.ts  #   codegen config → api-client-react + api-zod
│   │   └── scripts/patch-generated.mjs  # post-codegen fixups (see §8)
│   ├── api-client-react/    # generated TanStack Query hooks + `custom-fetch.ts` (the fetch wrapper)
│   ├── api-zod/             # generated Zod schemas + TS types (used by the server for validation)
│   ├── db/                  # Drizzle schema, `db` client, `drizzle.config.ts`
│   └── replit-auth-web/     # `useAuth()` browser hook (login/logout redirects + /api/auth/user)
│
└── artifacts/              # the deployable apps
    ├── api-server/          # `@workspace/api-server` — Express 5 API
    │   ├── build.mjs        #   esbuild bundler (ESM, pino plugin, native-dep externals)
    │   └── src/
    │       ├── index.ts     #   reads PORT, starts the server
    │       ├── app.ts       #   Express app: logging, CORS, body limits, auth mw, mounts /api
    │       ├── middlewares/authMiddleware.ts
    │       ├── routes/      #   one file per resource (see §7.2)
    │       ├── lib/         #   encryption, auth, both Supabase clients, Gemini, Google Ads, intraday-schedule, logger
    │       └── brand/       #   brand-logo.ts (base64 1200×1200 GC logo) + source jpg
    │
    ├── growth-console/    # `@workspace/growth-console` — React + Vite frontend
    │   ├── vite.config.ts   #   requires PORT + BASE_PATH env; optional API_PROXY_TARGET
    │   └── src/
    │       ├── main.tsx / App.tsx   # bootstrap + Wouter routes + React Query
    │       ├── pages/       #   one file per screen (see §7.3)
    │       ├── components/  #   CampaignStepper, CopyCard, layout/AppLayout, ui/* (shadcn set)
    │       ├── hooks/       #   use-mobile, use-toast
    │       └── lib/utils.ts #   `cn()` classname helper
    │
    └── mockup-sandbox/      # throwaway design sandbox — not part of the product
```

### 3.1 Package dependency graph

```
api-server      → api-zod, db
growth-console → api-client-react, replit-auth-web
api-client-react → (generated from api-spec/openapi.yaml)
api-zod          → (generated from api-spec/openapi.yaml)
replit-auth-web  → api-client-react (for the AuthUser type)
db               → (standalone; drizzle + pg)
```

The **catalog** in `pnpm-workspace.yaml` pins shared dep versions (React `19.1.0`,
Vite `^7.3.2`, drizzle, TanStack Query, etc.). `replit.md` says "React 18" — that's
stale; the catalog is authoritative. `minimumReleaseAge: 1440` blocks any npm
package published <24h ago (supply-chain defense) — do not disable it.

---

## 4. Quick start (cold clone → running locally)

### pnpm ↔ npm command reference

This is a **pnpm workspace** and the tooling assumes pnpm. npm equivalents are
given throughout for familiarity, but note the hard limits first:

> **`npm install` does not work here.** The root `package.json` `preinstall`
> hook hard-fails for any non-pnpm client (`"Use pnpm instead"` + `exit 1`), and
> the manifests use pnpm-only features npm can't resolve — the `catalog:`
> dependency protocol (`pnpm-workspace.yaml`) and `workspace:*` links. The
> `minimumReleaseAge` supply-chain guard is also pnpm-only. **Install with
> pnpm.** Once `node_modules` exists, `npm run …` / `npx …` work fine for
> running scripts.

| Task | pnpm | npm equivalent |
|---|---|---|
| Install deps | `pnpm install` | *(not supported — use pnpm)* |
| Run a script in one package | `pnpm --filter <pkg> run <script>` | `npm run <script> -w <pkg>` (or `npm --workspace <pkg> run <script>`) |
| Run a root script | `pnpm run <script>` | `npm run <script>` |
| Run a binary from node_modules | `pnpm exec <bin>` | `npx --no-install <bin>` |
| Root-level script (explicit) | `pnpm -w run <script>` | `npm run <script>` (run from repo root) |
| API server dev | `pnpm --filter @workspace/api-server run dev` | `npm run dev -w @workspace/api-server` |
| Frontend dev | `pnpm --filter @workspace/growth-console run dev` | `npm run dev -w @workspace/growth-console` |
| DB schema push | `pnpm --filter @workspace/db run push` | `npm run push -w @workspace/db` |
| API type codegen | `pnpm --filter @workspace/api-spec run codegen` | `npm run codegen -w @workspace/api-spec` |
| Full typecheck | `pnpm run typecheck` | `npm run typecheck` |
| Libs typecheck only | `pnpm run typecheck:libs` | `npm run typecheck:libs` |
| Force-rebuild lib decls | `pnpm exec tsc --build --force` | `npx --no-install tsc --build --force` |

### Step 0 — install

```powershell
cd C:\ads-app-conole\growth-console
pnpm install
# npm: not supported — the preinstall hook rejects non-pnpm clients and npm
#      cannot resolve the `catalog:` / `workspace:*` protocols. Use pnpm.
```

If PowerShell blocks pnpm with *"running scripts is disabled"*:
```powershell
Set-ExecutionPolicy -Scope CurrentUser -ExecutionPolicy RemoteSigned   # one-time
```

### Step 1 — build the shared libs' type declarations

`tsc --build` is incremental and, on a fresh clone that has stale
`*.tsbuildinfo` but no `dist/`, will wrongly decide there's nothing to do and
emit no `.d.ts` — you then get spurious `TS6305` / implicit-`any` errors in
`api-server`. So the first time:

```powershell
Get-ChildItem lib -Recurse -Filter *.tsbuildinfo | Remove-Item
pnpm exec tsc --build --force
# npm: npx --no-install tsc --build --force
```

### Step 2 — environment

The API server's `start` script auto-loads `growth-console/.env`
(`--env-file-if-exists=../../.env`). It already contains `NODE_ENV`,
`DATABASE_URL`, `SESSION_SECRET`, `LOG_LEVEL`, and `PORT=8081` (added during
setup). Confirm `DATABASE_URL` points at a Postgres you can reach and
`SESSION_SECRET` is set.

> **Ports.** This console uses **API 8081 / web 5174** so it can run alongside
> `ads-app-console` (API 8080 / web 5173) without collision. If you only ever run
> one, 8080/5173 is fine too — just keep `.env`'s `PORT` and `dev-web.ps1`'s
> `API_PROXY_TARGET` in agreement.

### Step 3 — create the database tables

```powershell
pnpm --filter @workspace/db run push       # drizzle-kit push — dev only, no migration files
# npm: npm run push -w @workspace/db
```

### Step 4 — run it (two terminals)

```powershell
# terminal 1 — API + logs stream here
cd C:\ads-app-conole\growth-console
.\dev-api.ps1                # = pnpm --filter @workspace/api-server run dev   (build + start, PORT from .env)

# terminal 2 — frontend
cd C:\ads-app-conole\growth-console
.\dev-web.ps1                # sets PORT=5174, BASE_PATH=/, API_PROXY_TARGET=http://localhost:8081, then vite
```

`dev-api.ps1` prints `Server listening {"port":8081}`. Open **http://localhost:5174**.

### Step 5 — log in

Locally (`NODE_ENV != production` and no `REPL_ID`) the **"Log in to Console"**
button skips Replit OIDC entirely and mints a session for a fixed
`local-dev-user`. No Replit account needed.

### Step 6 — enter credentials

Go to **Settings** and fill in whatever you need for the work at hand (§2.2).
Each row has a **Test** button for Supabase / Gemini / Google Ads.

### Manual equivalents (if you don't want the .ps1 helpers)

```powershell
# API   (npm: npm run dev  — same, run from artifacts\api-server)
cd artifacts\api-server ; $env:PORT="8081" ; pnpm run dev

# Frontend   (npm: npm run dev  — same, run from artifacts\growth-console)
cd artifacts\growth-console
$env:PORT="5174"; $env:BASE_PATH="/"; $env:API_PROXY_TARGET="http://localhost:8081"
pnpm run dev
```

Or from the repo root without `cd`:
`npm run dev -w @workspace/api-server` / `npm run dev -w @workspace/growth-console`
(the frontend still needs `PORT` / `BASE_PATH` / `API_PROXY_TARGET` exported first).

On **Git Bash** prefix the frontend command with `MSYS_NO_PATHCONV=1` so
`BASE_PATH=/` isn't rewritten into a Windows path.

---

## 5. Configuration & credentials

### 5.1 How credential storage works

- One row per credential **type** in the `credentials` table (`type` is the PK).
- **Secrets** are encrypted at rest with AES-256-GCM (`lib/encryption.ts`),
  key = `scryptSync(SESSION_SECRET, "growth-console-creds-salt-v1", 32)`. Stored
  format: `ivHex:authTagHex:ciphertextHex`.
- **Config values** (not secret) are stored as plain text — currently only
  `gemini_content_model` and `gemini_image_model` (`configCredentialTypes`).
- The browser **never** receives raw secret values — `GET /api/credentials`
  returns `••••` + last 4 chars (`maskValue`). Config values are returned in full.
- `safeDecrypt()` is used on read paths that must not throw — returns
  `{ ok: false }` instead of blowing up if the ciphertext is stale/corrupt
  (e.g. `SESSION_SECRET` changed).

### 5.2 Every credential slot (`lib/db/src/schema/credentials.ts`)

| `type` | Secret? | Used by | Notes |
|---|---|---|---|
| `supabase_url` | secret | `lib/supabase-client.ts` | Market-intelligence Supabase project. |
| `supabase_service_key` | secret | same | Service role key. |
| `gemini_api_key` | secret | `lib/gemini-client.ts` | Google AI Studio key. |
| `gemini_content_model` | **config** | `gemini-client` | Default `gemini-2.0-flash`. |
| `gemini_image_model` | **config** | `gemini-client` | Default `imagen-3.0-generate-001`. |
| `google_ads_client_id` | secret | `lib/google-ads-client.ts` | OAuth2 client. |
| `google_ads_client_secret` | secret | same | |
| `google_ads_refresh_token` | secret | same | Long-lived; mints access tokens. |
| `google_ads_developer_token` | secret | same | From Google Ads API Center. |
| `google_ads_customer_id` | secret | same | Target account, digits only. |
| `google_ads_login_customer_id` | secret | same | **Optional** — only when going through a Manager (MCC) account. |
| `garment_intel_webhook_url` | secret | `routes/intel.ts` | n8n **production** webhook, path `garment-intel`. |
| `n8n_api_key` | secret | `routes/intel.ts` | n8n public API key, read-only. Base URL is derived from the webhook URL's origin. |
| `finance_supabase_url` | secret | `lib/finance-supabase-client.ts` | **Different** Supabase project — holds `finance_social_posts`. |
| `finance_supabase_key` | secret | same | |
| `finance_image_webhook_url` | secret | `routes/creative-images.ts` | n8n webhook that renders a finance image **synchronously** and returns it. |

---

## 6. Architecture & cross-cutting concerns

### 6.1 Request lifecycle

```
Browser (Vite :5174)
  │  fetch('/api/...')  — cookies included
  ▼
Vite dev proxy  (API_PROXY_TARGET)         ← local only; on Replit one origin serves both
  ▼
Express (:8081)
  ├─ pino-http            → structured request logs
  ├─ cors                 → credentials:true, origin reflected
  ├─ cookie-parser
  ├─ express.json({limit:'10mb'})   ← big because image assets travel as base64
  ├─ authMiddleware       → reads `sid` cookie, loads session, refreshes OIDC token if expired,
  │                         sets req.user + req.isAuthenticated()
  └─ router mounted at /api  (routes/index.ts)
       every protected handler starts with: if (!req.isAuthenticated()) return 401
```

### 6.2 Auth (`lib/auth.ts`, `middlewares/authMiddleware.ts`, `routes/auth.ts`)

- Session store = the Postgres `sessions` table (`sid`, `sess` jsonb, `expire`).
  Cookie name `sid`, TTL 7 days.
- **Production / Replit:** real OIDC against `https://replit.com/oidc` using
  `REPL_ID` as the client ID. `/api/login` → Replit → `/api/callback` → session.
- **Local dev:** `isLocalDevAuth = NODE_ENV !== 'production' && !REPL_ID`.
  `/api/login` mints a `local-dev-user` session directly, no OIDC round-trip.
- **Mobile:** `/api/mobile-auth/token-exchange` swaps an OIDC auth code for a
  session token (for a would-be Expo client). `custom-fetch.ts` has the bearer-token
  plumbing (`setAuthTokenGetter`) for that; the web app never uses it (cookies).

### 6.3 The API contract & codegen pipeline

`lib/api-spec/openapi.yaml` is the **single source of truth**. Regenerate after
any change:

```powershell
pnpm --filter @workspace/api-spec run codegen
# npm: npm run codegen -w @workspace/api-spec
```

That runs, in order:
1. `orval` → writes `lib/api-client-react/src/generated/*` (TanStack Query hooks,
   `baseUrl: /api`, fetch mutator = `custom-fetch.ts`) and
   `lib/api-zod/src/generated/*` (Zod schemas + TS types, with coercion +
   `useDates`/`useBigInt`).
2. `node scripts/patch-generated.mjs` → rewrites each generated query hook's
   `options.query` param from `UseQueryOptions<…>` to `Partial<UseQueryOptions<…>>`
   (Orval 8.21 + TanStack v5 make `queryKey` mandatory otherwise, which breaks
   ~12 call sites that pass just `{ query: { enabled } }`).
3. `pnpm -w run typecheck:libs` → rebuilds the `.d.ts`.

**If you ever run bare `orval`, run the patch script (or the full `codegen`)
afterwards** or `pnpm run typecheck` will fail.

### 6.4 The API server build (`artifacts/api-server/build.mjs`)

- `esbuild`, `platform: node`, `format: esm`, output `dist/*.mjs`.
- A big `external` list of native/unbundleable modules (sharp, pg-native,
  `@google/*`, puppeteer, …) — add to it if you introduce such a dep.
- `esbuild-plugin-pino` bundles pino's worker transports (`pino-pretty`).
- A `banner` re-creates `require` / `__filename` / `__dirname` for CJS deps
  (express) inside the ESM bundle.
- `dev` = `build` then `start`; there is **no watch mode** — restart on change.

### 6.5 Money & units

Google Ads API v24 uses **micros**: 1 INR = 1,000,000 micros. DB stores plain ₹
(`numeric(12,2)`); conversion happens in the staging functions. Budgets are
daily.

### 6.6 Brand constants (do not "improve" casually)

- `artifacts/api-server/src/brand/brand-logo.ts` — base64 of the **1200×1200**
  Growth Console logo. Staging **always** drops any other `LOGO` asset and
  attaches this one, so the mark is identical on every Display / PMax / Demand
  Gen campaign. There is no logo upload in the UI. Regenerate from
  `growth-console-logo-1200.jpg` (same folder) with the 8%-margin square-pad
  recipe if the logo changes.
- `FIRM_DESCRIPTION` (in `gemini-client.ts`) — opens every copy prompt so paid
  and organic content name the same service lines (working capital, term/
  project/construction finance, MSME & business loans, SME funding + SME-IPO
  access, home loans, loans against property/machinery/securities).
- `BRAND_BUSINESS_NAME = "Growth Console"` — the Google Ads business-name
  asset caps at **25 chars**, so this is the short name, not the legal entity.
  The legal name appears only inside the Gemini RSA prompt.

---

## 7. Component reference

### 7.1 Shared libs (`lib/*`)

| Package | Contents | Notes |
|---|---|---|
| `@workspace/api-spec` | `openapi.yaml`, `orval.config.ts`, `scripts/patch-generated.mjs` | No runtime code. `pnpm --filter @workspace/api-spec run codegen`. |
| `@workspace/api-client-react` | `custom-fetch.ts` + `src/generated/{api.ts,api.schemas.ts}` | `customFetch<T>()` — base-URL prefixing, JSON/text/blob content negotiation, `ApiError` / `ResponseParseError` classes, optional bearer token. Used as Orval's mutator. |
| `@workspace/api-zod` | `src/generated/api.ts` + `src/generated/types/*` | Zod schemas the **server** imports for `safeParse` on params/body. ~90 generated type files — don't hand-edit. |
| `@workspace/db` | `src/index.ts` (`db`, `pool`), `src/schema/*`, `drizzle.config.ts` | Drizzle + `pg`. Throws if `DATABASE_URL` unset. Scripts: `push` and `push-force` (drizzle-kit, dev only — no migration files). |
| `@workspace/replit-auth-web` | `use-auth.ts` | `useAuth()` → `{ user, isLoading, isAuthenticated, login, logout }`. `login()`/`logout()` are full-page redirects to `/api/login?returnTo=…`. Reads `/api/auth/user` on mount. |

### 7.2 Backend (`artifacts/api-server/src`)

**Entry / plumbing**

| File | Role |
|---|---|
| `index.ts` | Reads/validates `PORT`, `app.listen`. |
| `app.ts` | Builds the Express app (see §6.1). |
| `middlewares/authMiddleware.ts` | Session load + OIDC refresh + `req.user` / `req.isAuthenticated()`. |
| `lib/logger.ts` | pino; `pino-pretty` when `NODE_ENV != production`. Request logs via `pino-http`; handlers use `req.log`. |
| `lib/auth.ts` | OIDC config, session CRUD against the `sessions` table, cookie helpers. |
| `lib/encryption.ts` | `encrypt` / `decrypt` / `safeDecrypt` / `maskValue` / `isEncryptedFormat`. |

**External clients (`lib/`)**

| File | Exports | Talks to |
|---|---|---|
| `supabase-client.ts` | `getSupabaseClient()`, `testSupabaseConnection()` | Market-intel Supabase (`supabase_url` / `supabase_service_key`). |
| `finance-supabase-client.ts` | `getFinanceSupabase()` | Finance-content Supabase (`finance_supabase_*`). Returns `null` if unconfigured. |
| `gemini-client.ts` | `generateRSACopy()`, `generateCreativeCopy()`, `testGeminiConnection()`, `FIRM_DESCRIPTION`, `BRAND_BUSINESS_NAME`, `DEFAULT_CONTENT_MODEL`, `DEFAULT_IMAGE_MODEL` | Google Generative AI. Copy is hard-capped to each ad type's Google Ads character/count limits; **not persisted** — flows straight into the form. |
| `google-ads-client.ts` | `testGoogleAdsConnection()`, `diagnoseGoogleAdsAccount()`, `getAccountBudget()`, `resolveGeoTargetIds()`, `stageCampaign()` (SEARCH), `stageDisplayCampaign()`, `stageDemandGenCampaign()`, `stagePerformanceMaxCampaign()`, `enableCampaign()`, `debugRemoveCampaign()`, `debugGaql()`, `debugGeoRaw()` | Google Ads **REST API v24**. Creds from DB; refreshes OAuth access token per call. |
| `intraday-schedule.ts` | `peakHourByKeyword()`, schedule derivation (normalise → union → smooth → threshold at 45% of peak → merge ≤2h gaps → windows → 7-day fan-out) | Pure functions over `mi_intraday_interest` rows. |

**Routes (`routes/`, all mounted under `/api`)**

| File | Endpoints | Notes |
|---|---|---|
| `health.ts` | `GET /healthz` | `{status:"ok"}`. No auth. |
| `auth.ts` | `GET /auth/user`, `GET /login`, `GET /callback`, `GET /logout`, `POST /mobile-auth/token-exchange`, `POST /mobile-auth/logout` | Local-dev bypass lives here. |
| `credentials.ts` | `GET /credentials`, `PUT /credentials/:credType`, `POST /credentials/:credType/test` | Masked reads; encrypt on write; test dispatches to the right client. |
| `runs.ts` | `GET /runs`, `GET /runs/:runId`, `GET /runs/:runId/trends-summary`, `GET /runs/:runId/intraday-schedule` | **Reads Supabase**, not the local DB. Tables: `runs`, `mi_keyword_trends`, `mi_volume_cascade`, `mi_intraday_interest`. |
| `copy.ts` | `GET /runs/:runId/copy`, `POST /runs/:runId/copy/generate`, `POST /runs/:runId/creative-copy/generate`, `PUT /copy/:copyId` | RSA copy is persisted (`ad_copy_local`); creative copy is not. |
| `campaigns.ts` | `GET/POST /campaigns`, `GET /campaigns/summary`, `GET /campaigns/account-budget`, `GET /campaigns/:id`, `GET/PUT /campaigns/:id/targeting`, `GET/PUT /campaigns/:id/allocations`, `GET /campaigns/:id/preview`, `POST /campaigns/:id/stage`, `POST /campaigns/:id/enable`, `GET /campaigns/:id/actions` | The core. `stage` = create in Google Ads PAUSED. `enable` requires body confirmation and flips campaign **and every paused child** (ad groups, ad, PMax asset group) to ENABLED. |
| `creative.ts` | `GET/PUT /campaigns/:id/creative`, `GET/POST/DELETE /campaigns/:id/assets[/:assetId]` | Display/PMax/Demand Gen text + image assets. 5 MB per-image cap enforced here. |
| `creative-images.ts` | `GET /creative-images`, `POST /creative-images/fetch`, `POST /creative-images/generate` | List/reuse finance posts; SSRF-guarded fetch (`https`, `*.supabase.co`, `/storage/v1/object/`, ≤12 MB); synchronous webhook generate. |
| `intel.ts` | `POST /intel/garment/run`, `GET /intel/garment/status` | Fire-and-forget webhook trigger (1–5 keywords); status polls the n8n public API (`/api/v1/executions?limit=1&includeData=true`). |
| `debug.ts` | `GET /debug/google-ads[...]`, `GET /debug/supabase` | Diagnostics: raw GAQL, geo resolution, remove-campaign, connection dumps. |

### 7.3 Frontend (`artifacts/growth-console/src`)

**Bootstrap**

- `main.tsx` → `createRoot` → `<App/>`.
- `App.tsx` → `QueryClientProvider` (retry 1, no refetch-on-focus) + `TooltipProvider`
  + Wouter `Router` based at `import.meta.env.BASE_URL`. `ProtectedRoutes` shows
  a spinner while `useAuth` loads, `<Login/>` if unauthenticated, else `<AppLayout>`
  wrapping the `Switch`.

**Routes → pages**

| Path | Page | LOC | What it does |
|---|---|---|---|
| `/` | `Dashboard.tsx` | 145 | Campaign counts (`/campaigns/summary`), recent runs, quick links. |
| `/settings` | `Settings.tsx` | 315 | All credential slots + Test buttons + the market-intel webhook config. |
| `/runs` | `RunsList.tsx` | 248 | List of Supabase runs + the **"Run Market Intelligence"** card (keyword form → `POST /intel/garment/run`, live status poll). |
| `/runs/:runId` | `RunDetail.tsx` | 199 | Per-keyword trend / volume / **Peak Hour** cards for one run. |
| `/runs/:runId/copy` | `AdCopyEditor.tsx` | 95 | Generate + edit RSA copy cards (`CopyCard`). |
| `/runs/:runId/campaign` | `CampaignSetup.tsx` | **1335** | The monster. Ad-type pick, name, geo targets, device bid modifiers, ad schedule (with intraday "restrict to peak hours" + "busiest N hours" derivations), creative text ("Generate with Gemini"), image assets (upload / **use a finance post** / paste URL, client-side crop to 1200×628 + 1200×1200), budget allocation sliders. |
| `/campaigns` | `CampaignsList.tsx` | 232 | All campaigns with status badges. |
| `/campaigns/:id` | `CampaignDetail.tsx` | 328 | One campaign: budget, ad groups, targeting, publish history. |
| `/campaigns/:id/ads` | `CampaignAds.tsx` | 254 | Ad/asset review for the campaign. |
| `/campaigns/:id/stage` | `CampaignStage.tsx` | 459 | Preview + **Stage to Google Ads** (creates everything PAUSED). |
| `/campaigns/:id/live` | `CampaignLive.tsx` | 168 | **Go Live** — type `ENABLE` to confirm; calls `/campaigns/:id/enable`. |
| `*` | `not-found.tsx` | 23 | 404. |
| (shown when logged out) | `Login.tsx` | 54 | Single "Log in to Console" button → `useAuth().login()`. |

**Components**

| File | Role |
|---|---|
| `components/layout/AppLayout.tsx` | Sidebar (Dashboard / Runs / Campaigns / Settings), user + logout, page shell. |
| `components/CampaignStepper.tsx` | 4-step progress rail: Setup → Generate & Review Ads → Preview → Publish. |
| `components/CopyCard.tsx` | One editable RSA copy card (headlines/descriptions add/remove, char-count warnings, save via `useUpdateAdCopy`, "generate with Gemini"). |
| `components/ui/*` | The shadcn/Radix component set (~55 files). Standard — don't relearn, just use. |
| `hooks/use-toast.ts`, `hooks/use-mobile.tsx` | Toast queue; viewport breakpoint. |
| `lib/utils.ts` | `cn()` = `clsx` + `tailwind-merge`. |

All server calls go through the **generated hooks** in
`@workspace/api-client-react` (e.g. `useListCampaigns`, `useStageCampaign`).
Don't hand-write `fetch`.

---

## 8. Data model

### 8.1 Local Postgres (Drizzle — `lib/db/src/schema/`)

| Table | Key columns | Purpose |
|---|---|---|
| `sessions` | `sid` PK, `sess` jsonb, `expire` | Replit-auth session store. **Mandatory, don't drop.** |
| `users` | `id` PK, `email` unique, name/avatar, timestamps | Replit-auth user records. **Mandatory.** |
| `credentials` | `type` PK, `encrypted_value`, `updated_at` | The 16 credential slots (§5.2). |
| `ad_copy_local` | `id`, `run_id`, `keyword`, `headlines` (JSON), `descriptions` (JSON), timestamps | Persisted RSA copy per keyword per run. |
| `campaigns` | `id`, `run_id`, `name`, `ad_type` (`SEARCH`\|`DISPLAY`\|`PERFORMANCE_MAX`\|`DEMAND_GEN`), `bidding_strategy`, `status` (`draft`\|`staged`\|`live`\|`paused`), `google_campaign_id` | The campaign record. |
| `campaign_budgets` | `campaign_id` **unique** FK, `total_budget` numeric, `currency` (`INR`) | One daily budget per campaign. `unique` is required for the upsert. |
| `budget_allocations` | `campaign_id` FK, `keyword`, `ad_group_name`, `allocated_amount`, `pct_of_total`, `match_type` (`BROAD`\|`PHRASE`\|`EXACT`), `google_ad_group_id` | Per-keyword split (SEARCH). |
| `campaign_targeting` | `campaign_id` **unique** FK, `geo_targets` (JSON string[]), `device_bid_modifier_{mobile,desktop,tablet}` numeric, `ad_schedule` (JSON `{dayOfWeek,startHour,endHour}[]`) | Geo names resolved to Google geo-target IDs at staging. Empty `ad_schedule` = serve always. |
| `campaign_creative` | `campaign_id` **unique** FK, `business_name`, `headlines`/`long_headlines`/`descriptions` (JSON), `final_url` (default `https://example.com`) | Display / PMax / Demand Gen text. |
| `campaign_assets` | `campaign_id` FK, `asset_type` (`MARKETING_IMAGE`\|`SQUARE_MARKETING_IMAGE`\|`LOGO`), `image_data` (raw base64), `mime_type`, `file_name` | Images stored inline in Postgres (≤5 MB each) — passed straight to Google Ads AssetService. |
| `publish_actions` | `campaign_id` FK, `action` (`staged`\|`enabled`\|`paused`), `performed_at`, `performed_by` | Audit trail. |

Schema changes: edit `lib/db/src/schema/*.ts` → `pnpm --filter @workspace/db run push`
→ `pnpm run typecheck:libs`. No migration files in dev.

### 8.2 External Supabase — market intelligence (read-only)

Project = `supabase_url` / `supabase_service_key`. Column names assume the n8n
pipeline's schema; if the pipeline changes, update the `SELECT`s in `routes/runs.ts`.

| Table | Columns read |
|---|---|
| `runs` | `id`, `run_at`, `keywords`, `notes`, `geo` |
| `mi_keyword_trends` | `run_id`, `keyword`, `overall_avg`, `recent_interest`, `peak_month`, `trend` |
| `mi_volume_cascade` | `run_id`, `keyword`, `delhi_volume`, `national_volume`, `ncr_breakdown`, `area_breakdown` |
| `mi_intraday_interest` | `run_id`, `keyword`, `hour_of_day`, `interest` |

### 8.3 External Supabase — finance content (read-only)

Project = `finance_supabase_url` / `finance_supabase_key`. Table
`finance_social_posts` (fields include `scene_url` = AI image, `slide_url` =
rendered Insight slide, plus captions). Consumed by `routes/creative-images.ts`
so a campaign can reuse a finance image as its marketing creative.

---

## 9. External integrations at a glance

| Integration | Direction | Entry point | Notes |
|---|---|---|---|
| **Google Ads REST API v24** | write + read | `lib/google-ads-client.ts` | OAuth2 refresh-token flow; micros for money; four `stage*` functions, one per ad type; `enableCampaign` cascades to children. Docs: <https://developers.google.com/google-ads/api/rest/reference/rest/v24> |
| **Google Gemini** | write (generate) | `lib/gemini-client.ts` | Content model + image model configurable. Output length-capped to Google Ads limits. |
| **Market-intel Supabase** | read | `lib/supabase-client.ts`, `routes/runs.ts` | The `runs` + `mi_*` tables. |
| **Finance Supabase** | read | `lib/finance-supabase-client.ts`, `routes/creative-images.ts` | `finance_social_posts`. |
| **n8n — Garment Market Intelligence** | trigger (fire-and-forget) | `routes/intel.ts` → `garment_intel_webhook_url` | Needs the workflow's form-trigger swapped for a POST **Webhook** node at path `garment-intel` and the workflow **activated**. Body `{ keywords: string[] }` (1–5). Result lands in Supabase minutes later. |
| **n8n — public API** | read (status) | `routes/intel.ts` → `n8n_api_key` | Base URL = origin of the webhook URL. Reports last execution's status / node progress / last node. `RunsList` polls every 4 s while running. |
| **n8n — finance image webhook** | request/response (synchronous) | `routes/creative-images.ts` → `finance_image_webhook_url` | Returns `{ slide, scene, caption, gmb_caption }`, images as base64. Point it at the `Finance Post - webhook.json` variant. |

---

## 10. Runbook / common tasks

> pnpm commands below have npm equivalents — see the **pnpm ↔ npm command
> reference** table in §4. In short: `pnpm --filter <pkg> run <s>` → `npm run <s>
> -w <pkg>`; `pnpm run <s>` → `npm run <s>`; `pnpm exec <b>` → `npx --no-install <b>`.

| Task | Steps |
|---|---|
| **Add/modify an API endpoint** | Edit `lib/api-spec/openapi.yaml` → `pnpm --filter @workspace/api-spec run codegen` (`npm run codegen -w @workspace/api-spec`) → implement the handler in `routes/*` → use the new generated hook in the frontend. |
| **Add a DB column/table** | Edit `lib/db/src/schema/*.ts` → `pnpm --filter @workspace/db run push` (`npm run push -w @workspace/db`) → `pnpm run typecheck:libs` (`npm run typecheck:libs`). |
| **Add a credential type** | Append to `credentialTypes` in `schema/credentials.ts` (and `configCredentialTypes` if plain-text) → `run push` → add a test branch in `routes/credentials.ts` if it's testable → add a row in `Settings.tsx`. |
| **Add an ad type** | New `AdType` enum value in `openapi.yaml`; new `stage<Type>Campaign()` in `google-ads-client.ts`; branch in `routes/campaigns.ts` `stage`/`enable`; UI in `CampaignSetup.tsx`. |
| **Change the brand logo** | Replace `brand/growth-console-logo-1200.jpg`, regenerate `brand-logo.ts` (8%-margin square-pad, 1200×1200 base64). |
| **Full typecheck** | `pnpm run typecheck` (libs first via `tsc --build`, then each artifact). |
| **Regenerate types only** | `pnpm --filter @workspace/api-spec run codegen`. |
| **Inspect the DB** | Any Postgres client pointed at `DATABASE_URL` (`psql`, TablePlus, DBeaver…). No Drizzle Studio script is wired up. |
| **Poke Google Ads directly** | `GET /api/debug/google-ads/gaql?q=...`, `/api/debug/google-ads/resolve-geo?names=Delhi`, `POST /api/debug/google-ads/remove-campaign/:id`. |
| **See API logs** | Run `.\dev-api.ps1` in a terminal and read them there. pino → stdout only; there is **no log file**. |

---

## 11. Gotchas (accumulated — read before you burn an afternoon)

- **`SESSION_SECRET` is load-bearing twice.** Change it and every stored
  credential is undecryptable (reads degrade to `••••••••` / `safeDecrypt` fails).
  Re-enter all credentials if you rotate it.
- **Fresh clone → `TS6305` / implicit-any storm.** Stale `lib/*/tsconfig.tsbuildinfo`
  without `lib/*/dist`. Fix: delete the `.tsbuildinfo` files, `pnpm exec tsc --build --force`.
- **Bare `orval`** (instead of the `codegen` script) leaves `~12 TS2741` errors —
  run `node lib/api-spec/scripts/patch-generated.mjs` after.
- **Running locally needs env the Replit platform normally injects:** API server
  wants `PORT`; the Vite config **throws** without `PORT` **and** `BASE_PATH`, and
  won't proxy `/api` without `API_PROXY_TARGET`. The `.env` + `dev-*.ps1` scripts
  cover this.
- **Git Bash mangles `BASE_PATH=/`** into a Windows path — prefix with
  `MSYS_NO_PATHCONV=1`, or just use the PowerShell `.ps1` launchers.
- **PowerShell blocks pnpm** ("running scripts is disabled") until
  `Set-ExecutionPolicy -Scope CurrentUser RemoteSigned` (or call `pnpm.cmd`).
- **Two consoles, shared port defaults.** `ads-app-console` and this one both
  default to 8080/5173. This repo is pinned to **8081/5174** (`.env` `PORT`,
  `dev-web.ps1`). Keep `API_PROXY_TARGET` pointed at whatever the API actually is.
- **No watch mode on the API.** `dev` rebuilds once then runs. Restart after edits.
- **Business-name asset ≤ 25 chars** — it's `"Growth Console"`, not the legal name.
- **Google Ads money is micros** (×1,000,000). DB stores ₹.
- **`enableCampaign` must cascade.** Flipping only the campaign shell to ENABLED
  leaves ad groups / the ad / the PMax asset group PAUSED and nothing serves.
- **`routes/runs.ts` reads Supabase, not Postgres.** If the n8n pipeline renames
  a column, the SELECTs here break — not a schema-push problem.
- **`drizzle.config.ts` normalises the schema glob to forward slashes** on
  purpose — `path.join` backslashes silently match zero files on Windows.
- **`minimumReleaseAge: 1440`** in `pnpm-workspace.yaml` will refuse a package
  published in the last 24h. Add to `minimumReleaseAgeExclude` only for trusted
  orgs, and only temporarily.

---

## 12. Deployment (Replit)

- `.replit`: `deploymentTarget = "autoscale"`, `router = "application"`. On Deploy,
  Replit builds (`pnpm run build`, then `pnpm store prune` post-build) and runs
  the app as an autoscaling web service behind its router — frontend and `/api`
  under **one origin** (no Vite proxy in prod).
- Replit injects `PORT`, `REPL_ID`, `DATABASE_URL`, and `SESSION_SECRET` (a Replit
  secret). `REPL_ID` present + `NODE_ENV=production` ⇒ real Replit OIDC login.
- Postgres is the Replit built-in `postgresql-16` module.
- `scripts/post-merge.sh` runs after a merge (Replit `postMerge` hook, 20 s budget).
- Source of truth remote: `github.com/Ansh-Bharti/ads-app-console` (this tree is
  the `growth-console` sibling; confirm the correct remote/branch before
  pushing).

---

## 13. First-day checklist

1. `pnpm install` (npm can't install this repo); fix PowerShell execution policy if needed.
2. Delete `lib/*/*.tsbuildinfo`; `pnpm exec tsc --build --force` (`npx --no-install tsc --build --force`).
3. Confirm `.env` has `DATABASE_URL`, `SESSION_SECRET`, `PORT`; Postgres reachable.
4. `pnpm --filter @workspace/db run push` (`npm run push -w @workspace/db`).
5. `.\dev-api.ps1` (tab 1), `.\dev-web.ps1` (tab 2). Open http://localhost:5174.
6. Click **Log in to Console** (local bypass — no Replit needed).
7. **Settings** → add Supabase + Gemini + Google Ads creds, hit **Test** on each.
8. **Runs** → open a run, or trigger one, then walk a campaign all the way to
   **Stage** (safe — creates everything PAUSED). Don't **Go Live** unless you mean it.
9. `pnpm run typecheck` (`npm run typecheck`) should be clean before you commit anything.
