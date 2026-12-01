import { Router, type IRouter } from "express";
import { db } from "@workspace/db";
import { leadsTable, outreachRunsTable, outreachProfileTable } from "@workspace/db";
import { eq, sql, and, inArray } from "drizzle-orm";
import {
  runOpenOutreach,
  parseFindCsv,
  extractEmailsFromSendOutput,
  testOpenOutreachConnection,
  readFullNames,
} from "../lib/openoutreach-client";
import { findLeadEmail } from "../lib/email-enrich-client";
import { classifyLeadVertical, getVerticalStatBlurb, VERTICAL_LABELS } from "../lib/vertical-intelligence";
import { type OutreachVertical } from "@workspace/db";
import {
  UpdateOutreachProfileBody,
  ListLeadsQueryParams,
  UpdateLeadStatusParams,
  UpdateLeadStatusBody,
  GetOutreachRunParams,
  TriggerOutreachFindBody,
  TriggerOutreachSendBody,
} from "@workspace/api-zod";

const router: IRouter = Router();

router.get("/outreach/status", async (req, res): Promise<void> => {
  if (!req.isAuthenticated()) { res.status(401).json({ error: "Unauthorized" }); return; }
  res.json(await testOpenOutreachConnection());
});

router.get("/outreach/profile", async (req, res): Promise<void> => {
  if (!req.isAuthenticated()) { res.status(401).json({ error: "Unauthorized" }); return; }
  const [row] = await db.select().from(outreachProfileTable).where(eq(outreachProfileTable.id, "default"));
  res.json({ product_docs: row?.productDocs ?? "", campaign_target: row?.campaignTarget ?? "" });
});

router.put("/outreach/profile", async (req, res): Promise<void> => {
  if (!req.isAuthenticated()) { res.status(401).json({ error: "Unauthorized" }); return; }

  const body = UpdateOutreachProfileBody.safeParse(req.body);
  if (!body.success) { res.status(400).json({ error: body.error.message }); return; }

  const { product_docs, campaign_target } = body.data;
  await db
    .insert(outreachProfileTable)
    .values({ id: "default", productDocs: product_docs, campaignTarget: campaign_target })
    .onConflictDoUpdate({
      target: outreachProfileTable.id,
      set: { productDocs: product_docs, campaignTarget: campaign_target, updatedAt: new Date() },
    });

  res.json({ product_docs, campaign_target });
});

router.get("/outreach/leads", async (req, res): Promise<void> => {
  if (!req.isAuthenticated()) { res.status(401).json({ error: "Unauthorized" }); return; }

  const query = ListLeadsQueryParams.safeParse(req.query);
  if (!query.success) { res.status(400).json({ error: query.error.message }); return; }

  const rows = query.data.status
    ? await db.select().from(leadsTable).where(eq(leadsTable.status, query.data.status)).orderBy(sql`${leadsTable.createdAt} DESC`)
    : await db.select().from(leadsTable).orderBy(sql`${leadsTable.createdAt} DESC`);

  res.json(rows);
});

router.patch("/outreach/leads/:leadId", async (req, res): Promise<void> => {
  if (!req.isAuthenticated()) { res.status(401).json({ error: "Unauthorized" }); return; }

  const params = UpdateLeadStatusParams.safeParse(req.params);
  if (!params.success) { res.status(400).json({ error: params.error.message }); return; }
  const body = UpdateLeadStatusBody.safeParse(req.body);
  if (!body.success) { res.status(400).json({ error: body.error.message }); return; }

  const [updated] = await db
    .update(leadsTable)
    .set({ status: body.data.status, updatedAt: new Date() })
    .where(eq(leadsTable.id, params.data.leadId))
    .returning();

  if (!updated) { res.status(404).json({ error: "Lead not found" }); return; }
  res.json(updated);
});

router.get("/outreach/runs", async (req, res): Promise<void> => {
  if (!req.isAuthenticated()) { res.status(401).json({ error: "Unauthorized" }); return; }
  const rows = await db.select().from(outreachRunsTable).orderBy(sql`${outreachRunsTable.createdAt} DESC`);
  res.json(rows);
});

router.get("/outreach/runs/:runId", async (req, res): Promise<void> => {
  if (!req.isAuthenticated()) { res.status(401).json({ error: "Unauthorized" }); return; }

  const params = GetOutreachRunParams.safeParse(req.params);
  if (!params.success) { res.status(400).json({ error: params.error.message }); return; }

  const [row] = await db.select().from(outreachRunsTable).where(eq(outreachRunsTable.id, params.data.runId));
  if (!row) { res.status(404).json({ error: "Run not found" }); return; }
  res.json(row);
});

/** Inserts the "running" row, spawns the subprocess in the background, and
 * updates the row (plus any side effects) when it finishes — callers get
 * the run id back immediately rather than blocking on a process that can
 * take minutes. `beforeSpawn`/`afterSpawn` bracket the subprocess call, used
 * by `send` to temporarily splice a vertical's stat blurb into product_docs
 * without permanently changing the shared ICP profile `find` also reads. */
function startRun(
  kind: "find" | "send",
  args: string[],
  runArgs: Record<string, unknown>,
  hooks?: { beforeSpawn?: () => Promise<void>; afterSpawn?: () => Promise<void> },
): Promise<string> {
  return db
    .insert(outreachRunsTable)
    .values({ kind, args: runArgs })
    .returning({ id: outreachRunsTable.id })
    .then(async ([row]) => {
      const runId = row.id;
      (hooks?.beforeSpawn ? hooks.beforeSpawn() : Promise.resolve())
        .then(() => runOpenOutreach(args))
        .then(async (result) => {
          if (hooks?.afterSpawn) await hooks.afterSpawn();
          let leadsFound = 0;
          if (kind === "find" && result.exitCode === 0) {
            const parsed = parseFindCsv(result.stdout);
            leadsFound = parsed.length;
            // OpenOutFind's CSV never carries a name for a free (non-paid)
            // lead — only its own SQLite DB does, as `full_name`. Read it
            // directly so email-enrich has something to work with.
            const fullNames = readFullNames(parsed.map((l) => l.externalLeadId));
            const leadIds: string[] = [];
            for (const lead of parsed) {
              // A lead from a plain `find` (no `emails` flag) always carries
              // a blank email — OpenOutFind's own export.py: "an address is
              // an enrichment on top, never a precondition" of discovery.
              // Only a `with_emails` run means the CSV's email is a real,
              // BetterContact-paid-for address.
              const hasPaidEmail = Boolean(runArgs.with_emails) && lead.email.length > 0;
              const fullName = fullNames.get(lead.externalLeadId) ?? "";
              const [row] = await db
                .insert(leadsTable)
                .values({
                  externalLeadId: lead.externalLeadId,
                  email: lead.email,
                  fullName,
                  firstName: lead.firstName,
                  lastName: lead.lastName,
                  company: lead.company,
                  title: lead.title,
                  website: lead.website,
                  linkedinUrl: lead.linkedinUrl,
                  reason: lead.reason,
                  qualifiedAt: lead.qualifiedAt,
                  hasVerifiedEmail: hasPaidEmail,
                  emailSource: hasPaidEmail ? "openoutfind" : null,
                  runId,
                })
                .onConflictDoUpdate({
                  target: leadsTable.externalLeadId,
                  set: {
                    // Don't clobber an email-enrich or prior paid result with
                    // a blank one from a later plain `find` re-surfacing the
                    // same person.
                    ...(hasPaidEmail
                      ? { email: lead.email, hasVerifiedEmail: true, emailSource: "openoutfind" }
                      : {}),
                    ...(fullName ? { fullName } : {}),
                    reason: lead.reason,
                    qualifiedAt: lead.qualifiedAt,
                    runId,
                    updatedAt: new Date(),
                  },
                })
                .returning({ id: leadsTable.id, vertical: leadsTable.vertical });
              if (row) {
                leadIds.push(row.id);
                const targetVertical = runArgs.vertical as OutreachVertical | null | undefined;
                if (!row.vertical) {
                  if (targetVertical) {
                    // This run was already scoped to one industry (campaign_target
                    // was spliced before spawning `find`) — trust that instead of
                    // spending an LLM call re-guessing it from noisy signals.
                    await db.update(leadsTable).set({ vertical: targetVertical }).where(eq(leadsTable.id, row.id));
                  } else {
                    // No vertical was picked for this run — fall back to
                    // post-hoc classification, same as before.
                    try {
                      const vertical = await classifyLeadVertical({
                        company: lead.company,
                        title: lead.title,
                        reason: lead.reason,
                      });
                      if (vertical) {
                        await db.update(leadsTable).set({ vertical }).where(eq(leadsTable.id, row.id));
                      }
                    } catch {
                      // Best-effort — an unclassified lead just can't get a vertical-flavored send later.
                    }
                  }
                }
              }
            }

            // Free pre-check: for any lead this run touched that still has no
            // email, try our own zero-cost finder before anyone has to pay
            // BetterContact for it. Best-effort — failures just leave the
            // lead as "found, no email yet."
            if (leadIds.length > 0) {
              const withoutEmail = await db
                .select()
                .from(leadsTable)
                .where(and(inArray(leadsTable.id, leadIds), eq(leadsTable.email, "")));

              for (const lead of withoutEmail) {
                try {
                  const found = await findLeadEmail({
                    fullName: lead.fullName || `${lead.firstName} ${lead.lastName}`.trim(),
                    company: lead.company,
                    website: lead.website,
                  });
                  if (found) {
                    await db
                      .update(leadsTable)
                      .set({
                        email: found.email,
                        hasVerifiedEmail: found.verified,
                        emailSource: "email_enrich",
                        updatedAt: new Date(),
                      })
                      .where(eq(leadsTable.id, lead.id));
                  }
                } catch {
                  // Best-effort — leave the lead without an email rather than fail the run.
                }
              }
            }
          } else if (kind === "send" && result.exitCode === 0) {
            // Best-effort reconciliation — openoutreach send doesn't report
            // which lead IDs it emailed, only its own log narration.
            const emails = extractEmailsFromSendOutput(result.stdout + result.stderr);
            for (const email of emails) {
              await db.update(leadsTable).set({ status: "emailed", updatedAt: new Date() }).where(eq(leadsTable.email, email));
            }
          }

          await db
            .update(outreachRunsTable)
            .set({
              status: result.exitCode === 0 ? "succeeded" : "failed",
              log: result.log,
              leadsFound,
              exitCode: result.exitCode,
              finishedAt: new Date(),
            })
            .where(eq(outreachRunsTable.id, runId));
        })
        .catch(async (err) => {
          await db
            .update(outreachRunsTable)
            .set({
              status: "failed",
              log: err instanceof Error ? err.message : String(err),
              finishedAt: new Date(),
            })
            .where(eq(outreachRunsTable.id, runId));
        });
      return runId;
    });
}

router.post("/outreach/find", async (req, res): Promise<void> => {
  if (!req.isAuthenticated()) { res.status(401).json({ error: "Unauthorized" }); return; }

  const body = TriggerOutreachFindBody.safeParse(req.body);
  if (!body.success) { res.status(400).json({ error: body.error.message }); return; }

  const { count, with_emails, vertical, confirm } = body.data;
  if (with_emails && !confirm) {
    res.status(400).json({ error: "with_emails spends a BetterContact credit per lead — confirm:true is required" });
    return;
  }

  const args = ["find", String(count), ...(with_emails ? ["emails"] : [])];
  const hooks = vertical ? buildFindVerticalHooks(vertical as OutreachVertical) : undefined;
  const runId = await startRun(
    "find",
    args,
    { count, with_emails: with_emails ?? false, vertical: vertical ?? null },
    hooks,
  );
  res.status(202).json({ run_id: runId });
});

router.post("/outreach/send", async (req, res): Promise<void> => {
  if (!req.isAuthenticated()) { res.status(401).json({ error: "Unauthorized" }); return; }

  const body = TriggerOutreachSendBody.safeParse(req.body);
  if (!body.success) { res.status(400).json({ error: body.error.message }); return; }

  const { cap, confirm, vertical, region } = body.data;
  if (!confirm) {
    res.status(400).json({ error: "send always risks real email going out — confirm:true is required" });
    return;
  }

  const args = ["send", ...(cap ? [String(cap)] : [])];
  const hooks = vertical ? buildVerticalSpliceHooks(vertical as OutreachVertical, region || "India") : undefined;
  const runId = await startRun("send", args, { cap: cap ?? null, vertical: vertical ?? null, region: region ?? null }, hooks);
  res.status(202).json({ run_id: runId });
});

/**
 * Temporarily appends a vertical's cached stat blurb to product_docs for one
 * send call, restoring the original value afterward — see startRun's hooks.
 * Doesn't touch campaign_target, which `find` also reads for ICP matching
 * and must stay stable across verticals.
 */
function buildVerticalSpliceHooks(vertical: OutreachVertical, region: string) {
  let original: string | null = null;
  return {
    beforeSpawn: async () => {
      const [row] = await db.select().from(outreachProfileTable).where(eq(outreachProfileTable.id, "default"));
      original = row?.productDocs ?? "";
      const blurb = await getVerticalStatBlurb(vertical, region);
      if (!blurb) return; // nothing to splice — leave product_docs as-is
      await db
        .update(outreachProfileTable)
        .set({ productDocs: `${original}\n\nRecent market signal: ${blurb}`, updatedAt: new Date() })
        .where(eq(outreachProfileTable.id, "default"));
    },
    afterSpawn: async () => {
      if (original === null) return;
      await db
        .update(outreachProfileTable)
        .set({ productDocs: original, updatedAt: new Date() })
        .where(eq(outreachProfileTable.id, "default"));
    },
  };
}

/**
 * Temporarily prepends an industry constraint to campaign_target for one
 * `find` call, restoring the original value afterward — see startRun's
 * hooks. This is what actually scopes discovery to one vertical (the
 * qualifier LLM reads campaign_target to decide what counts as a match);
 * leads found under this constraint are stamped with `vertical` directly
 * by the caller instead of being re-classified after the fact.
 */
function buildFindVerticalHooks(vertical: OutreachVertical) {
  let original: string | null = null;
  return {
    beforeSpawn: async () => {
      const [row] = await db.select().from(outreachProfileTable).where(eq(outreachProfileTable.id, "default"));
      original = row?.campaignTarget ?? "";
      const constraint = `Target industry for this run: ${VERTICAL_LABELS[vertical]}. Only qualify companies in this industry — reject everything else, even if it otherwise fits the profile below.`;
      await db
        .update(outreachProfileTable)
        .set({ campaignTarget: `${constraint}\n\n${original}`, updatedAt: new Date() })
        .where(eq(outreachProfileTable.id, "default"));
    },
    afterSpawn: async () => {
      if (original === null) return;
      await db
        .update(outreachProfileTable)
        .set({ campaignTarget: original, updatedAt: new Date() })
        .where(eq(outreachProfileTable.id, "default"));
    },
  };
}

export default router;
