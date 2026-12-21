import { MenuRule } from "@/sdk/Menu";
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

function updateLink(issue: RoadmapItem) {
  const shipped = issue.status === "Shipped";
  return (
    <a
      key={issue.number}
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

export function FactoryUpdates({ updates }: { updates: RoadmapItem[] }) {
  if (!updates.length) return null;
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
