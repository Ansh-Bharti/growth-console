import { Router, type IRouter } from "express";
import { db } from "@workspace/db";
import { credentialsTable, type CredentialType } from "@workspace/db";
import { eq } from "drizzle-orm";
import { safeDecrypt } from "../lib/encryption";
import { getFinanceSupabase } from "../lib/finance-supabase-client";
import {
  FetchCreativeImageBody,
  GenerateCreativeImageBody,
} from "@workspace/api-zod";

const router: IRouter = Router();

const MAX_IMAGE_BYTES = 12 * 1024 * 1024;

async function readCredential(type: CredentialType): Promise<string | null> {
  const [row] = await db.select().from(credentialsTable).where(eq(credentialsTable.type, type));
  if (!row) return null;
  const result = safeDecrypt(row.encryptedValue);
  return result.ok ? result.value.trim() : null;
}

function isSupabaseStorageUrl(u: URL): boolean {
  return (
    u.protocol === "https:" &&
    u.hostname.endsWith(".supabase.co") &&
    u.pathname.includes("/storage/v1/object/")
  );
}

/** Downloads a Supabase-storage image and returns it base64. */
async function fetchStorageImage(rawUrl: string): Promise<{ data: string; mime_type: string }> {
  const url = new URL(rawUrl);
  if (!isSupabaseStorageUrl(url)) {
    throw new Error("URL must be a Supabase storage object (https, *.supabase.co, /storage/v1/object/...)");
  }
  const resp = await fetch(url.toString());
  if (!resp.ok) throw new Error(`Image fetch returned ${resp.status}`);
  const contentType = resp.headers.get("content-type") ?? "";
  if (!contentType.startsWith("image/")) throw new Error(`Expected an image, got "${contentType || "unknown"}"`);
  const buf = Buffer.from(await resp.arrayBuffer());
  if (buf.byteLength > MAX_IMAGE_BYTES) throw new Error("Image is larger than 12 MB");
  return { data: buf.toString("base64"), mime_type: contentType.split(";")[0] };
}

// Lists recent posts from the finance social workflow with their generated
// images, so a campaign can reuse one as its Display / Performance Max /
// Demand Gen marketing image instead of the operator uploading a fresh file.
router.get("/creative-images", async (req, res): Promise<void> => {
  if (!req.isAuthenticated()) { res.status(401).json({ error: "Unauthorized" }); return; }

  try {
    const finance = await getFinanceSupabase();
    if (!finance) {
      res.json({ configured: false, posts: [] });
      return;
    }

    const limit = Math.min(Math.max(Number(req.query.limit) || 24, 1), 60);
    const { data, error } = await finance.client
      .from("finance_social_posts")
      .select("id, topic, subtopic, status, image_url, fileName, images, created_at")
      .order("created_at", { ascending: false })
      .limit(limit);
    if (error) {
      res.json({ configured: true, posts: [], message: `finance_social_posts query failed: ${error.message}` });
      return;
    }

    const slideBase = `${finance.origin}/storage/v1/object/public/finance_images`;
    const posts = (data ?? []).map((p: any) => ({
      id: String(p.id),
      topic: p.topic ?? null,
      subtopic: p.subtopic ?? null,
      status: p.status ?? null,
      created_at: p.created_at ?? null,
      scene_url: typeof p.image_url === "string" && p.image_url ? p.image_url : null,
      slide_url: `${slideBase}/${p.id}_slide_main.png`,
    }));
    res.json({ configured: true, posts });
  } catch (err) {
    req.log.error({ err }, "Failed to list creative images");
    res.status(400).json({ error: err instanceof Error ? err.message : "Failed to list creative images" });
  }
});

// Fetches one image from Supabase storage server-side and returns it base64,
// so the browser can crop it to Google Ads sizes without a cross-origin
// canvas taint. SSRF-guarded to Supabase storage URLs.
router.post("/creative-images/fetch", async (req, res): Promise<void> => {
  if (!req.isAuthenticated()) { res.status(401).json({ error: "Unauthorized" }); return; }

  const body = FetchCreativeImageBody.safeParse(req.body);
  if (!body.success) { res.status(400).json({ error: body.error.message }); return; }

  let url: URL;
  try {
    url = new URL(body.data.url);
  } catch {
    res.status(400).json({ error: "Not a valid URL" });
    return;
  }
  if (
    url.protocol !== "https:" ||
    !url.hostname.endsWith(".supabase.co") ||
    !url.pathname.includes("/storage/v1/object/")
  ) {
    res.status(400).json({ error: "URL must be a Supabase storage object (https, *.supabase.co, /storage/v1/object/...)" });
    return;
  }

  try {
    res.json(await fetchStorageImage(url.toString()));
  } catch (err) {
    req.log.error({ err }, "Failed to fetch creative image");
    res.status(400).json({ error: err instanceof Error ? err.message : "Failed to fetch image" });
  }
});

// Triggers the n8n finance-image webhook (like the market-intelligence
// trigger, but synchronous) and returns the generated image base64, ready
// for the campaign form to crop into its image slots.
router.post("/creative-images/generate", async (req, res): Promise<void> => {
  if (!req.isAuthenticated()) { res.status(401).json({ error: "Unauthorized" }); return; }

  const body = GenerateCreativeImageBody.safeParse(req.body ?? {});
  if (!body.success) { res.status(400).json({ error: body.error.message }); return; }

  const webhookUrl = await readCredential("finance_image_webhook_url");
  if (!webhookUrl) {
    res.status(400).json({ error: "Set the finance image webhook URL in Settings first" });
    return;
  }
  try {
    new URL(webhookUrl);
  } catch {
    res.status(400).json({ error: "Configured finance image webhook URL is not valid" });
    return;
  }

  try {
    const resp = await fetch(webhookUrl, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        topic: body.data.topic ?? "",
        subtopic: body.data.subtopic ?? "",
        keywords: body.data.keywords ?? [],
      }),
    });
    const text = await resp.text();
    if (!resp.ok) {
      req.log.error({ status: resp.status, text: text.slice(0, 300) }, "Finance image webhook error");
      res.status(400).json({
        error: `Image webhook responded ${resp.status}. Check that the n8n workflow is active and returns { image_base64 }.`,
      });
      return;
    }

    let payload: any;
    try {
      payload = JSON.parse(text);
    } catch {
      res.status(400).json({ error: "Image webhook did not return JSON" });
      return;
    }
    // n8n Respond-to-Webhook may wrap the item, or return it directly.
    const item = Array.isArray(payload) ? payload[0] : payload;
    const node = item?.json ?? item ?? {};

    // Strip a data: URI prefix and pull the mime out of it if present.
    const asBlob = (v: unknown, fallbackMime: string) => {
      if (typeof v !== "string" || v.length === 0) return null;
      const m = v.match(/^data:([^;]+);base64,(.*)$/s);
      if (m) return { data: m[2], mime_type: m[1] };
      return { data: v.replace(/^data:[^;]+;base64,/, ""), mime_type: fallbackMime };
    };

    let slide = asBlob(node.slide_base64, "image/png");
    let scene = asBlob(node.image_base64 ?? node.scene_base64, "image/png");

    if (!slide && typeof node.slide_url === "string") slide = await fetchStorageImage(node.slide_url).catch(() => null);
    if (!scene && typeof node.image_url === "string") scene = await fetchStorageImage(node.image_url).catch(() => null);

    if (!slide && !scene) {
      res.status(400).json({ error: "Image webhook response had no slide_base64 / image_base64" });
      return;
    }
    res.json({
      slide,
      scene,
      caption: node.caption ?? null,
      gmb_caption: node.gmb_caption ?? null,
    });
  } catch (err) {
    req.log.error({ err }, "Failed to generate creative image");
    res.status(400).json({ error: err instanceof Error ? err.message : "Failed to generate image" });
  }
});

export default router;
