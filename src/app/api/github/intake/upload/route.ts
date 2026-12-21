import { getSharp } from "next/dist/server/image-optimizer";
import { getSupabaseAdmin } from "@/core/supabase-server";
import { maxScreenshotBytes, maxScreenshotPixels, screenshotFormat } from "@/sdk/intake";
import { readBounded, retryAfter, screenshotStorage } from "../guard";

// Count drafts and abandoned sends too. Never evict screenshots linked from older issues.
const maxScreenshots = 128;

async function publicBucket(name: string) {
  const storage = getSupabaseAdmin()?.storage;
  if (!storage) return null;
  const { data } = await storage.getBucket(name);
  if (!data?.public) return null;
  const bucket = storage.from(name);
  const { data: lastSlot } = await bucket.list("", { limit: 1, offset: maxScreenshots - 1 });
  return lastSlot?.length === 0 ? bucket : null;
}

export async function GET() {
  const config = screenshotStorage();
  return Response.json({ enabled: !!config && !!await publicBucket(config.bucket) });
}

export async function POST(request: Request) {
  const site = request.headers.get("sec-fetch-site");
  const origin = request.headers.get("origin");
  // Next may construct request.url with the internal listener's hostname.
  const url = new URL(request.url);
  const host = request.headers.get("host") || url.host;
  if ((site && site !== "same-origin") || (origin && origin !== url.protocol + "//" + host)) {
    return Response.json({ error: "Please submit from the café." }, { status: 403 });
  }
  const config = screenshotStorage();
  if (!config) return Response.json({ error: "Attachments unavailable." }, { status: 503 });

  const bytes = await readBounded(request, maxScreenshotBytes);
  if (!bytes) return Response.json({ error: "Send an image up to 2 MiB." }, { status: 413 });
  const format = screenshotFormat(bytes);
  if (!format || request.headers.get("content-type") !== format) {
    return Response.json({ error: "Use a PNG, JPEG or WebP image." }, { status: 415 });
  }
  const wait = retryAfter(request.headers, "upload");
  if (wait) return Response.json({ error: "Too many uploads." }, {
    status: 429, headers: { "Retry-After": String(wait) },
  });

  // A signature alone cannot establish that the payload is an image. Publish
  // only decoded pixels, never original metadata, animation or trailing data.
  let image: Buffer;
  try {
    const sharp = getSharp(undefined);
    const encode = (size: number) => sharp(bytes, { limitInputPixels: maxScreenshotPixels })
      .timeout({ seconds: 5 })
      .rotate()
      .resize(size, size, { fit: "inside", withoutEnlargement: true })
      .webp({ quality: 90 })
      .toBuffer();
    image = await encode(1600);
    // Re-encoding can grow a near-limit upload, especially with transparency.
    if (image.length > maxScreenshotBytes) image = await encode(800);
  } catch {
    return Response.json({ error: "Invalid screenshot." }, { status: 415 });
  }
  if (image.length > maxScreenshotBytes) return Response.json({ error: "Image too large." }, { status: 413 });

  const bucket = await publicBucket(config.bucket);
  if (!bucket) return Response.json({ error: "Attachments unavailable." }, { status: 503 });
  const filename = crypto.randomUUID() + ".webp";
  const { error } = await bucket.upload(filename, image, { contentType: "image/webp" });
  if (error) return Response.json({ error: "Unable to store screenshot." }, { status: 502 });
  return Response.json({ url: config.prefix + filename });
}
