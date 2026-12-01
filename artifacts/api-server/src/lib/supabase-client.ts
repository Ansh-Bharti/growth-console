import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { db } from "@workspace/db";
import { credentialsTable } from "@workspace/db";
import { eq } from "drizzle-orm";
import { safeDecrypt } from "./encryption";

async function getCredential(type: string): Promise<string | null> {
  const [row] = await db
    .select()
    .from(credentialsTable)
    .where(eq(credentialsTable.type, type));
  if (!row) return null;
  const result = safeDecrypt(row.encryptedValue);
  if (!result.ok) throw new Error(`Credential needs to be reconfigured: ${type}`);
  return result.value;
}

export async function getSupabaseClient(): Promise<SupabaseClient> {
  const url = await getCredential("supabase_url");
  const key = await getCredential("supabase_service_key");
  if (!url || !key) throw new Error("Supabase credentials not configured");
  return createClient(url, key);
}

export async function testSupabaseConnection(): Promise<{ ok: boolean; message: string }> {
  try {
    const client = await getSupabaseClient();
    const { error } = await client.from("runs").select("id").limit(1);
    if (error) return { ok: false, message: error.message };
    return { ok: true, message: "Connected to Supabase successfully" };
  } catch (err) {
    return { ok: false, message: err instanceof Error ? err.message : "Connection failed" };
  }
}
