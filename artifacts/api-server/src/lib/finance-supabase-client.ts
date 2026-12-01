import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { db } from "@workspace/db";
import { credentialsTable } from "@workspace/db";
import { eq } from "drizzle-orm";
import { safeDecrypt } from "./encryption";

async function getCredential(type: string): Promise<string | null> {
  const [row] = await db.select().from(credentialsTable).where(eq(credentialsTable.type, type));
  if (!row) return null;
  const result = safeDecrypt(row.encryptedValue);
  if (!result.ok) throw new Error(`Credential needs to be reconfigured: ${type}`);
  return result.value;
}

export interface FinanceSupabase {
  client: SupabaseClient;
  /** Origin of the finance Supabase project, e.g. https://abc.supabase.co */
  origin: string;
}

/**
 * The finance social workflow writes `finance_social_posts` and stores its
 * generated images in a Supabase project that is separate from the market-
 * intelligence one. Returns null when it hasn't been configured in Settings.
 */
export async function getFinanceSupabase(): Promise<FinanceSupabase | null> {
  const url = (await getCredential("finance_supabase_url"))?.trim();
  const key = (await getCredential("finance_supabase_key"))?.trim();
  if (!url || !key) return null;
  let origin: string;
  try {
    origin = new URL(url).origin;
  } catch {
    throw new Error("finance_supabase_url is not a valid URL");
  }
  return { client: createClient(url, key), origin };
}
