import { useSyncExternalStore } from "react";
import type { FactoryNetwork } from "@sdk";
import type { Stage } from "./factory";

// Remember the guest's menu view between visits, independently of the TV.
export const feedTabs = ["Group by stage", "Sort by recent activity", "Agent network"] as const;
export type FeedTab = typeof feedTabs[number];

let selected: FeedTab = feedTabs[0];
const listeners = new Set<() => void>();

export function subscribeFeedTab(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

export function getFeedTab(): FeedTab {
  return selected;
}

export function selectFeedTab(tab: FeedTab) {
  selected = tab;
  listeners.forEach(update => update());
}

export function useFeedTab() {
  return useSyncExternalStore(subscribeFeedTab, getFeedTab, () => feedTabs[0]);
}

export function parseReceiptIssue(section?: string): number {
  const receipt = section?.startsWith("#") ? Number(section.slice(1)) : 0;
  return Number.isSafeInteger(receipt) && receipt > 0 ? receipt : 0;
}

export function initialContributorSelection(section?: string, issue = 0) {
  return {
    value: section === "mine" || section === "my-tasks" || issue > 0 ? "mine" : "all",
    label: "",
  };
}

// A receipt or My Tasks shortcut must still open the task list.
export function resolveVisibleTab(remembered: FeedTab, useShortcut: boolean): FeedTab {
  return useShortcut && remembered === feedTabs[2] ? feedTabs[0] : remembered;
}

export function networkMatches(
  network: FactoryNetwork | null | undefined,
  options: {
    contributor: string;
    mine: boolean;
    person?: string;
    githubLogin?: string;
    saved: readonly number[];
  },
): Set<number> {
  const matches = new Set<number>();
  if (options.contributor === "all") return matches;
  const author = options.githubLogin ? "github:" + options.githubLogin.toLowerCase() : undefined;
  for (const node of network?.nodes ?? []) {
    const personal = Boolean(author && node.author === author) || (node.kind === "issue" && options.saved.includes(node.number));
    if (options.mine ? personal : node.human === options.person) matches.add(node.number);
  }
  return matches;
}

export function searchStatusText(options: {
  hasQuery: boolean;
  focus?: Stage;
  totalVisible: number;
  totalAcrossStages: number;
}): string {
  if (!options.hasQuery) return "";
  if (options.focus && options.totalAcrossStages !== options.totalVisible) {
    return `${options.totalVisible} in ${options.focus} · ${options.totalAcrossStages} total`;
  }
  return `${options.totalVisible} matching ${options.totalVisible === 1 ? "task" : "tasks"}`;
}
