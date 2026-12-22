import { useState, type ReactNode } from "react";
import { repoUrl, type Change, type RoadmapItem } from "@sdk";
import { pullLabel } from "./factory";

export function TaskSection({ name, count, description, children }: {
  name: string;
  count: number;
  description?: string;
  children: ReactNode;
}) {
  return (
    <section className="factory-section" data-stage={name} data-empty={!count}>
      <header className="factory-stage-title">
        <h3>{name} · {count}</h3>
        {description && <p className="menu-note">{description}</p>}
      </header>
      {children}
    </section>
  );
}

function GitHubLink({ kind, url, label }: { kind: "issue" | "pr"; url: string; label: string }) {
  return (
    <a data-link={kind} href={url} aria-label={label} title={label} target="_blank" rel="noopener noreferrer">
      <svg aria-hidden="true" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor"
        strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
        {kind === "issue" ? (
          <><circle cx="12" cy="12" r="9" /><circle cx="12" cy="12" r="2" fill="currentColor" /></>
        ) : (
          <>
            <circle cx="6" cy="5" r="2.5" /><circle cx="6" cy="19" r="2.5" /><circle cx="18" cy="19" r="2.5" />
            <path d="M6 7.5v9M18 16.5V9a4 4 0 0 0-4-4h-3m3-3-3 3 3 3" />
          </>
        )}
      </svg>
    </a>
  );
}

export function TaskRow({ item, title = item.title, linkedPulls, sample, stage, metadata, children }: {
  item: Change | RoadmapItem | { number: number; title: string };
  title?: string;
  linkedPulls?: Change[];
  sample?: boolean;
  stage?: string;
  metadata?: ReactNode;
  children?: ReactNode;
}) {
  const [expanded, setExpanded] = useState(false);
  const pull = "url" in item && !("area" in item);
  const issues = pull ? item.linkedIssues ?? [] : sample ? [] : [item.number];
  const prs = pull ? [item] : linkedPulls ?? [];
  const badge = "area" in item ? item.area : pull ? "Pull request" : "Status unknown";
  return (
    <article className="factory-ticket" data-stage={stage} data-expanded={expanded}>
      <button className="factory-summary" type="button" aria-expanded={expanded}
        onClick={() => setExpanded(!expanded)} title={title}>
        <strong>{title}</strong>
        <span className="factory-meta menu-note">
          <b>#{item.number}</b> <span className="factory-badge">{stage ?? badge}</span>
          {stage && " · " + badge}
          {metadata}
        </span>
      </button>
      <div className="factory-links">
        {issues.map(id => (
          <GitHubLink key={id} kind="issue" url={repoUrl + "/issues/" + id}
            label={"Issue #" + id + (pull ? "" : " · " + title)} />
        ))}
        {prs.map(pr => (
          <GitHubLink key={pr.number} kind="pr" url={pr.url} label={"PR #" + pr.number + " · " + pullLabel(pr)} />
        ))}
      </div>
      {children}
    </article>
  );
}
