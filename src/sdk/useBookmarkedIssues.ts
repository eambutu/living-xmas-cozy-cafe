"use client";

import { useEffect, useMemo, useSyncExternalStore } from "react";
import { areas, repoUrl, type RoadmapItem, type WorldFeed } from "./worldFeed";

// v1 could cache a closed duplicate as Shipped; re-resolve those bookmarks once.
export const bookmarkSnapshotKey = "cozy-cafe:bookmark-snapshots:v2";
const MAX_SNAPSHOTS = 100;
const MAX_LOOKUP_IDS = 25;
const LOOKUP_TTL_MS = 60_000;
const validAreas = new Set<string>(areas);

export interface BookmarkSnapshot {
  number: number;
  title: string;
  state: "closed";
  status: "Shipped";
  area: RoadmapItem["area"];
  url: string;
  updatedAt: string;
  author: string;
  hideAuthor: boolean;
  requester?: string;
}

const snapshotListeners = new Set<() => void>();

function readRawSnapshots(): string | null {
  try {
    return localStorage.getItem(bookmarkSnapshotKey);
  } catch {
    return null;
  }
}

function subscribeSnapshots(notify: () => void) {
  snapshotListeners.add(notify);
  function onStorage(event: StorageEvent) {
    if (event.key === bookmarkSnapshotKey || event.key === null) notify();
  }
  window.addEventListener("storage", onStorage);
  return () => {
    snapshotListeners.delete(notify);
    window.removeEventListener("storage", onStorage);
  };
}

function record(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value);
}

export function parseBookmarkSnapshots(raw: string | null): Map<number, RoadmapItem> {
  const result = new Map<number, RoadmapItem>();
  if (!raw) return result;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!record(parsed)) return result;
    for (const [key, value] of Object.entries(parsed)) {
      if (result.size >= MAX_SNAPSHOTS) break;
      if (!record(value)) continue;
      const num = value.number;
      if (typeof num !== "number" || !Number.isSafeInteger(num) || num <= 0 || String(num) !== key) continue;
      if (value.state !== "closed" || value.status !== "Shipped") continue;
      const title = typeof value.title === "string" ? value.title.trim().slice(0, 256) : "";
      const area = typeof value.area === "string" && validAreas.has(value.area) ? (value.area as RoadmapItem["area"]) : null;
      const updatedAt = typeof value.updatedAt === "string" && value.updatedAt.length <= 40 ? value.updatedAt : "";
      const author = typeof value.author === "string" && value.author.trim() ? value.author.trim().slice(0, 64) : "ghost";
      const canonicalUrl = repoUrl + "/issues/" + num;
      if (!title || !area || (typeof value.url === "string" && value.url !== canonicalUrl)) continue;
      const requester = typeof value.requester === "string" && value.requester.trim()
        ? value.requester.trim().slice(0, 160)
        : undefined;
      result.set(num, {
        number: num,
        title,
        state: "closed",
        merged: false,
        status: "Shipped",
        area,
        url: canonicalUrl,
        updatedAt,
        author,
        // Older snapshots have no screening result. Keep the task, not the fallback credit.
        ...(value.hideAuthor !== false ? { hideAuthor: true } : {}),
        labels: [],
        dependsOn: [],
        ...(requester ? { requester } : {}),
      });
    }
  } catch {
    // Ignore malformed browser storage.
  }
  return result;
}

function toSnapshot(item: RoadmapItem): BookmarkSnapshot {
  return {
    number: item.number,
    title: item.title,
    state: "closed",
    status: "Shipped",
    area: item.area,
    url: repoUrl + "/issues/" + item.number,
    updatedAt: item.updatedAt,
    author: item.author,
    hideAuthor: !!item.hideAuthor,
    ...(item.requester ? { requester: item.requester } : {}),
  };
}

function snapshotsEqual(existing: RoadmapItem | undefined, next: RoadmapItem): boolean {
  return !!existing
    && existing.title === next.title
    && existing.area === next.area
    && existing.updatedAt === next.updatedAt
    && existing.author === next.author
    && existing.hideAuthor === next.hideAuthor
    && existing.requester === next.requester;
}

function syncSnapshots(
  shipped: RoadmapItem[],
  reopened: number[],
  savedSet: Set<number>,
) {
  function write() {
    const current = parseBookmarkSnapshots(readRawSnapshots());
    let changed = false;

    for (const id of [...current.keys()]) {
      if (!savedSet.has(id)) {
        current.delete(id);
        changed = true;
      }
    }
    for (const id of reopened) {
      if (current.delete(id)) changed = true;
    }
    for (const item of shipped) {
      if (!savedSet.has(item.number) || item.state !== "closed" || item.status !== "Shipped") continue;
      const existing = current.get(item.number);
      if (existing && existing.updatedAt > item.updatedAt) continue;
      if (!snapshotsEqual(existing, item)) {
        current.set(item.number, item);
        changed = true;
      }
    }
    if (!changed) return false;

    const payload: Record<string, BookmarkSnapshot> = {};
    let count = 0;
    for (const [id, item] of current) {
      if (count >= MAX_SNAPSHOTS) break;
      payload[String(id)] = toSnapshot(item);
      count++;
    }
    if (count === 0) localStorage.removeItem(bookmarkSnapshotKey);
    else localStorage.setItem(bookmarkSnapshotKey, JSON.stringify(payload));
    return true;
  }

  try {
    const didChange = write();
    if (didChange) snapshotListeners.forEach(notify => notify());
  } catch {
    // Ignore storage quota or privacy restrictions.
  }
}

const lookupStore = {
  items: new Map<number, RoadmapItem>(),
  checkedUntil: new Map<number, number>(),
  backgroundUntil: new Map<number, number>(),
  inFlight: new Set<number>(),
  listeners: new Set<() => void>(),
  version: 0,
};

function notifyLookup() {
  lookupStore.version++;
  lookupStore.listeners.forEach(notify => notify());
}

function subscribeLookup(notify: () => void) {
  lookupStore.listeners.add(notify);
  return () => { lookupStore.listeners.delete(notify); };
}

async function fetchMissingIssues(ids: number[], savedSet: Set<number> | null, background: boolean) {
  const now = Date.now();
  const available = (id: number) =>
    !lookupStore.inFlight.has(id) && (lookupStore.checkedUntil.get(id) ?? 0) <= Date.now();
  const eligible = ids.filter(id => available(id) && (!background || (lookupStore.backgroundUntil.get(id) ?? 0) <= now));
  if (!eligible.length) return;

  // Coalesce notification scans without reserving their queued batches against My Tasks.
  for (const id of eligible) {
    if (background) lookupStore.backgroundUntil.set(id, now + LOOKUP_TTL_MS);
    else lookupStore.inFlight.add(id);
  }
  for (let offset = 0; offset < eligible.length; offset += MAX_LOOKUP_IDS) {
    const queued = eligible.slice(offset, offset + MAX_LOOKUP_IDS);
    const batch = background ? queued.filter(available) : queued;
    if (!batch.length) continue;
    if (background) for (const id of batch) lookupStore.inFlight.add(id);
    notifyLookup();

    let batchOk = false;
    const retryIds = new Set<number>();
    try {
      const response = await fetch(`/api/github/feed?ids=${batch.join(",")}`, {
        headers: background ? { "x-bookmark-lookup": "background" } : undefined,
        signal: AbortSignal.timeout(8000),
      });
      if (response.ok) {
        const data: unknown = await response.json();
        if (background && record(data) && Array.isArray(data.retryIds)) {
          for (const id of data.retryIds) retryIds.add(id);
        }
        batchOk = true;
        const returned = record(data) && Array.isArray(data.issues) ? (data.issues as RoadmapItem[]) : [];
        const seen = new Set<number>();
        const shipped: RoadmapItem[] = [];
        const reopened: number[] = [];
        for (const item of returned) {
          if (!item || typeof item.number !== "number" || !Number.isSafeInteger(item.number)) continue;
          seen.add(item.number);
          lookupStore.items.set(item.number, item);
          if (item.state === "closed" && item.status === "Shipped") shipped.push(item);
          else reopened.push(item.number);
        }
        for (const id of batch) {
          if (!seen.has(id) && !retryIds.has(id)) lookupStore.items.delete(id);
        }
        if (savedSet && (shipped.length || reopened.length)) {
          syncSnapshots(shipped, reopened, savedSet);
        }
      } else {
        for (const id of batch) lookupStore.items.delete(id);
      }
    } catch {
      // Clear expired open entries on failed refresh so My Tasks falls back to Status unknown.
      for (const id of batch) lookupStore.items.delete(id);
    } finally {
      const until = Date.now() + LOOKUP_TTL_MS;
      for (const id of batch) {
        lookupStore.inFlight.delete(id);
        if (!retryIds.has(id)) lookupStore.checkedUntil.set(id, until);
      }
      if (!background && !batchOk) {
        for (const id of eligible.slice(offset + MAX_LOOKUP_IDS)) lookupStore.inFlight.delete(id);
      }
      notifyLookup();
    }

    // Even after quota runs out, later batches can hit the server's cache.
    if (!batchOk) break;
  }
}

export function useBookmarkedIssues(feed: WorldFeed, saved: number[], temporaryIssue?: number, background = false) {
  const rawSnapshots = useSyncExternalStore(subscribeSnapshots, readRawSnapshots, () => null);
  const snapshots = useMemo(() => parseBookmarkSnapshots(rawSnapshots), [rawSnapshots]);
  return useIssueLookup(feed, saved, snapshots, background, temporaryIssue);
}

// Share screened, quota-limited lookups without reading or writing bookmark snapshots.
export function useScreenedIssues(feed: WorldFeed, ids: number[]) {
  return useIssueLookup(feed, ids, null, true).resolved;
}

function useIssueLookup(
  feed: WorldFeed, saved: number[], snapshots: Map<number, RoadmapItem> | null,
  background: boolean, temporaryIssue?: number,
) {
  const lookupVersion = useSyncExternalStore(subscribeLookup, () => lookupStore.version, () => 0);
  const savedKey = saved.join(",");
  // Bookmark owners also consume results fetched first by another subscriber.
  const bookmarks = snapshots !== null;
  const bookmarkVersion = bookmarks ? lookupVersion : 0;

  useEffect(() => {
    if (feed.sampleIssues) return;
    // A storage event should update readers, not write this tab's older
    // result back to the other tab. Reconcile only on feed or lookup changes.
    const savedSnapshots = bookmarks ? parseBookmarkSnapshots(readRawSnapshots()) : null;
    const savedIds = savedKey ? savedKey.split(",").map(Number) : [];
    const savedSet = new Set(savedIds);
    // A receipt can participate in live lookup without becoming a persisted snapshot.
    if (temporaryIssue !== undefined) savedSet.delete(temporaryIssue);
    const inFeed = new Map(feed.issues.map(item => [item.number, item]));

    const shipped: RoadmapItem[] = [];
    const reopened: number[] = [];
    const missing: number[] = [];
    let clearedStaleLookup = false;

    for (const id of savedIds) {
      const live = inFeed.get(id);
      if (live) {
        if (lookupStore.items.delete(id)) clearedStaleLookup = true;
        if (live.state === "closed" && live.status === "Shipped") shipped.push(live);
        else reopened.push(id);
      } else {
        const cached = (lookupStore.checkedUntil.get(id) ?? 0) > Date.now()
          ? lookupStore.items.get(id) : undefined;
        const snapshot = savedSnapshots?.get(id);
        if (cached && (!snapshot || cached.updatedAt >= snapshot.updatedAt)) {
          if (cached.state === "closed" && cached.status === "Shipped") shipped.push(cached);
          else if (snapshot) reopened.push(id);
        }
        if (!snapshot) missing.push(id);
      }
    }

    if (clearedStaleLookup) notifyLookup();
    if (bookmarks) syncSnapshots(shipped, reopened, savedSet);
    if (missing.length) {
      void fetchMissingIssues(missing, bookmarks ? savedSet : null, background);
    }
  }, [feed, savedKey, bookmarks, temporaryIssue, background, bookmarkVersion]);

  return useMemo(() => {
    void lookupVersion;
    if (feed.sampleIssues || !savedKey) {
      return { resolved: [] as RoadmapItem[], resolving: false };
    }
    const savedIds = savedKey.split(",").map(Number);
    const inFeed = new Set(feed.issues.map(item => item.number));
    const resolved: RoadmapItem[] = [];
    let resolving = false;

    for (const id of savedIds) {
      if (inFeed.has(id)) continue;
      const lookedUp = lookupStore.items.get(id);
      const snapshot = snapshots?.get(id);
      const item = snapshot && lookedUp?.status !== "Shipped" ? snapshot : (lookedUp ?? snapshot);
      if (item) resolved.push(item);
      else if (lookupStore.inFlight.has(id)) resolving = true;
    }

    return { resolved, resolving };
  }, [feed, savedKey, snapshots, lookupVersion]);
}
