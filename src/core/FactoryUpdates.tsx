import { useCallback, useEffect, useRef, useState } from "react";
import { MenuRule } from "@/sdk/Menu";
import { useSubmittedIssues } from "@/sdk/submitIdea";
import { useWorldFeed } from "@/sdk/useWorldFeed";
import { repoUrl, type RoadmapItem, type WorldFeed } from "@/sdk/worldFeed";

// Only an explicit request for information needs the guest, not a blocked build or a failed check.
export function ideaUpdates(feed: WorldFeed, saved: number[]) {
  if (feed.sampleIssues || !saved.length) return [];
  const mine = new Set(saved);
  const questions: RoadmapItem[] = [];
  const shipped: RoadmapItem[] = [];
  for (const issue of feed.issues) {
    if (!mine.has(issue.number)) continue;
    if (issue.state === "closed" && issue.status === "Shipped") shipped.push(issue);
    else if (issue.state === "open" && issue.labels.some(label => /^(question|status:needs-input)$/i.test(label))) {
      questions.push(issue);
    }
  }
  return [...questions, ...shipped];
}

const seenKey = "cozy-cafe:factory-seen:v1";

function readSeen(): Set<string> {
  try {
    const keys: unknown = JSON.parse(localStorage.getItem(seenKey) ?? "[]");
    if (Array.isArray(keys)) return new Set(keys.filter(key => typeof key === "string"));
  } catch {
    // Ignore unavailable or malformed browser storage.
  }
  return new Set();
}

function updateKey(issue: RoadmapItem) {
  return `${issue.number}:${issue.state}:${issue.updatedAt}`;
}

export function useFactoryUpdates() {
  const saved = useSubmittedIssues();
  const updates = ideaUpdates(useWorldFeed(saved.length > 0), saved);
  const [seen, setSeen] = useState(readSeen);

  useEffect(() => {
    function sync(event: StorageEvent) {
      if (event.key === seenKey || event.key === null) setSeen(readSeen());
    }
    window.addEventListener("storage", sync);
    return () => window.removeEventListener("storage", sync);
  }, []);

  const markSeen = useCallback((key: string) => {
    setSeen(current => current.has(key) ? current : new Set(current).add(key));
    try {
      const keys = readSeen().add(key);
      localStorage.setItem(seenKey, JSON.stringify([...keys].slice(-200)));
    } catch {
      // The badge still clears for this visit.
    }
  }, []);

  const unreadCount = updates.filter(issue => !seen.has(updateKey(issue))).length;
  return { updates, seen, markSeen, unreadCount };
}

function UpdateLink({ issue, onView }: { issue: RoadmapItem; onView?: (key: string) => void }) {
  const shipped = issue.status === "Shipped";
  const link = useRef<HTMLAnchorElement>(null);
  const key = updateKey(issue);

  useEffect(() => {
    const node = link.current;
    if (!node || !onView || !window.IntersectionObserver) return;
    const root = node.closest(".menu-sheet");
    const header = root?.querySelector(".menu-masthead");
    let observer: IntersectionObserver | undefined;
    const watch = () => {
      observer?.disconnect();
      if (document.hidden) return;
      // The sticky masthead covers the top of the menu's scroll area.
      const inset = header?.getBoundingClientRect().height ?? 0;
      observer = new IntersectionObserver(entries => {
        if (!document.hidden && entries.some(entry => entry.intersectionRatio >= 0.5)) onView(key);
      }, { root, rootMargin: `-${inset}px 0px 0px`, threshold: 0.5 });
      observer.observe(node);
    };
    const resize = new ResizeObserver(watch);
    if (header) resize.observe(header);
    else watch();
    document.addEventListener("visibilitychange", watch);
    return () => {
      resize.disconnect();
      observer?.disconnect();
      document.removeEventListener("visibilitychange", watch);
    };
  }, [key, onView]);

  return (
    <a
      ref={link}
      onClick={() => onView?.(key)}
      onFocus={() => onView?.(key)}
      href={repoUrl + "/issues/" + issue.number}
      target="_blank"
      rel="noopener noreferrer"
      className="menu-row justify-between hover:bg-[#bd8d361c]"
    >
      <span className="min-w-0">
        <span className={shipped ? "font-bold text-[var(--pine)]" : "font-bold text-[var(--berry)]"}>
          {shipped ? "Shipped" : "Needs your input"}
        </span>
        <span className="menu-note ml-2">#{issue.number}</span>
        <span className="line-clamp-2">{issue.title.replace(/^Visitor idea \([^)]+\) — /, "")}</span>
      </span>
      <span aria-hidden="true" className="text-lg text-[var(--cocoa)]">↗</span>
      <span className="sr-only">Open on GitHub in a new tab</span>
    </a>
  );
}

export function FactoryUpdates({ updates: all, seen, markSeen }: ReturnType<typeof useFactoryUpdates>) {
  // Keep links in place until the menu closes, including the one being read.
  const [seenOnOpen] = useState(seen);
  const updates = all.filter(issue => !seenOnOpen.has(updateKey(issue)));
  if (!updates.length) return null;
  const updateLink = (issue: RoadmapItem) => (
    <UpdateLink key={issue.number} issue={issue} onView={seen.has(updateKey(issue)) ? undefined : markSeen} />
  );
  return (
    <section aria-label="Factory updates" className="mb-2 border-b border-[var(--hairline)] pb-1">
      <MenuRule>Factory updates</MenuRule>
      <p className="menu-note">Ideas saved in this browser · Opens GitHub</p>
      {updates.slice(0, 2).map(updateLink)}
      {updates.length > 2 && (
        <details>
          <summary className="cursor-pointer py-3 font-semibold text-[var(--pine)]">
            {updates.length - 2} more
          </summary>
          {updates.slice(2).map(updateLink)}
        </details>
      )}
    </section>
  );
}
