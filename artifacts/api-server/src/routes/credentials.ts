import { Router, type IRouter } from "express";
import { db } from "@workspace/db";
import { credentialsTable, credentialTypes, type CredentialType } from "@workspace/db";
import { eq } from "drizzle-orm";
import { encrypt, decrypt, maskValue } from "../lib/encryption";
import { testSupabaseConnection } from "../lib/supabase-client";
import { testGeminiConnection } from "../lib/gemini-client";
import { testGoogleAdsConnection } from "../lib/google-ads-client";
import { testOpenOutreachConnection } from "../lib/openoutreach-client";
import { configCredentialTypes } from "@workspace/db";
import {
  UpsertCredentialParams,
  UpsertCredentialBody,
  TestCredentialParams,
} from "@workspace/api-zod";

const router: IRouter = Router();

router.get("/credentials", async (req, res): Promise<void> => {
  if (!req.isAuthenticated()) { res.status(401).json({ error: "Unauthorized" }); return; }

  const rows = await db.select().from(credentialsTable);
  const map = new Map(rows.map((r) => [r.type, r]));

  const result = credentialTypes.map((type) => {
    const row = map.get(type);
    if (!row) return { type, is_set: false, masked_value: null, updated_at: null };
    let display: string | null = null;
    try {
      const plain = configCredentialTypes.has(type) ? row.encryptedValue : decrypt(row.encryptedValue);
      display = configCredentialTypes.has(type) ? plain : maskValue(plain);
    } catch {
      display = "••••••••";
    }
    return {
      type,
      is_set: true,
      masked_value: display,
      updated_at: row.updatedAt.toISOString(),
    };
  });

  res.json(result);
});

router.put("/credentials/:credType", async (req, res): Promise<void> => {
  if (!req.isAuthenticated()) { res.status(401).json({ error: "Unauthorized" }); return; }

  const params = UpsertCredentialParams.safeParse(req.params);
  if (!params.success) { res.status(400).json({ error: params.error.message }); return; }

  const body = UpsertCredentialBody.safeParse(req.body);
  if (!body.success) { res.status(400).json({ error: body.error.message }); return; }

  const credType = params.data.credType as CredentialType;
  if (!credentialTypes.includes(credType)) {
    res.status(400).json({ error: `Unknown credential type: ${credType}` }); return;
  }

  const isConfig = configCredentialTypes.has(credType);
  const storedValue = isConfig ? body.data.value : encrypt(body.data.value);

  await db
    .insert(credentialsTable)
    .values({ type: credType, encryptedValue: storedValue })
    .onConflictDoUpdate({
      target: credentialsTable.type,
      set: { encryptedValue: storedValue, updatedAt: new Date() },
    });

  const display = isConfig ? body.data.value : maskValue(body.data.value);
  res.json({
    type: credType,
    is_set: true,
    masked_value: display,
    updated_at: new Date().toISOString(),
  });
});

router.post("/credentials/:credType/test", async (req, res): Promise<void> => {
  if (!req.isAuthenticated()) { res.status(401).json({ error: "Unauthorized" }); return; }

  const params = TestCredentialParams.safeParse(req.params);
  if (!params.success) { res.status(400).json({ error: params.error.message }); return; }

  const credType = params.data.credType as CredentialType;

  let result: { ok: boolean; message: string };

  if (credType === "supabase_url" || credType === "supabase_service_key") {
    result = await testSupabaseConnection();
  } else if (credType === "gemini_api_key") {
    result = await testGeminiConnection();
  } else if (credType.startsWith("google_ads_")) {
    result = await testGoogleAdsConnection();
  } else if (credType === "outreach_llm_api_key" || credType === "outreach_mailbox_address") {
    result = await testOpenOutreachConnection();
  } else {
    result = { ok: false, message: `No test available for credential type: ${credType}` };
  }

  res.json(result);
});

export default router;
