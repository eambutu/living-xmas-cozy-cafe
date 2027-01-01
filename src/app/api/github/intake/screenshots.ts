import { getSupabaseAdmin } from "@/core/supabase-server";
import { screenshotStorage } from "./guard";

// Only screenshots referenced by created issues count. Never evict those.
export const maxScreenshots = 128;
// Unsent uploads wait under pending/ until an issue references them or they expire.
export const maxPendingScreenshots = 64;
export const pendingScreenshotTtlMs = 60 * 60 * 1000;
const pending = "pending/";

function storageBucket() {
  const config = screenshotStorage();
  const storage = config && getSupabaseAdmin()?.storage;
  return config && storage ? { config, storage, bucket: storage.from(config.bucket) } : null;
}

type Bucket = NonNullable<ReturnType<typeof storageBucket>>["bucket"];

export async function publicScreenshotBucket() {
  const target = storageBucket();
  if (!target) return null;
  const { data } = await target.storage.getBucket(target.config.bucket);
  return data?.public ? target : null;
}

export async function hasScreenshotSlot(bucket: Bucket) {
  // Folders such as pending/ are listed with a null id and never count.
  const { data, error } = await bucket.list("", { limit: maxScreenshots + 1 });
  return !error && !!data && data.filter(entry => entry.id).length < maxScreenshots;
}

/** Deletes expired pending uploads and returns how many fresh ones remain, or null when unknown. */
export async function sweepPendingScreenshots(bucket: Bucket, now = Date.now()) {
  const { data, error } = await bucket.list(pending, {
    limit: 1000, sortBy: { column: "created_at", order: "asc" },
  });
  if (error || !data) return null;
  const files = data.filter(entry => entry.id);
  const stale = files
    .filter(entry => !(Date.parse(entry.created_at ?? "") > now - pendingScreenshotTtlMs))
    .map(entry => pending + entry.name);
  if (stale.length && (await bucket.remove(stale)).error) return null;
  return files.length - stale.length;
}

export function pendingScreenshotPath(filename: string) {
  return pending + filename;
}

/** Keeps a screenshot only once an issue references it. Call with a URL validated by readIdeaResult. */
export async function promoteScreenshot(url: string | undefined) {
  const target = url && storageBucket();
  if (!url || !target || !url.startsWith(target.config.prefix)) return false;
  const filename = url.slice(target.config.prefix.length);
  try {
    if (!await hasScreenshotSlot(target.bucket)) return false;
    return !(await target.bucket.move(pending + filename, filename)).error;
  } catch {
    return false;
  }
}
