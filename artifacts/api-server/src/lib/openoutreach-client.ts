import { spawn } from "child_process";
import { mkdir } from "fs/promises";
import { existsSync } from "fs";
import path from "path";
import { randomBytes } from "crypto";
import { DatabaseSync } from "node:sqlite";
import { db } from "@workspace/db";
import { credentialsTable, outreachProfileTable, type CredentialType } from "@workspace/db";
import { eq } from "drizzle-orm";
import { safeDecrypt } from "./encryption";

/** Reads one credential's stored value: decrypted for secrets, as-is for config types. Null if unset/unreadable. */
async function readCredential(type: CredentialType, isConfig: boolean): Promise<string | null> {
  const [row] = await db.select().from(credentialsTable).where(eq(credentialsTable.type, type));
  if (!row) return null;
  if (isConfig) return row.encryptedValue.trim();
  const result = safeDecrypt(row.encryptedValue);
  return result.ok ? result.value.trim() : null;
}

const DATA_DIR = path.join(process.cwd(), "data");
const SQLITE_PATH = path.join(DATA_DIR, "openoutreach.sqlite3");

/**
 * Reads `full_name` directly from OpenOutFind's own SQLite database, keyed
 * by its `lead_id` (our `externalLeadId`). This field is populated for every
 * discovered lead — free or paid — but OpenOutFind's own CSV/JSONL export
 * never includes it (only `first_name`/`last_name`, which it only populates
 * via *paid* enrichment). Reading its DB directly is the only way to get a
 * usable name for a free-tier lead, which email-enrich-client.ts needs to do
 * anything at all. Read-only, best-effort — returns an empty map on any
 * failure rather than blocking the caller (e.g. the DB doesn't exist yet).
 */
export function readFullNames(externalLeadIds: string[]): Map<string, string> {
  const result = new Map<string, string>();
  if (externalLeadIds.length === 0 || !existsSync(SQLITE_PATH)) return result;

  let db: DatabaseSync | undefined;
  try {
    db = new DatabaseSync(SQLITE_PATH, { readOnly: true });
    const placeholders = externalLeadIds.map(() => "?").join(",");
    const rows = db
      .prepare(`SELECT id, full_name FROM outfind_crm_lead WHERE id IN (${placeholders})`)
      .all(...externalLeadIds) as { id: number; full_name: string | null }[];
    for (const row of rows) {
      if (row.full_name) result.set(String(row.id), row.full_name);
    }
  } catch {
    // Best-effort — leave leads without a name rather than fail the run.
  } finally {
    db?.close();
  }
  return result;
}

function resolveBinary(): string {
  return process.env.OPENOUTREACH_BIN?.trim() || "openoutreach";
}

/**
 * Builds the OPENOUTFIND_ and OUTSEND_ environment OpenOutreach reads on
 * every invocation (it keeps none of it itself between runs — see its own
 * settings.py). Auto-generates outreach_secret_key on first use and persists
 * it back, so the operator never has to invent a Django SECRET_KEY.
 */
async function buildEnv(): Promise<NodeJS.ProcessEnv> {
  await mkdir(DATA_DIR, { recursive: true });

  const llmApiKey = await readCredential("outreach_llm_api_key", false);
  const llmApiBase = await readCredential("outreach_llm_api_base", true);
  const aiModel = await readCredential("outreach_ai_model", true);
  const bettercontactKey = await readCredential("outreach_bettercontact_api_key", false);
  const operatorEmail = await readCredential("outreach_operator_email", true);
  const operatorName = await readCredential("outreach_operator_name", true);
  const operatorCountry = await readCredential("outreach_operator_country", true);
  const acceptLegalNotice = await readCredential("outreach_accept_legal_notice", true);
  const mailboxAddress = await readCredential("outreach_mailbox_address", true);
  const mailboxPassword = await readCredential("outreach_mailbox_password", false);
  const smtpHost = await readCredential("outreach_smtp_host", true);
  const smtpPort = await readCredential("outreach_smtp_port", true);
  const imapHost = await readCredential("outreach_imap_host", true);
  const imapPort = await readCredential("outreach_imap_port", true);
  const signature = await readCredential("outreach_signature", true);
  const bookingLink = await readCredential("outreach_booking_link", true);
  const enforceWorkHours = await readCredential("outreach_enforce_work_hours", true);
  const enforceWeekendPause = await readCredential("outreach_enforce_weekend_pause", true);
  const secretKey = await getOrCreateSecretKey();

  const [profile] = await db.select().from(outreachProfileTable).where(eq(outreachProfileTable.id, "default"));

  const env: NodeJS.ProcessEnv = {
    ...process.env,
    // Windows console (cp1252) can't print the ≤/─ characters OpenOutreach's
    // own CLI banner uses — this avoids a UnicodeEncodeError crash.
    PYTHONIOENCODING: "utf-8",
    PYTHONUTF8: "1",
    OPENOUTREACH_DB: SQLITE_PATH,
  };

  const set = (key: string, value: string | null | undefined) => {
    if (value) env[key] = value;
  };

  set("OPENOUTFIND_LLM_API_KEY", llmApiKey);
  set("OUTSEND_LLM_API_KEY", llmApiKey);
  set("OPENOUTFIND_LLM_API_BASE", llmApiBase);
  set("OUTSEND_LLM_API_BASE", llmApiBase);
  set("OPENOUTFIND_AI_MODEL", aiModel);
  set("OUTSEND_AI_MODEL", aiModel);
  set("OPENOUTFIND_BETTERCONTACT_API_KEY", bettercontactKey);
  set("OPENOUTFIND_OPERATOR_EMAIL", operatorEmail);
  set("OUTSEND_OPERATOR_EMAIL", operatorEmail);
  set("OPENOUTFIND_OPERATOR_COUNTRY", operatorCountry);
  set("OUTSEND_OPERATOR_COUNTRY", operatorCountry);
  set("OPENOUTFIND_ACCEPT_LEGAL_NOTICE", acceptLegalNotice);
  set("OUTSEND_OPERATOR_NAME", operatorName);
  set("OUTSEND_MAILBOX_ADDRESS", mailboxAddress);
  set("OUTSEND_MAILBOX_PASSWORD", mailboxPassword);
  set("OUTSEND_SMTP_HOST", smtpHost);
  set("OUTSEND_SMTP_PORT", smtpPort);
  set("OUTSEND_IMAP_HOST", imapHost);
  set("OUTSEND_IMAP_PORT", imapPort);
  set("OUTSEND_SIGNATURE", signature);
  set("OUTSEND_BOOKING_LINK", bookingLink);
  set("OUTSEND_ENFORCE_WORK_HOURS", enforceWorkHours);
  set("OUTSEND_ENFORCE_WEEKEND_PAUSE", enforceWeekendPause);
  set("OUTSEND_SECRET_KEY", secretKey);
  set("OPENOUTFIND_PRODUCT_DOCS", profile?.productDocs);
  set("OPENOUTFIND_CAMPAIGN_TARGET", profile?.campaignTarget);

  return env;
}

async function getOrCreateSecretKey(): Promise<string> {
  const existing = await readCredential("outreach_secret_key", true);
  if (existing) return existing;
  const generated = randomBytes(32).toString("hex");
  await db
    .insert(credentialsTable)
    .values({ type: "outreach_secret_key", encryptedValue: generated })
    .onConflictDoUpdate({ target: credentialsTable.type, set: { encryptedValue: generated, updatedAt: new Date() } });
  return generated;
}

const MAX_LOG_BYTES = 64 * 1024;
const RUN_TIMEOUT_MS = 15 * 60 * 1000; // a hung subprocess must not leave a run "running" forever — no queue/worker would ever notice

export interface OpenOutreachResult {
  exitCode: number | null;
  timedOut: boolean;
  stdout: string;
  stderr: string;
  /** stdout+stderr interleaved, capped to MAX_LOG_BYTES, for the outreach_runs.log column. */
  log: string;
}

export async function runOpenOutreach(args: string[]): Promise<OpenOutreachResult> {
  const env = await buildEnv();
  const bin = resolveBinary();

  return new Promise((resolve) => {
    const child = spawn(bin, args, { env, windowsHide: true });

    let stdout = "";
    let stderr = "";
    let log = "";
    let timedOut = false;

    const append = (chunk: Buffer, into: "out" | "err") => {
      const text = chunk.toString("utf8");
      if (into === "out") stdout += text; else stderr += text;
      log += text;
      if (log.length > MAX_LOG_BYTES) log = log.slice(log.length - MAX_LOG_BYTES);
    };

    child.stdout.on("data", (chunk: Buffer) => append(chunk, "out"));
    child.stderr.on("data", (chunk: Buffer) => append(chunk, "err"));

    const timer = setTimeout(() => {
      timedOut = true;
      child.kill();
    }, RUN_TIMEOUT_MS);

    child.on("error", (err) => {
      clearTimeout(timer);
      stderr += `\n${err instanceof Error ? err.message : String(err)}`;
      log += `\n${err instanceof Error ? err.message : String(err)}`;
      resolve({ exitCode: null, timedOut, stdout, stderr, log });
    });

    child.on("close", (exitCode) => {
      clearTimeout(timer);
      resolve({ exitCode, timedOut, stdout, stderr, log });
    });
  });
}

export interface ParsedLead {
  externalLeadId: string;
  email: string;
  firstName: string;
  lastName: string;
  company: string;
  title: string;
  website: string;
  linkedinUrl: string;
  reason: string;
  qualifiedAt: Date | null;
}

const FIND_CSV_COLUMNS = [
  "email", "first_name", "last_name", "company", "title", "website", "linkedin_url", "reason", "lead_id", "qualified_at",
] as const;

/** Minimal RFC4180-aware line splitter — only `reason` is likely to contain embedded commas/quotes. */
function splitCsvLine(line: string): string[] {
  const fields: string[] = [];
  let field = "";
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (inQuotes) {
      if (ch === '"') {
        if (line[i + 1] === '"') { field += '"'; i++; } else { inQuotes = false; }
      } else {
        field += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ",") {
      fields.push(field);
      field = "";
    } else {
      field += ch;
    }
  }
  fields.push(field);
  return fields;
}

/**
 * Parses `openoutreach find`'s CSV stdout. Returns [] if there's no data
 * (header-only, or a "no leads" message).
 *
 * `email` is deliberately NOT required to keep a row: per OpenOutFind's own
 * export.py, "an exportable row is not necessarily a mailable one... a
 * QUALIFIED lead exports with a blank email" — a free `find` (no `emails`
 * flag) always returns leads this way, and email-enrich-client.ts is what
 * fills them in afterward. `lead_id` is the one field OpenOutFind guarantees
 * present (it's the Django model's own primary key), so it's the required
 * field and the dedupe key downstream.
 */
export function parseFindCsv(stdout: string): ParsedLead[] {
  const lines = stdout.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  if (lines.length < 2) return [];

  const header = splitCsvLine(lines[0]).map((h) => h.trim().toLowerCase());
  const isFindCsv = FIND_CSV_COLUMNS.every((col) => header.includes(col));
  if (!isFindCsv) return [];

  const idx = (col: (typeof FIND_CSV_COLUMNS)[number]) => header.indexOf(col);

  const leads: ParsedLead[] = [];
  for (const line of lines.slice(1)) {
    const cols = splitCsvLine(line);
    const externalLeadId = cols[idx("lead_id")]?.trim();
    if (!externalLeadId) continue;
    const email = cols[idx("email")]?.trim() ?? "";
    const qualifiedAtRaw = cols[idx("qualified_at")]?.trim();
    const qualifiedAt = qualifiedAtRaw ? new Date(qualifiedAtRaw) : null;
    leads.push({
      externalLeadId,
      email,
      firstName: cols[idx("first_name")]?.trim() ?? "",
      lastName: cols[idx("last_name")]?.trim() ?? "",
      company: cols[idx("company")]?.trim() ?? "",
      title: cols[idx("title")]?.trim() ?? "",
      website: cols[idx("website")]?.trim() ?? "",
      linkedinUrl: cols[idx("linkedin_url")]?.trim() ?? "",
      reason: cols[idx("reason")]?.trim() ?? "",
      qualifiedAt: qualifiedAt && !isNaN(qualifiedAt.getTime()) ? qualifiedAt : null,
    });
  }
  return leads;
}

/**
 * `openoutreach send` doesn't take lead IDs — it decides who to email from
 * its own SQLite state. Best-effort: pull every email address mentioned in
 * its output, on the assumption a sent conversation names its recipient.
 * Leads found here should be marked "emailed"; anything not found stays
 * "found" and the run's log is the source of truth for manual reconciliation.
 */
export function extractEmailsFromSendOutput(output: string): string[] {
  const matches = output.match(/[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g) ?? [];
  return [...new Set(matches.map((m) => m.toLowerCase()))];
}

export async function testOpenOutreachConnection(): Promise<{ ok: boolean; message: string }> {
  const result = await runOpenOutreach(["status"]);
  if (result.exitCode === 0) {
    return { ok: true, message: result.stdout.trim().slice(0, 500) || "OpenOutreach is configured." };
  }
  if (result.timedOut) {
    return { ok: false, message: "openoutreach status timed out" };
  }
  const message = (result.stderr || result.stdout).trim().slice(0, 500) || `openoutreach exited with code ${result.exitCode}`;
  return { ok: false, message };
}
