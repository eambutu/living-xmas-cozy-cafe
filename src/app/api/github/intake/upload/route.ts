import { getSupabaseAdmin } from "@/core/supabase-server";
import { maxScreenshotBytes, screenshotFormat } from "@/sdk/intake";
import { readBounded, retryAfter, screenshotStorage } from "../guard";

async function publicBucket(name: string) {
  const storage = getSupabaseAdmin()?.storage;
  if (!storage) return null;
  const { data } = await storage.getBucket(name);
  return data?.public ? storage.from(name) : null;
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
  if (!format || request.headers.get("content-type") !== format.type) {
    return Response.json({ error: "Use a PNG, JPEG or WebP image." }, { status: 415 });
  }
  const wait = retryAfter(request.headers, "upload");
  if (wait) return Response.json({ error: "Too many uploads." }, {
    status: 429, headers: { "Retry-After": String(wait) },
  });

  const bucket = await publicBucket(config.bucket);
  if (!bucket) return Response.json({ error: "Attachments unavailable." }, { status: 503 });
  const filename = crypto.randomUUID() + "." + format.extension;
  const { error } = await bucket.upload(filename, bytes, { contentType: format.type });
  if (error) return Response.json({ error: "Unable to store screenshot." }, { status: 502 });
  return Response.json({ url: config.prefix + filename });
}
