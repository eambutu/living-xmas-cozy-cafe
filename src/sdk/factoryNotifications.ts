"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { getSubmittedIssues, useSubmittedIssues } from "./submitIdea";
import { useWorldFeed } from "./useWorldFeed";
import type { Change, RoadmapItem, WorldFeed } from "./worldFeed";

export const FACTORY_SEEN_KEY = "cozy-cafe:factory-seen:v1";
export const FACTORY_TOAST_SEEN_KEY = "cozy-cafe:factory-toast-seen:v1";
export const NEEDS_ATTENTION_LABEL = /^(question|status:needs-input|status:needs-info|status:blocked)$/i;

export type SeenMap = Record<string, string>;
export type FactoryNotificationKind = "completed" | "needs_attention";

export interface FactoryNotification {
  issue: RoadmapItem;
  kind: FactoryNotificationKind;
  version: string;
  transitionKey: string;
  mergedPull?: Change;
}

const seenListeners = new Set<() => void>();
const toastListeners = new Set<() => void>();

function notifyListeners(set: Set<() => void>) {
  set.forEach(listener => listener());
}

function readSeenMap(storageKey: string): SeenMap {
  try {
    const data: unknown = JSON.parse(localStorage.getItem(storageKey) ?? "{}");
    if (data && typeof data === "object" && !Array.isArray(data)) {
      return Object.fromEntries(Object.entries(data).filter(([, value]) => typeof value === "string"));
    }
  } catch {
    // Ignore unavailable or malformed browser storage.
  }
  return {};
}

function maxIso(a = "", b = ""): string {
  return b > a ? b : a;
}

export function cleanIdeaTitle(title: string): string {
  return title.replace(/^Visitor idea \([^)]+\) — /, "");
}

export function issueSeenKey(issue: RoadmapItem): string {
  return `${issue.number}:${issue.state}`;
}

export function issueSeenVersion(issue: RoadmapItem): string {
  return maxIso(issue.updatedAt, issue.attentionQuestion?.updatedAt);
}

export function isIssueViewed(seen: SeenMap, issue: RoadmapItem): boolean {
  const recorded = seen[issueSeenKey(issue)];
  return recorded !== undefined && recorded >= issueSeenVersion(issue);
}

export function isNotificationDismissed(toastSeen: SeenMap, notification: FactoryNotification): boolean {
  const recorded = toastSeen[notification.transitionKey];
  return recorded !== undefined && recorded >= notification.version;
}

// Only shipped ideas and explicit requests for guest input trigger notifications,
// never a blocked build, failed CI check, or sample roadmap entry.
export function detectFactoryNotifications(feed: WorldFeed, saved: number[]): FactoryNotification[] {
  if (feed.sampleIssues || !saved.length) return [];
  const mine = new Set(saved);
  const mergedPullByIssue = new Map<number, Change>();
  if (!feed.samplePulls) {
    for (const pull of feed.pulls) {
      if (!pull.merged || !pull.linkedIssues?.length) continue;
      for (const issueNumber of pull.linkedIssues) {
        if (!mine.has(issueNumber)) continue;
        const existing = mergedPullByIssue.get(issueNumber);
        if (!existing || pull.updatedAt > existing.updatedAt) {
          mergedPullByIssue.set(issueNumber, pull);
        }
      }
    }
  }

  const needsAttention: FactoryNotification[] = [];
  const completed: FactoryNotification[] = [];
  for (const issue of feed.issues) {
    if (!mine.has(issue.number)) continue;
    const mergedPull = mergedPullByIssue.get(issue.number);
    if ((issue.state === "closed" && issue.status === "Shipped") || mergedPull) {
      completed.push({
        issue,
        kind: "completed",
        version: maxIso(issue.updatedAt, mergedPull?.updatedAt),
        transitionKey: `${issue.number}:completed`,
        ...(mergedPull ? { mergedPull } : {}),
      });
    } else if (
      issue.state === "open"
      && (issue.labels.some(label => NEEDS_ATTENTION_LABEL.test(label)) || Boolean(issue.attentionQuestion))
    ) {
      needsAttention.push({
        issue,
        kind: "needs_attention",
        version: maxIso(issue.updatedAt, issue.attentionQuestion?.updatedAt),
        transitionKey: `${issue.number}:needs_attention`,
      });
    }
  }
  return [...needsAttention, ...completed];
}

export function pendingToastNotifications(
  notifications: FactoryNotification[],
  menuSeen: SeenMap,
  toastSeen: SeenMap,
): FactoryNotification[] {
  return notifications.filter(
    notification => !isIssueViewed(menuSeen, notification.issue) && !isNotificationDismissed(toastSeen, notification),
  );
}

async function persistEntry(storageKey: string, entryKey: string, version: string, listeners: Set<() => void>) {
  function save() {
    const latest = readSeenMap(storageKey);
    if (latest[entryKey] !== undefined && latest[entryKey] >= version) return;
    // Keep one timestamp per notification kind for each of the 100 bookmarks.
    const saved = new Set(getSubmittedIssues());
    for (const id of Object.keys(latest)) {
      if (!saved.has(Number(id.split(":")[0]))) delete latest[id];
    }
    latest[entryKey] = version;
    localStorage.setItem(storageKey, JSON.stringify(latest));
  }
  try {
    if (navigator.locks) await navigator.locks.request(storageKey, save);
    else save();
  } catch {
    // Keep local state updated for this visit even if storage is restricted.
  }
  notifyListeners(listeners);
}

export function useFactoryNotifications() {
  const saved = useSubmittedIssues();
  const feed = useWorldFeed(saved.length > 0);
  const notifications = useMemo(() => detectFactoryNotifications(feed, saved), [feed, saved]);
  const updates = useMemo(() => notifications.map(item => item.issue), [notifications]);
  const [seen, setSeen] = useState<SeenMap>(() => readSeenMap(FACTORY_SEEN_KEY));
  const [toastSeen, setToastSeen] = useState<SeenMap>(() => readSeenMap(FACTORY_TOAST_SEEN_KEY));

  useEffect(() => {
    const syncSeen = () => setSeen(readSeenMap(FACTORY_SEEN_KEY));
    const syncToast = () => setToastSeen(readSeenMap(FACTORY_TOAST_SEEN_KEY));
    seenListeners.add(syncSeen);
    toastListeners.add(syncToast);
    function onStorage(event: StorageEvent) {
      if (event.key === FACTORY_SEEN_KEY || event.key === null) syncSeen();
      if (event.key === FACTORY_TOAST_SEEN_KEY || event.key === null) syncToast();
    }
    window.addEventListener("storage", onStorage);
    return () => {
      seenListeners.delete(syncSeen);
      toastListeners.delete(syncToast);
      window.removeEventListener("storage", onStorage);
    };
  }, []);

  const markSeen = useCallback(async (issue: RoadmapItem) => {
    const key = issueSeenKey(issue);
    const version = issueSeenVersion(issue);
    await persistEntry(FACTORY_SEEN_KEY, key, version, seenListeners);
    setSeen(current => (isIssueViewed(current, issue) ? current : { ...current, [key]: version }));
    const match = notifications.find(item => item.issue.number === issue.number);
    const toastKey = match?.transitionKey ?? (issue.state === "closed" ? `${issue.number}:completed` : `${issue.number}:needs_attention`);
    const toastVersion = match?.version ?? version;
    await persistEntry(FACTORY_TOAST_SEEN_KEY, toastKey, toastVersion, toastListeners);
    setToastSeen(current => (
      current[toastKey] !== undefined && current[toastKey] >= toastVersion
        ? current
        : { ...current, [toastKey]: toastVersion }
    ));
  }, [notifications]);

  const dismissToast = useCallback(async (notification: FactoryNotification) => {
    await persistEntry(FACTORY_TOAST_SEEN_KEY, notification.transitionKey, notification.version, toastListeners);
    setToastSeen(current => (
      isNotificationDismissed(current, notification)
        ? current
        : { ...current, [notification.transitionKey]: notification.version }
    ));
  }, []);

  const acknowledgeNotification = useCallback(async (notification: FactoryNotification) => {
    await dismissToast(notification);
    await markSeen(notification.issue);
  }, [dismissToast, markSeen]);

  const unreadCount = useMemo(
    () => notifications.filter(item => !isIssueViewed(seen, item.issue)).length,
    [notifications, seen],
  );
  const pendingToasts = useMemo(
    () => pendingToastNotifications(notifications, seen, toastSeen),
    [notifications, seen, toastSeen],
  );

  return {
    notifications,
    updates,
    seen,
    toastSeen,
    unreadCount,
    pendingToasts,
    markSeen,
    dismissToast,
    acknowledgeNotification,
  };
}
