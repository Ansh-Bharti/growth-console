import { Router, type IRouter } from "express";
import { db } from "@workspace/db";
import { credentialsTable, type CredentialType } from "@workspace/db";
import { eq } from "drizzle-orm";
import { safeDecrypt } from "../lib/encryption";
import { RunGarmentIntelBody } from "@workspace/api-zod";

const router: IRouter = Router();

/** Reads and decrypts one credential, or null if unset / unreadable. */
async function readCredential(type: CredentialType): Promise<string | null> {
  const [row] = await db
    .select()
    .from(credentialsTable)
    .where(eq(credentialsTable.type, type));
  if (!row) return null;
  const result = safeDecrypt(row.encryptedValue);
  return result.ok ? result.value.trim() : null;
}

// Kicks off the n8n "Garment Market Intelligence" workflow with keywords
// entered in the console instead of the workflow's own input form. Fire and
// forget — the workflow does many SerpApi + Gemini calls and takes minutes;
// the finished run shows up under /runs when it writes to Supabase.
router.post("/intel/garment/run", async (req, res): Promise<void> => {
  if (!req.isAuthenticated()) { res.status(401).json({ error: "Unauthorized" }); return; }

  const body = RunGarmentIntelBody.safeParse(req.body);
  if (!body.success) { res.status(400).json({ error: body.error.message }); return; }

  const keywords = [...new Set(body.data.keywords.map((k) => k.trim().toLowerCase()).filter(Boolean))];
  if (keywords.length === 0) {
    res.status(400).json({ error: "At least one keyword is required" });
    return;
  }
  // The workflow's SerpApi Trends comparable call caps at 5 terms.
  if (keywords.length > 5) {
    res.status(400).json({ error: `Max 5 keywords (got ${keywords.length})` });
    return;
  }

  const webhookUrl = await readCredential("garment_intel_webhook_url");
  if (!webhookUrl) {
    res.status(400).json({ error: "Set the Market Intelligence workflow webhook URL in Settings first" });
    return;
  }
  try {
    new URL(webhookUrl);
  } catch {
    res.status(400).json({ error: "Configured webhook URL is not a valid URL" });
    return;
  }

  try {
    const resp = await fetch(webhookUrl, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ keywords }),
    });
    if (!resp.ok) {
      const text = (await resp.text()).slice(0, 300);
      req.log.error({ status: resp.status, text }, "Garment intel webhook returned an error");
      res.status(400).json({
        error: `Workflow webhook responded ${resp.status}. Check that the n8n workflow is active and the URL is the production webhook.`,
      });
      return;
    }
  } catch (err) {
    req.log.error({ err }, "Failed to reach garment intel webhook");
    res.status(400).json({ error: err instanceof Error ? err.message : "Failed to reach the workflow webhook" });
    return;
  }

  res.json({ triggered: true, keywords, triggered_at: new Date().toISOString() });
});

interface N8nExecution {
  id: string | number;
  status?: string;
  mode?: string;
  startedAt?: string;
  stoppedAt?: string | null;
  workflowId?: string | number;
  data?: {
    resultData?: {
      lastNodeExecuted?: string;
      runData?: Record<string, unknown>;
      error?: { message?: string; node?: { name?: string } };
    };
  };
}

// Reports the latest n8n execution of the intel workflow: running / success /
// error, how many nodes have produced output, and the last node executed —
// so the console can show live-ish progress. Reads the n8n base URL from the
// configured webhook URL and authenticates with the n8n public API key.
router.get("/intel/garment/status", async (req, res): Promise<void> => {
  if (!req.isAuthenticated()) { res.status(401).json({ error: "Unauthorized" }); return; }

  const apiKey = await readCredential("n8n_api_key");
  const webhookUrl = await readCredential("garment_intel_webhook_url");

  if (!apiKey || !webhookUrl) {
    res.json({
      configured: false,
      found: false,
      message: !webhookUrl
        ? "Set the workflow webhook URL in Settings"
        : "Add an n8n API key in Settings to see workflow progress",
      done_nodes: 0,
    });
    return;
  }

  let base: string;
  try {
    base = new URL(webhookUrl).origin;
  } catch {
    res.json({ configured: false, found: false, message: "Configured webhook URL is not valid", done_nodes: 0 });
    return;
  }

  try {
    const execResp = await fetch(`${base}/api/v1/executions?limit=1&includeData=true`, {
      headers: { "X-N8N-API-KEY": apiKey, accept: "application/json" },
    });
    if (!execResp.ok) {
      const text = (await execResp.text()).slice(0, 200);
      res.json({
        configured: true,
        found: false,
        message: `n8n API responded ${execResp.status}${text ? ` — ${text}` : ""}`,
        done_nodes: 0,
      });
      return;
    }
    const payload = (await execResp.json()) as { data?: N8nExecution[] };
    const exec = payload.data?.[0];
    if (!exec) {
      res.json({ configured: true, found: false, message: "No workflow executions yet", done_nodes: 0 });
      return;
    }

    const runData = exec.data?.resultData?.runData ?? {};
    const nodeNames = Object.keys(runData);
    const doneNodes = nodeNames.length;
    const lastNode =
      exec.data?.resultData?.error?.node?.name ??
      exec.data?.resultData?.lastNodeExecuted ??
      null;

    // Best-effort total node count from the workflow definition.
    let totalNodes: number | null = null;
    if (exec.workflowId != null) {
      try {
        const wfResp = await fetch(`${base}/api/v1/workflows/${exec.workflowId}`, {
          headers: { "X-N8N-API-KEY": apiKey, accept: "application/json" },
        });
        if (wfResp.ok) {
          const wf = (await wfResp.json()) as { nodes?: unknown[] };
          if (Array.isArray(wf.nodes)) totalNodes = wf.nodes.length;
        }
      } catch {
        /* leave totalNodes null */
      }
    }

    res.json({
      configured: true,
      found: true,
      execution_id: String(exec.id),
      status: exec.status ?? null,
      mode: exec.mode ?? null,
      started_at: exec.startedAt ?? null,
      stopped_at: exec.stoppedAt ?? null,
      done_nodes: doneNodes,
      total_nodes: totalNodes,
      last_node: lastNode,
      error: exec.data?.resultData?.error?.message ?? null,
      ...(req.query.nodes ? { node_names: nodeNames } : {}),
    });
  } catch (err) {
    req.log.error({ err }, "Failed to fetch n8n execution status");
    res.json({
      configured: true,
      found: false,
      message: err instanceof Error ? err.message : "Could not reach the n8n API",
      done_nodes: 0,
    });
  }
});

export default router;
