import { cleanIdeaTitle, MenuRule, type Change, type RoadmapItem } from "@sdk";
import type { Feed } from "./factory";
import { attentionItems, triageSummary } from "./triage";

function IssueRow({ issue, reasons }: { issue: Change | RoadmapItem; reasons?: string[] }) {
  const note = "area" in issue ? issue.triageNote ?? issue.attentionQuestion : undefined;
  const alert = !("area" in issue) ? issue.regressionAlert : undefined;
  return (
    <a className="menu-row" href={issue.url} target="_blank" rel="noopener noreferrer">
      <span className="min-w-0">
        <span className="mr-2 font-mono text-xs text-[var(--berry)]">#{issue.number}</span>
        <strong>{cleanIdeaTitle(issue.title)}</strong>
        {reasons && <span className="mt-1 block text-xs font-semibold text-[var(--berry)]">{reasons.join(" · ")}</span>}
        {note ? <span className="menu-note mt-1 block">{note.author}: {note.snippet}</span>
          : alert ? <span className="menu-note mt-1 block">{alert.summary}</span>
          : !reasons && <span className="menu-aside block">No public note in this feed.</span>}
      </span>
      <span className="ml-auto" aria-hidden="true">↗</span>
    </a>
  );
}

export function TriagePanel({
  feed,
  attention,
  items: precomputed,
}: {
  feed: Feed;
  attention: boolean;
  items?: ReturnType<typeof attentionItems>;
}) {
  if (attention) {
    const items = precomputed ?? attentionItems(feed);
    const live = !feed.sampleIssues || !feed.samplePulls;
    return (
      <>
        <MenuRule>{live ? `Needs human attention · ${items.length}` : "Needs human attention"}</MenuRule>
        <p className="menu-note">Items waiting on a human decision, input, or hold. Agent-handled triage, builds, and CI fixes stay out of this list.</p>
        {feed.sampleIssues && <p className="menu-aside">Live issue data is unavailable.</p>}
        {items.length ? items.map(({ issue, reasons }) => <IssueRow key={issue.number} issue={issue} reasons={reasons} />)
          : !feed.sampleIssues && <p className="menu-aside">Nothing waiting on a human in this feed.</p>}
      </>
    );
  }
  if (feed.sampleIssues) return <p className="menu-aside mt-4">Live issue data is unavailable.</p>;
  const groups = triageSummary(feed);
  return (
    <>
      <MenuRule>Product triage</MenuRule>
      <p className="menu-note">Recent ideas by public status, with the latest available bot or maintainer note. Counts cover this feed only.</p>
      <div className="factory-health-columns">
        {Object.entries(groups).map(([name, issues]) => (
          <section key={name} className="min-w-0">
            <MenuRule>{name} · {issues.length}</MenuRule>
            {issues.length ? issues.slice(0, 3).map(issue => <IssueRow key={issue.number} issue={issue} />)
              : <p className="menu-aside">None in this feed.</p>}
            {issues.length > 3 && (
              <details>
                <summary className="cursor-pointer menu-note">Show {issues.length - 3} more</summary>
                {issues.slice(3).map(issue => <IssueRow key={issue.number} issue={issue} />)}
              </details>
            )}
          </section>
        ))}
      </div>
    </>
  );
}
