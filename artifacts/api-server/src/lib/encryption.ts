import { createCipheriv, createDecipheriv, randomBytes, scryptSync } from "crypto";

const ALGORITHM = "aes-256-gcm";
const IV_LENGTH = 12;
const AUTH_TAG_LENGTH = 16;
const SALT = "growth-console-creds-salt-v1";

function getDerivedKey(): Buffer {
  const secret = process.env.SESSION_SECRET;
  if (!secret) throw new Error("SESSION_SECRET env var is required for credential encryption");
  return scryptSync(secret, SALT, 32);
}

export function encrypt(plaintext: string): string {
  const key = getDerivedKey();
  const iv = randomBytes(IV_LENGTH);
  const cipher = createCipheriv(ALGORITHM, key, iv);
  const encrypted = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
  const authTag = cipher.getAuthTag();
  // Format: iv(12):authTag(16):ciphertext — all hex
  return [iv.toString("hex"), authTag.toString("hex"), encrypted.toString("hex")].join(":");
}

export function decrypt(ciphertext: string): string {
  const key = getDerivedKey();
  const parts = ciphertext.split(":");
  if (parts.length !== 3) throw new Error("Invalid encrypted value format");
  const [ivHex, authTagHex, dataHex] = parts;
  const iv = Buffer.from(ivHex, "hex");
  const authTag = Buffer.from(authTagHex, "hex");
  const data = Buffer.from(dataHex, "hex");
  const decipher = createDecipheriv(ALGORITHM, key, iv);
  decipher.setAuthTag(authTag);
  return decipher.update(data).toString("utf8") + decipher.final("utf8");
}

export function maskValue(plaintext: string): string {
  if (plaintext.length <= 4) return "••••";
  return "••••" + plaintext.slice(-4);
}

/** Returns true only if the string is in the expected iv:authTag:ciphertext hex format. */
export function isEncryptedFormat(value: string): boolean {
  const parts = value.split(":");
  if (parts.length !== 3) return false;
  return parts.every((p) => p.length > 0 && /^[0-9a-f]+$/i.test(p));
}

export type DecryptResult =
  | { ok: true; value: string }
  | { ok: false; error: string };

/**
 * Safe wrapper around decrypt().
 * Returns { ok: false } with a clear message instead of throwing when the
 * stored value is plaintext, empty, or otherwise malformed.
 * Use this everywhere we read credentials from the database.
 */
export function safeDecrypt(ciphertext: string): DecryptResult {
  if (!isEncryptedFormat(ciphertext)) {
    return { ok: false, error: "Invalid encrypted value format" };
  }
  try {
    return { ok: true, value: decrypt(ciphertext) };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : "Decryption failed" };
  }
}
