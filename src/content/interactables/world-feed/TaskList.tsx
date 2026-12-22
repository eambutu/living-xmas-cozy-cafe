import { useState, type ReactNode } from "react";
import { repoUrl, type Change, type RoadmapItem } from "@sdk";
import { pullLabel } from "./factory";
import { Discussion, ShowThread } from "./Discussion";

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
      <span>{kind === "issue" ? "Issue" : "PR"}</span>
    </a>
  );
}

export function TaskRow({ item, title = item.title, linkedPulls, sample, stage, metadata, children }: {
  item: Change | RoadmapItem | { number: number; title: string; missing: true };
  title?: string;
  linkedPulls?: Change[];
  sample?: boolean;
  stage?: string;
  metadata?: ReactNode;
  children?: ReactNode;
}) {
  const [expanded, setExpanded] = useState(false);
  const [selected, setSelected] = useState(item.number);
  const missing = "missing" in item;
  const pull = !missing && !("area" in item);
  const issues = pull ? item.linkedIssues ?? [] : sample ? [] : [item.number];
  const prs = pull ? [item] : linkedPulls ?? [];
  const badge = "area" in item ? item.area : "Pull request";
  const extraLinks = Math.max(0, issues.length - 1) + Math.max(0, prs.length - 1);
  return (
    <article className="factory-ticket" data-stage={stage} data-expanded={expanded}>
      {missing ? <strong className="pl-4">{title}</strong> : (
        <button className="factory-summary" type="button" aria-expanded={expanded}
          onClick={() => setExpanded(!expanded)} title={title}>
          <strong>{title}</strong>
          <span className="factory-meta menu-note">
            <b>#{item.number}</b> <span className="factory-badge">{stage ?? badge}</span>
            {extraLinks > 0 && <b> +{extraLinks} more</b>}
            {stage && " · " + badge}
            {metadata}
          </span>
        </button>
      )}
      <div className="factory-links">
        {issues[0] && <GitHubLink kind="issue" url={repoUrl + "/issues/" + issues[0]}
          label={"Issue #" + issues[0] + (pull || missing ? "" : " · " + title)} />}
        {prs[0] && <GitHubLink kind="pr" url={prs[0].url} label={"PR #" + prs[0].number + " · " + pullLabel(prs[0])} />}
      </div>
      {expanded && extraLinks > 0 && (
        <div className="factory-details menu-note">
          {issues.slice(1).map(id => (
            <a key={id} className="underline" href={repoUrl + "/issues/" + id} target="_blank" rel="noopener noreferrer">Issue #{id}</a>
          ))}
          {prs.slice(1).map(pr => (
            <a key={pr.number} className="underline" href={pr.url} target="_blank" rel="noopener noreferrer">PR #{pr.number} · {pullLabel(pr)}</a>
          ))}
        </div>
      )}
      <ShowThread.Provider value={number => {
        setExpanded(true);
        setSelected(number);
      }}>
        {children}
      </ShowThread.Provider>
      {expanded && !sample && !missing && (
        <Discussion issues={issues} pulls={prs.map(pr => pr.number)} selected={selected} onSelect={setSelected} />
      )}
    </article>
  );
}
