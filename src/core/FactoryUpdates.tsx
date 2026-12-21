import { useCallback, useEffect, useRef, useState } from "react";
import { MenuRule } from "@/sdk/Menu";
import { getSubmittedIssues, useSubmittedIssues } from "@/sdk/submitIdea";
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
type Seen = Record<string, string>;

function readSeen(): Seen {
  try {
    const data: unknown = JSON.parse(localStorage.getItem(seenKey) ?? "{}");
    if (data && typeof data === "object" && !Array.isArray(data)) {
      return Object.fromEntries(Object.entries(data).filter(([, value]) => typeof value === "string"));
    }
  } catch {
    // Ignore unavailable or malformed browser storage.
  }
  return {};
}

function updateKey(issue: RoadmapItem) {
  return `${issue.number}:${issue.state}`;
}

function viewed(seen: Seen, issue: RoadmapItem) {
  return seen[updateKey(issue)] >= issue.updatedAt;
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

  const markSeen = useCallback(async (issue: RoadmapItem) => {
    const key = updateKey(issue);
    function save() {
      const latest = readSeen();
      if (viewed(latest, issue)) return;
      // Keep one timestamp per notification kind for each of the 100 bookmarks.
      const saved = new Set(getSubmittedIssues());
      for (const id of Object.keys(latest)) {
        if (!saved.has(Number(id.split(":")[0]))) delete latest[id];
      }
      latest[key] = issue.updatedAt;
      localStorage.setItem(seenKey, JSON.stringify(latest));
    }
    try {
      if (navigator.locks) await navigator.locks.request(seenKey, save);
      else save();
    } catch {
      // The badge still clears for this visit.
    }
    setSeen(current => viewed(current, issue) ? current : { ...current, [key]: issue.updatedAt });
  }, []);

  const unreadCount = updates.filter(issue => !viewed(seen, issue)).length;
  return { updates, seen, markSeen, unreadCount };
}

function UpdateLink({ issue, onView }: { issue: RoadmapItem; onView?: (issue: RoadmapItem) => void }) {
  const shipped = issue.status === "Shipped";
  const link = useRef<HTMLAnchorElement>(null);

  useEffect(() => {
    const node = link.current;
    if (!node || !onView || !window.IntersectionObserver) return;
    const root = node.closest(".menu-sheet");
    const header = root?.querySelector(".menu-masthead");
    // Use the viewport so the HUD can clip the menu on short, stacked screens.
    const observer = new IntersectionObserver(entries => {
      const entry = entries[entries.length - 1];
      if (document.hidden || !entry.isIntersecting) return;
      const { intersectionRect: visible, boundingClientRect: row } = entry;
      const top = Math.max(visible.top, header?.getBoundingClientRect().bottom ?? 0);
      if (row.height && (visible.bottom - top) * visible.width >= row.height * row.width / 2) onView(issue);
    }, { threshold: 0.5 });

    // Scrolling behind the sticky masthead need not change the intersection ratio.
    const watch = (event?: Event) => {
      if (event?.target instanceof Element && !event.target.contains(node)) return;
      observer.disconnect();
      if (!document.hidden) observer.observe(node);
    };
    const resize = new ResizeObserver(() => watch());
    if (header) resize.observe(header);
    watch();
    document.addEventListener("scroll", watch, true);
    document.addEventListener("visibilitychange", watch);
    return () => {
      resize.disconnect();
      observer.disconnect();
      document.removeEventListener("scroll", watch, true);
      document.removeEventListener("visibilitychange", watch);
    };
  }, [issue, onView]);

  return (
    <a
      ref={link}
      onClick={() => onView?.(issue)}
      onFocus={() => onView?.(issue)}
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
  const updates = all.filter(issue => !viewed(seenOnOpen, issue));
  if (!updates.length) return null;
  const updateLink = (issue: RoadmapItem) => (
    <UpdateLink key={issue.number} issue={issue} onView={viewed(seen, issue) ? undefined : markSeen} />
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
