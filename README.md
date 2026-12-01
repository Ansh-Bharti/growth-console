# Growth Console

A growth-agency toolkit for **information- and trust-priority B2B companies** — the ones where the buyer is a named role (founder, CFO, ops lead) and the sale rests on the pitch, not a photoshoot. Two tools in one console:

- **Sales** — AI-qualified lead discovery and cold email outreach (OpenOutreach + BetterContact + a free in-house email finder), for finding and pitching a named decision-maker.
- **Marketing** — Google Ads campaign management plus AI-driven organic content (market intelligence ingestion, Gemini-assisted ad copy and social posts), for the demand-generation side.

Best-fit verticals (where both tools apply, not just one): business lending / working capital / trade finance, commercial insurance, B2B SaaS, legal and accounting firms, compliance/regtech, HR consulting & recruitment & corporate training, commercial real estate advisory, and logistics/freight/supply chain B2B. Deliberately **not** for visual/aesthetic-priority categories (fashion, beauty, food, hospitality) — AI-generated content can't yet beat real photography there, so neither tool is the right fit.

## Stack

- **Frontend**: React 19 + Vite + TanStack Query (`artifacts/growth-console`)
- **Backend**: Express 5 + Drizzle ORM (`artifacts/api-server`)
- **Database**: PostgreSQL 16
- **External**: Google Ads API v20, Gemini, Supabase (market intelligence data), [OpenOutreach](https://github.com/eracle/OpenOutreach) (lead-finding + cold email, shelled out to as a subprocess)
- **Package manager**: pnpm workspaces (npm equivalents noted below)

## Prerequisites

- Node.js 20+
- pnpm (`npm install -g pnpm`)
- PostgreSQL 16 instance (connection string in `.env`)
- Google Ads API credentials (client ID/secret, refresh token, developer token, customer ID) — entered via the console's Settings page after first run, encrypted at rest
- For the Leads page: `uv tool install openoutreach` (installs `openoutreach`, GPL-3.0 — see [License note](#license-note-openoutreach) below), plus an LLM key, a [BetterContact](https://bettercontact.rocks) key, and a mailbox app password, all entered via Settings

## Quick start

```bash
# install dependencies
pnpm install          # npm: npm install

# build shared libs (required after a fresh clone)
pnpm exec tsc --build --force

# start the API server (port 8081)
pnpm --filter @workspace/api-server run dev

# start the frontend (port 5174), in a second terminal
pnpm --filter @workspace/growth-console run dev
```

Then open `http://localhost:5174`.

## Environment

Copy `.env.example` to `.env` and fill in (`.env` is git-ignored — never commit it; generate `SESSION_SECRET` with `openssl rand -hex 32`):

| Variable | Purpose |
|---|---|
| `DATABASE_URL` | PostgreSQL connection string |
| `SESSION_SECRET` | Session signing + credential-encryption key derivation |
| `LOG_LEVEL` | pino log level |
| `PORT` | API server port |
| `OPENOUTREACH_BIN` | Optional. Absolute path to the `openoutreach` executable, if `uv tool install`'s shim (`~/.local/bin`) isn't on the API server process's PATH. Falls back to a bare `openoutreach` PATH lookup otherwise. |

Google Ads / Gemini / Supabase / OpenOutreach credentials are entered through the console UI (Settings) and stored encrypted in the database — they are not environment variables.

## OpenOutreach notes

- **Local state**: OpenOutreach keeps its own SQLite database at `artifacts/api-server/data/openoutreach.sqlite3` (it has no Postgres support). This file is *not* covered by the app's Postgres backups — back it up separately if it matters, or accept that a lost file just means re-finding/re-sending from scratch.
- **`send` can't be precisely tracked.** `openoutreach send` decides who to email from its own state and doesn't report lead IDs back — the console marks a `leads` row "emailed" only by best-effort matching an email address in `send`'s output. If that fails to match, the lead stays "found"; check the run's log for the ground truth.
- **Spending gates**: `find` with verified emails (BetterContact credits) and every `send` call require `confirm: true`, enforced server-side — the UI always asks first.

<a name="license-note-openoutreach"></a>
### License note (OpenOutreach)

OpenOutreach is GPL-3.0. This app shells out to it as a separate subprocess (no source is vendored/linked in) and only runs it as an internal service behind this app's own HTTP API — customers never receive the OpenOutreach binary or source directly. If you ever *distribute* this app itself (ship its source or binary to others) rather than only running it as an internal/SaaS service, revisit whether GPL's copyleft terms apply to your distribution.

## Free email finding (before BetterContact)

Every `find` run automatically tries a free, zero-credit lookup — `artifacts/api-server/src/lib/email-enrich/` (vendored from [waterdoog/email-enrich](https://github.com/waterdoog/email-enrich), MIT, see `VENDORED.md` in that directory) — for any lead that comes back without an email. It scrapes the company's own public pages for real addresses, infers the domain's naming pattern, generates a name-based candidate, and SMTP-verifies it (`RCPT TO`, never sends mail). No API key, no cost, runs in-process.

This is intentionally conservative for cold outreach (0.6+ confidence threshold) — it often comes back empty for larger or security-conscious companies that don't publish individual emails, which is correct behavior, not a bug. When it succeeds, `leads.email_source` is set to `email_enrich` and `has_verified_email` reflects whether SMTP actually confirmed the mailbox (vs. an unverified pattern guess). When it doesn't, the lead just keeps its blank email until either a future `find` re-surfaces it with better public data, or the operator explicitly pays for BetterContact's `find ... emails`.

Vendored rather than installed from npm because the package isn't actually published to the registry (`npm install email-enrich` 404s) despite its README — see `VENDORED.md` for how to pull an update.

## Project layout

```
artifacts/
  api-server/       Express API (routes, Google Ads client, encryption, auth)
  growth-console/  React frontend (campaigns, runs, settings)
lib/                 Shared workspace packages (db schema, zod schemas, generated API client)
scripts/             One-off utility scripts
```

## Documentation

See `ONBOARDING.md` for a full walkthrough of architecture, credentials, database schema, and common tasks.
