import { createContext, useContext, useState, type ReactNode } from "react";
import { repoUrl, type Change, type RoadmapItem } from "@sdk";
import { type factory, pullLabel } from "./factory";
import { guestGuidance, pullReasons } from "./triage";
import { Discussion } from "./Discussion";

type RowState = { expanded: boolean; selected: number };
const Rows = createContext<{
  rows: Record<number, RowState>;
  update: (number: number, state: RowState) => void;
} | null>(null);

// Keep the visible discussion with its draft when the feed regroups rows.
export function TaskRowStates({ children }: { children: ReactNode }) {
  const [rows, setRows] = useState<Record<number, RowState>>({});
  function update(number: number, state: RowState) {
    setRows(current => ({ ...current, [number]: state }));
  }
  return <Rows.Provider value={{ rows, update }}>{children}</Rows.Provider>;
}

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
    <a data-link={kind} href={url} aria-label={label} target="_blank" rel="noopener noreferrer">
      <svg aria-hidden="true" width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor"
        strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
        {kind === "issue" ? (
          <path d="M6 3h12a4 4 0 0 1 4 4v7a4 4 0 0 1-4 4H10l-5 4v-4a4 4 0 0 1-3-4V7a4 4 0 0 1 4-4ZM12 7v4m0 3h.01" />
        ) : (
          <>
            <circle cx="6" cy="5" r="2.5" /><circle cx="6" cy="19" r="2.5" /><circle cx="18" cy="19" r="2.5" />
            <path d="M6 7.5v9M18 16.5V9a4 4 0 0 0-4-4h-3m3-3-3 3 3 3" />
          </>
        )}
      </svg>
      <span role="tooltip">{kind === "issue" ? "Issue" : "PR"}</span>
    </a>
  );
}

export function TaskRow({
  item, title = item.title, linkedPulls, sample, stage, metadata, dependencies, summaryNote, station, renderComposer, children,
}: {
  item: Change | RoadmapItem | { number: number; title: string; missing: true };
  title?: string;
  linkedPulls?: Change[];
  sample?: boolean;
  stage?: string;
  metadata?: ReactNode;
  dependencies?: ReturnType<typeof factory>["dependencies"];
  summaryNote?: string;
  station?: boolean;
  renderComposer?: (number: number) => ReactNode;
  children?: ReactNode;
}) {
  const feed = useContext(Rows);
  const [local, setLocal] = useState({ expanded: false, selected: item.number });
  const { expanded, selected } = feed?.rows[item.number] ?? local;
  const update = feed ? (state: RowState) => feed.update(item.number, state) : setLocal;
  const missing = "missing" in item;
  const pull = !missing && !("area" in item);
  const issues = pull ? item.linkedIssues ?? [] : sample ? [] : [item.number];
  const prs = pull ? [item] : linkedPulls ?? [];
  const badge = "area" in item ? item.area : "Pull request";
  const waiting = "area" in item && item.dependsOn.some(id => dependencies?.get(id) !== "done");
  const guidance = !sample && !missing ? guestGuidance(item, waiting, prs) : undefined;
  const extraLinks = Math.max(0, issues.length - 1) + Math.max(0, prs.length - 1);
  return (
    <article className="factory-ticket" data-stage={stage} data-expanded={expanded}>
      {missing ? <strong className="pl-4">{title}</strong> : (
        <button className="factory-summary" data-station={station} type="button" aria-expanded={expanded}
          onClick={() => update({ expanded: !expanded, selected })} title={title}>
          <strong>{title}</strong>
          <span className="factory-meta menu-note">
            <b>#{item.number}</b>{" "}
            {guidance && !(station && guidance.label === "No action") && <b className="text-[var(--berry)]">{guidance.label} · </b>}
            <span className="factory-badge">{stage ?? badge}</span>
            {extraLinks > 0 && <b> +{extraLinks} more</b>}
            {stage && (!station || expanded) && " · " + badge}
            {metadata}
          </span>
        </button>
      )}
      <div className="factory-links">
        {issues[0] && <GitHubLink kind="issue" url={repoUrl + "/issues/" + issues[0]}
          label={"Issue #" + issues[0] + (pull || missing ? "" : " · " + title)} />}
        {prs[0] && <GitHubLink kind="pr" url={prs[0].url}
          label={"PR #" + prs[0].number + " · " + pullLabel(prs[0]) + (pull ? " · " + title : "")} />}
      </div>
      {guidance && !missing && (
        <div className="factory-details factory-decision">
          {guidance.earlier && (
            <blockquote>Earlier context: “{guidance.earlier.snippet}” — @{guidance.earlier.author}</blockquote>
          )}
          {guidance.note && guidance.note.snippet !== summaryNote && (
            <blockquote>{guidance.earlier && "Latest update: "}“{guidance.note.snippet}” — @{guidance.note.author}</blockquote>
          )}
          <p>{guidance.message}</p>
          {guidance.reply && (
            <a href={item.url + "#new_comment_field"} target="_blank" rel="noopener noreferrer">
              Reply on GitHub ↗
            </a>
          )}
        </div>
      )}
      {prs.filter(pr => pr.state === "open" && !pr.regressionAlert && pullReasons(pr).length).map(pr => (
        <div key={pr.number} className="factory-details">
          <p>{pullReasons(pr).join(" · ")}. Check the discussion and reply only if asked.</p>
          <a href={pr.url} target="_blank" rel="noopener noreferrer" className="underline">
            Review PR #{pr.number} ↗
          </a>
        </div>
      ))}
      {prs.filter(pr => pr.state === "open" && pr.regressionAlert).map(pr => (
        <div key={pr.number} className="factory-details text-[var(--berry)]">
          <p>Possible regression (PR #{pr.number}) · {pr.regressionAlert?.summary}</p>
          <p>Affected contributors or maintainers: comment to confirm whether this is safe to merge.</p>
          <a href={pr.url + "#new_comment_field"} target="_blank" rel="noopener noreferrer" className="underline">
            Comment on PR #{pr.number} ↗
          </a>
        </div>
      ))}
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
      {children}
      {station && !sample && !missing && (
        <button
          type="button"
          className="factory-comments-toggle menu-key"
          aria-pressed={expanded}
          onClick={() => update({ expanded: !expanded, selected })}
        >
          {expanded ? "Hide comments" : "View comments"}
        </button>
      )}
      {expanded && !sample && !missing && (
        <Discussion issues={issues} pulls={prs.map(pr => pr.number)} selected={selected}
          onSelect={number => update({ expanded, selected: number })} renderComposer={renderComposer} />
      )}
    </article>
  );
}
