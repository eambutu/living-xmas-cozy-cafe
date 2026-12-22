"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { useGitHubAuth } from "./githubAuth";
import { getSubmittedIssues, useGithubHandle, useSubmittedIssues } from "./submitIdea";
import { useBookmarkedIssues } from "./useBookmarkedIssues";
import { useWorldFeed } from "./useWorldFeed";
import type { Change, RegressionAlert, RoadmapItem, WorldFeed } from "./worldFeed";

export const FACTORY_SEEN_KEY = "cozy-cafe:factory-seen:v1";
export const FACTORY_TOAST_SEEN_KEY = "cozy-cafe:factory-toast-seen:v1";
export const NEEDS_ATTENTION_LABEL = /^(question|status:needs-input|status:needs-info|status:blocked)$/i;

export type SeenMap = Record<string, string>;
export type FactoryNotificationKind = "completed" | "declined" | "needs_attention" | "pr_regression";

export interface IssueFactoryNotification {
  issue: RoadmapItem;
  pull?: undefined;
  regressionAlert?: undefined;
  kind: Exclude<FactoryNotificationKind, "pr_regression">;
  version: string;
  transitionKey: string;
  mergedPull?: Change;
}

export interface RegressionFactoryNotification {
  issue?: RoadmapItem;
  pull: Change;
  regressionAlert: RegressionAlert;
  kind: "pr_regression";
  version: string;
  transitionKey: string;
  mergedPull?: undefined;
}

export type FactoryNotification = IssueFactoryNotification | RegressionFactoryNotification;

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
  return `${issue.number}:${issue.status === "Declined" ? "declined" : issue.state}`;
}

export function issueSeenVersion(issue: RoadmapItem): string {
  // A new closure or delayed explanation matters; unrelated edits do not.
  if (issue.status === "Declined") return `${issue.closedAt ?? "0"}:${issue.triageNote ? "2" : "1"}`;
  return maxIso(issue.updatedAt, issue.attentionQuestion?.updatedAt);
}

export function isIssueViewed(seen: SeenMap, issue: RoadmapItem): boolean {
  const recorded = seen[issueSeenKey(issue)];
  return recorded !== undefined && recorded >= issueSeenVersion(issue);
}

function issueTransition(issue: RoadmapItem) {
  if (issue.status === "Declined") return { transitionKey: issueSeenKey(issue), version: issueSeenVersion(issue) };
  if (issue.state === "closed") return { transitionKey: `${issue.number}:completed`, version: "1" };
  return { transitionKey: `${issue.number}:needs_attention`, version: issue.attentionQuestion?.updatedAt ?? "0" };
}

export function notificationSeenKey(notification: FactoryNotification): string {
  return notification.kind === "pr_regression"
    ? notification.transitionKey
    : issueSeenKey(notification.issue);
}

export function notificationSeenVersion(notification: FactoryNotification): string {
  return notification.kind === "pr_regression"
    ? notification.version
    : issueSeenVersion(notification.issue);
}

export function isNotificationViewed(seen: SeenMap, notification: FactoryNotification): boolean {
  const recorded = seen[notificationSeenKey(notification)];
  return recorded !== undefined && recorded >= notificationSeenVersion(notification);
}

export function isNotificationDismissed(toastSeen: SeenMap, notification: FactoryNotification): boolean {
  const recorded = toastSeen[notification.transitionKey];
  return recorded !== undefined && recorded >= notification.version;
}

// Closed ideas, explicit requests for guest input, and PR regression alerts
// affecting a contributor's recent work trigger notifications — never a blocked
// build, failed CI check, or sample roadmap entry.
export function detectFactoryNotifications(
  feed: WorldFeed,
  saved: number[],
  viewerHandle = "",
): FactoryNotification[] {
  const normalizedHandle = viewerHandle.trim().toLowerCase();
  if (!saved.length && !normalizedHandle) return [];
  const mine = new Set(saved);
  const issueByNumber = new Map<number, RoadmapItem>();
  if (!feed.sampleIssues) {
    for (const issue of feed.issues) issueByNumber.set(issue.number, issue);
  }

  const prRegressions: RegressionFactoryNotification[] = [];
  if (!feed.samplePulls) {
    for (const pull of feed.pulls) {
      if (pull.state !== "open" || pull.merged || pull.draft || !pull.regressionAlert) continue;
      const alert = pull.regressionAlert;
      const matchedIssueNumber = alert.affectedIssues.find(id => mine.has(id));
      const matchedHandle = Boolean(
        normalizedHandle
        && alert.affectedContributors.some(handle => handle.toLowerCase() === normalizedHandle),
      );
      if (matchedIssueNumber === undefined && !matchedHandle) continue;
      const linkedIssue = matchedIssueNumber !== undefined ? issueByNumber.get(matchedIssueNumber) : undefined;
      prRegressions.push({
        kind: "pr_regression",
        pull,
        regressionAlert: alert,
        ...(linkedIssue ? { issue: linkedIssue } : {}),
        version: alert.updatedAt,
        transitionKey: `pr:${pull.number}:regression`,
      });
    }
  }

  const needsAttention: IssueFactoryNotification[] = [];
  const closed: IssueFactoryNotification[] = [];
  if (!feed.sampleIssues && saved.length > 0) {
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

    for (const issue of feed.issues) {
      if (!mine.has(issue.number)) continue;
      if (issue.state === "closed" && (issue.status === "Shipped" || issue.status === "Declined")) {
        const kind = issue.status === "Declined" ? "declined" : "completed";
        const mergedPull = kind === "completed" ? mergedPullByIssue.get(issue.number) : undefined;
        closed.push({
          issue,
          kind,
          ...issueTransition(issue),
          ...(mergedPull ? { mergedPull } : {}),
        });
      } else if (
        issue.state === "open"
        && (issue.labels.some(label => NEEDS_ATTENTION_LABEL.test(label)) || Boolean(issue.attentionQuestion))
      ) {
        needsAttention.push({
          issue,
          kind: "needs_attention",
          ...issueTransition(issue),
        });
      }
    }
  }

  return [...prRegressions, ...needsAttention, ...closed];
}

export function pendingToastNotifications(
  notifications: FactoryNotification[],
  menuSeen: SeenMap,
  toastSeen: SeenMap,
): FactoryNotification[] {
  return notifications.filter(
    notification => !isNotificationViewed(menuSeen, notification) && !isNotificationDismissed(toastSeen, notification),
  );
}

async function persistEntry(storageKey: string, entryKey: string, version: string, listeners: Set<() => void>) {
  function save() {
    const latest = readSeenMap(storageKey);
    if (latest[entryKey] !== undefined && latest[entryKey] >= version) return;
    // Keep one timestamp per notification kind for each bookmarked issue plus recent PR alerts.
    const saved = new Set(getSubmittedIssues());
    const prKeys: [string, string][] = [];
    for (const [id, value] of Object.entries(latest)) {
      if (id.startsWith("pr:")) {
        prKeys.push([id, value]);
      } else if (!saved.has(Number(id.split(":")[0]))) {
        delete latest[id];
      }
    }
    if (prKeys.length > 50) {
      prKeys.sort((a, b) => b[1].localeCompare(a[1]));
      for (const [staleKey] of prKeys.slice(50)) delete latest[staleKey];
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
  const { user, loading } = useGitHubAuth();
  const savedHandle = useGithubHandle();
  const viewerHandle = loading ? "" : user?.login ?? savedHandle;
  const feed = useWorldFeed(saved.length > 0 || Boolean(viewerHandle));
  const { resolved } = useBookmarkedIssues(feed, saved, undefined, true);
  const notifications = useMemo(
    () => {
      // Older declines can fall outside the feed window. Never toast cached Shipped snapshots.
      const older = resolved.filter(issue => issue.status === "Declined");
      return detectFactoryNotifications({ ...feed, issues: [...feed.issues, ...older] }, saved, viewerHandle);
    },
    [feed, resolved, saved, viewerHandle],
  );
  const updates = useMemo(
    () => notifications.filter((item): item is IssueFactoryNotification => item.kind !== "pr_regression").map(item => item.issue),
    [notifications],
  );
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
    const { transitionKey: toastKey, version: toastVersion } = issueTransition(issue);
    await persistEntry(FACTORY_TOAST_SEEN_KEY, toastKey, toastVersion, toastListeners);
    setToastSeen(current => (
      current[toastKey] !== undefined && current[toastKey] >= toastVersion
        ? current
        : { ...current, [toastKey]: toastVersion }
    ));
  }, []);

  const markNotificationSeen = useCallback(async (notification: FactoryNotification) => {
    if (notification.kind !== "pr_regression") {
      await markSeen(notification.issue);
      return;
    }
    const key = notificationSeenKey(notification);
    const version = notificationSeenVersion(notification);
    await persistEntry(FACTORY_SEEN_KEY, key, version, seenListeners);
    setSeen(current => (isNotificationViewed(current, notification) ? current : { ...current, [key]: version }));
    await persistEntry(FACTORY_TOAST_SEEN_KEY, notification.transitionKey, notification.version, toastListeners);
    setToastSeen(current => (
      isNotificationDismissed(current, notification)
        ? current
        : { ...current, [notification.transitionKey]: notification.version }
    ));
  }, [markSeen]);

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
    await markNotificationSeen(notification);
  }, [dismissToast, markNotificationSeen]);

  const unreadCount = useMemo(
    () => notifications.filter(item => !isNotificationViewed(seen, item)).length,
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
    markNotificationSeen,
    dismissToast,
    acknowledgeNotification,
  };
}
