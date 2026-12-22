"use client";

import { createContext, useCallback, useContext, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { BackSide } from "three";
import {
  areas, defineInteractable, MAX_GITHUB_COMMENT_LENGTH, MenuRule, MenuSheet, MenuTabs, paint, postGitHubComment, repoUrl,
  useBookmarkedIssues, useGitHubAuth, usePainting, useWorldFeed, useCozySfx,
  useFactoryNotifications, useSubmittedIssues, type Change, type InteractableOverlayProps, type RoadmapItem,
} from "@sdk";
import {
  factory, feedSource, filterLanes, matchesArea, matchesMissingIssue, pullLabel, pullStage, recentActivity, searchTokens, stages,
  type Feed, type Stage,
} from "./factory";
import { DeclineReasonLine } from "./DeclineReason";
import { clipTitle } from "./SideMonitor";
import "./board.css";

// Share the guest's view between the DOM and Fiber roots.
const tabs = ["All issues", "Recent activity"] as const;
const activityTime = new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" });
let selected: typeof tabs[number] = "All issues";
const listeners = new Set<() => void>();
function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}
function select(tab: typeof selected) {
  selected = tab;
  listeners.forEach(update => update());
}
function useTab() {
  return useSyncExternalStore(subscribe, () => selected, () => tabs[0]);
}

const descriptions: Record<Stage, string> = {
  Intake: "Awaiting AI triage",
  Blocked: "Waiting on dependencies",
  Queued: "Ready for an agent",
  Building: "Work underway or in draft",
  "Open PR": "Open the pull request for the latest checks",
  "Checks pending": "Checks queued or running",
  "Needs Fix": "Failed checks or merge conflicts",
  "Ready / In Review": "Checks passed · awaiting review or merge",
  Shipped: "Completed issues and merged pull requests",
  Declined: "Closed in triage, including duplicates",
};

const emptyForm = { open: false, body: "", sending: false, error: "", postedUrl: "" };
type CommentForm = typeof emptyForm;
const Forms = createContext<{
  forms: Record<string, CommentForm>;
  update: (key: string, patch: Partial<CommentForm>) => void;
} | null>(null);

// Rows remount when switching between stage sections and chronological order.
function CommentForms({ children }: { children: React.ReactNode }) {
  const [forms, setForms] = useState<Record<string, CommentForm>>({});
  function update(key: string, patch: Partial<CommentForm>) {
    setForms(current => ({ ...current, [key]: { ...(current[key] ?? emptyForm), ...patch } }));
  }
  return <Forms.Provider value={{ forms, update }}>{children}</Forms.Provider>;
}

function CommentComposer({
  row,
  number,
  label = "Comment",
  showSignIn,
  signedIn,
  signingOut,
  onSignIn,
}: {
  row: number;
  number: number;
  label?: string;
  showSignIn: boolean;
  signedIn: boolean;
  signingOut?: boolean;
  onSignIn: () => void;
}) {
  const { forms, update } = useContext(Forms)!;
  const key = row + ":" + number;
  const { open, body, sending, error, postedUrl } = forms[key] ?? emptyForm;
  const trimmed = body.trim();
  const valid = trimmed.length >= 2 && body.length <= MAX_GITHUB_COMMENT_LENGTH;
  if (!open && !signedIn && !showSignIn) return null;

  async function onSubmit(event: React.FormEvent) {
    event.preventDefault();
    if (sending || !valid || !signedIn || signingOut) return;
    update(key, { sending: true, error: "" });
    try {
      const result = await postGitHubComment(number, trimmed);
      update(key, { ...emptyForm, postedUrl: result.url });
    } catch (reason) {
      update(key, { sending: false, error: reason instanceof Error ? reason.message : "Unable to post comment right now." });
    }
  }

  return (
    <div className="factory-comment">
      {!open ? (
        signedIn ? (
          <div className="factory-comment-actions">
            <button
              type="button"
              className="menu-key"
              onClick={() => update(key, { open: true, error: "" })}
            >
              {label}
            </button>
            {postedUrl && (
              <a href={postedUrl} target="_blank" rel="noopener noreferrer" className="menu-note underline">
                Comment posted ↗
              </a>
            )}
          </div>
        ) : (
          <button
            type="button"
            className="factory-signin-link"
            onClick={onSignIn}
          >
            Sign in with GitHub to comment
          </button>
        )
      ) : (
        <form onSubmit={onSubmit}>
          <textarea
            aria-label={"Comment on #" + number}
            rows={2}
            maxLength={MAX_GITHUB_COMMENT_LENGTH}
            disabled={sending}
            placeholder="Your comment…"
            value={body}
            onChange={event => update(key, { body: event.target.value, error: "" })}
          />
          {error && <p role="alert" className="menu-note mt-1 text-[#912f27]">{error}</p>}
          <div className="factory-comment-actions">
            {signedIn ? (
              <button type="submit" className="menu-key" disabled={sending || signingOut || !valid}>
                {sending ? "Posting…" : "Post comment"}
              </button>
            ) : (
              <button type="button" className="menu-key" onClick={onSignIn}>
                Sign in with GitHub
              </button>
            )}
            <button
              type="button"
              className="menu-key"
              disabled={sending}
              onClick={() => update(key, { open: false, error: "" })}
            >
              Cancel
            </button>
          </div>
        </form>
      )}
    </div>
  );
}

function Card({ item, activity, dependencies, linkedPulls, feed, auth }: {
  item: Change | RoadmapItem;
  activity?: { stage: Stage; updatedAt: number };
  dependencies: ReturnType<typeof factory>["dependencies"];
  linkedPulls: ReturnType<typeof factory>["linkedPulls"];
  feed: Feed;
  auth: ReturnType<typeof useGitHubAuth>;
}) {
  const issue = "area" in item;
  const sample = issue && feed.sampleIssues;
  const prs = issue && !sample ? (linkedPulls.get(item.number) ?? []) : [];
  const commentTargets = auth.configured && !(issue ? sample : feed.samplePulls)
    ? [item, ...prs].filter(target => target.state === "open") : [];
  const linkedIssues = !issue ? (item.linkedIssues ?? []) : [];
  const heading = (
    <>
      <span className="flex items-center gap-2 font-mono text-xs font-bold">
        #{item.number}
        <span className="text-right font-sans">{issue ? item.area : "Pull request"}{!sample && " ↗"}</span>
      </span>
      <strong>{item.title}</strong>
    </>
  );
  return (
    <article className="factory-ticket" data-stage={activity?.stage}>
      <div className="factory-summary">
        {activity && (
          <div className="factory-activity menu-note">
            <b>{activity.stage}</b>
            {activity.updatedAt > 0 && <time dateTime={new Date(activity.updatedAt).toISOString()}>
              {activityTime.format(activity.updatedAt)}
            </time>}
          </div>
        )}
        {sample ? <div>{heading}</div> : (
          <a href={item.url} target="_blank" rel="noopener noreferrer">{heading}</a>
        )}
        <p className="menu-note mt-1">{sample ? "Sample issue" : "@" + item.author}</p>
        {issue && item.requester && <p className="menu-note mt-1 break-words">Requested by: {item.requester}</p>}
      </div>
      {issue && !sample && item.state === "open" && !prs.length && (
        <p className="menu-note mt-2">{feed.samplePulls ? "Only archived PRs in this feed" : "No linked PR in this feed"}</p>
      )}
      {prs.map(pr => (
        <div key={pr.number} className="mt-2">
          {pr.title !== item.title && <p className="menu-note">{pr.title}</p>}
          <div className="flex flex-wrap items-center gap-1">
            <a data-link="status" data-stage={pr.merged ? "Shipped" : pullStage(pr)}
              href={pr.url} target="_blank" rel="noopener noreferrer">
              PR #{pr.number} · {pullLabel(pr)} ↗
            </a>
            {!pr.merged && (
              <a className="menu-note underline" aria-label={"Checks for PR #" + pr.number}
                href={pr.url + "/checks"} target="_blank" rel="noopener noreferrer">Checks ↗</a>
            )}
          </div>
        </div>
      ))}
      {issue && !!item.dependsOn.length && (
        <div className="mt-2 flex flex-wrap gap-1">
          {item.dependsOn.map(id => {
            const state = dependencies.get(id);
            const label = state === "done" ? "← #" + id + " done" : state === "waiting" ? "Waiting on #" + id : "Verify #" + id;
            return sample ? <span key={id} data-dep={state}>{label}</span> : (
              <a key={id} data-dep={state ?? "unknown"} href={repoUrl + "/issues/" + id}
                target="_blank" rel="noopener noreferrer">{label}</a>
            );
          })}
        </div>
      )}
      {!issue && (!item.merged || !!linkedIssues.length) && (
        <div className="mt-2 flex flex-wrap gap-1">
          {!item.merged && <a data-link="status" href={item.url + "/checks"} target="_blank" rel="noopener noreferrer">
            {pullLabel(item)} ↗
          </a>}
          {linkedIssues.map(id => (
            <a key={id} data-link="issue" href={repoUrl + "/issues/" + id} target="_blank" rel="noopener noreferrer">
              #{id} ↗
            </a>
          ))}
        </div>
      )}
      {!issue && item.state === "open" && item.regressionAlert && (
        <p className="menu-note mt-2 break-words text-[var(--berry)]">
          Possible regression · {item.regressionAlert.summary}{" "}
          <a href={repoUrl + "/pull/" + item.number + "#new_comment_field"} target="_blank" rel="noopener noreferrer" className="underline">
            Comment ↗
          </a>
        </p>
      )}
      {issue && prs.filter(pr => pr.state === "open" && pr.regressionAlert).map(pr => (
        <p key={"reg-" + pr.number} className="menu-note mt-2 break-words text-[var(--berry)]">
          Possible regression (PR #{pr.number}) · {pr.regressionAlert?.summary}{" "}
          <a href={repoUrl + "/pull/" + pr.number + "#new_comment_field"} target="_blank" rel="noopener noreferrer" className="underline">
            Comment ↗
          </a>
        </p>
      ))}
      {issue && item.status === "Declined" && (
        <details className="factory-decision" open>
          <summary>Why it was closed</summary>
          <DeclineReasonLine issue={item} />
          {item.triageNote ? (
            <blockquote>
              “{item.triageNote.snippet}”
              <footer>— @{item.triageNote.author}</footer>
            </blockquote>
          ) : <p>{item.declineReason ? "No closing note from a maintainer." : "No closing note available here."}</p>}
          <a href={item.triageNote?.url ?? item.url} target="_blank" rel="noopener noreferrer">
            View issue #{item.number} on GitHub ↗
          </a>
        </details>
      )}
      {issue && item.attentionQuestion && (
        <p className="menu-note mt-2 break-words text-[var(--berry)]">
          Needs input · @{item.attentionQuestion.author}: “{item.attentionQuestion.snippet}”{" "}
          <a href={repoUrl + "/issues/" + item.number + "#new_comment_field"} target="_blank" rel="noopener noreferrer" className="underline">
            Reply ↗
          </a>
        </p>
      )}
      {!!commentTargets.length && (
        <div className="factory-comments">
          {commentTargets.map((target, index) => (
            <CommentComposer
              key={target.number}
              row={item.number}
              showSignIn={index === 0}
              number={target.number}
              label={prs.length ? "Comment on " + ("area" in target ? "issue" : "PR") + " #" + target.number : undefined}
              signedIn={auth.signedIn}
              signingOut={auth.signingOut}
              onSignIn={() => auth.signIn("/?open=world-feed")}
            />
          ))}
        </div>
      )}
    </article>
  );
}

function FeedOverlay({ onClose, section }: InteractableOverlayProps) {
  const feed = useWorldFeed();
  const githubAuth = useGitHubAuth();
  const bookmarks = useSubmittedIssues();
  const receipt = section?.startsWith("#") ? Number(section.slice(1)) : 0;
  const issue = Number.isSafeInteger(receipt) && receipt > 0 ? receipt : 0;
  const [query, setQuery] = useState(issue ? `#${issue}` : "");
  const [mine, setMine] = useState(section === "mine" || issue > 0);
  // Keep the receipt reachable even if the browser couldn't save its bookmark.
  const receiptNumber = mine && issue > 0 && query === `#${issue}` ? issue : undefined;
  const temporary = receiptNumber !== undefined && !bookmarks.includes(receiptNumber);
  const saved = temporary ? [issue, ...bookmarks] : bookmarks;
  const { unreadCount } = useFactoryNotifications();
  const { resolved, resolving } = useBookmarkedIssues(feed, saved, temporary ? issue : undefined);
  const tab = useTab();
  const { lanes, dependencies, linkedPulls, activeCount, missing } = factory(
    feed,
    mine ? "My Tasks" : "Board",
    saved,
    resolved,
  );
  const [focus, setFocus] = useState<Stage>();
  const [area, setArea] = useState<RoadmapItem["area"]>();
  const searchRef = useRef<HTMLInputElement>(null);
  const latest = feed.pulls[0];
  const shown: readonly Stage[] = focus ? [focus] : stages;
  const availableAreas = mine ? [] : areas.filter(name =>
    stages.some(stage => lanes[stage].some(item => matchesArea(item, name))));
  const hasQuery = searchTokens(query).length > 0;
  const filteredLanes = filterLanes(lanes, { query, area, linkedPulls, receiptNumber });
  const filteredMissing = missing.filter(id => receiptNumber ? id === receiptNumber : matchesMissingIssue(id, query));
  const shownCount = shown.reduce((sum, stage) => sum + filteredLanes[stage].length, 0);
  const shownMissingCount = mine && !focus ? filteredMissing.length : 0;
  const totalVisible = shownCount + shownMissingCount;
  const totalAcrossStages = stages.reduce((sum, stage) => sum + filteredLanes[stage].length, 0)
    + (mine ? filteredMissing.length : 0);
  function clearSearch() {
    setQuery("");
    searchRef.current?.focus();
  }
  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      if (event.key !== "Escape") return;
      const dialog = searchRef.current?.closest('[role="dialog"]');
      const target = event.target;
      if (target instanceof Element && !dialog?.contains(target) && target.tagName !== "BODY" && target !== document.documentElement) return;
      if (event.isComposing && target === searchRef.current) {
        event.stopPropagation();
        return;
      }
      if (!query || !searchRef.current) return;
      event.preventDefault();
      event.stopPropagation();
      setQuery("");
      searchRef.current?.focus();
    }
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [query]);
  function ticket(item: Change | RoadmapItem, activity?: { stage: Stage; updatedAt: number }) {
    return <Card key={item.number} item={item} activity={activity} dependencies={dependencies} linkedPulls={linkedPulls} feed={feed} auth={githubAuth} />;
  }
  const body = (
    <>
      <div className="factory-search menu-bar" role="search">
        <input
          ref={searchRef}
          type="search"
          aria-label="Search factory tasks"
          placeholder="Search issues and PRs by title, #number or author…"
          value={query}
          autoComplete="off"
          autoCapitalize="off"
          spellCheck={false}
          onChange={event => setQuery(event.target.value)}
        />
        {query && (
          <button type="button" className="menu-key" onClick={clearSearch}>Clear</button>
        )}
      </div>
      <p className="factory-search-status menu-note" role="status" aria-live="polite">
        {hasQuery
          ? (focus && totalAcrossStages !== totalVisible
            ? `${totalVisible} in ${focus} · ${totalAcrossStages} total`
            : `${totalVisible} matching ${totalVisible === 1 ? "task" : "tasks"}`)
          : ""}
      </p>
      <div className="factory-stages" role="group" aria-label="Factory pipeline">
        {stages.map(stage => (
          <button key={stage} data-stage={stage} aria-pressed={focus === stage} onClick={() => {
            setFocus(focus === stage ? undefined : stage);
          }}>
            <b>{filteredLanes[stage].length}</b>
            <span>{stage}</span>
          </button>
        ))}
      </div>
      {!!availableAreas.length && (
        <div className="factory-areas" role="group" aria-label="Filter tasks by area">
          {availableAreas.map(name => (
            <h3 key={name}>
              <button aria-pressed={area === name} onClick={() => setArea(area === name ? undefined : name)}>{name}</button>
            </h3>
          ))}
        </div>
      )}
      {hasQuery && totalVisible === 0 ? (
        <div className="factory-empty">
          <p className="menu-aside">No matching tasks</p>
          <button type="button" className="menu-key" onClick={clearSearch}>Clear search</button>
        </div>
      ) : (
        <>
          {mine && !saved.length && (
            <p className="menu-aside mt-4">No bookmarks yet. Send /idea &lt;your idea&gt; in chat or use the Basement Idea Drop.</p>
          )}
          {mine && !focus && !!filteredMissing.length && (
            <>
              <MenuRule>{resolving ? "Checking status…" : "Status unknown · not in the current feed"}</MenuRule>
              <div className="factory-cards">
                {filteredMissing.map(id => (
                  <article key={id} className="factory-ticket">
                    <a href={repoUrl + "/issues/" + id} target="_blank" rel="noopener noreferrer">Issue #{id} ↗</a>
                  </article>
                ))}
              </div>
            </>
          )}
          {!mine && tab === "Recent activity" ? (
            <>
              <MenuRule>Latest issue and PR updates</MenuRule>
              <div className="factory-cards">
                {recentActivity(filteredLanes, linkedPulls, shown).map(row => ticket(row.item, row))}
                {!shownCount && <p className="menu-aside">No tasks here</p>}
              </div>
            </>
          ) : (!hasQuery || shownCount > 0) && (
            <div className="factory-lanes">
              {shown.map(stage => {
                const items = filteredLanes[stage];
                if (mine && !focus && !items.length) return null;
                return (
                  <section key={stage} data-stage={stage} data-empty={!items.length}>
                    <header className="factory-stage-title">
                      <h3>{stage}</h3>
                      <p className="menu-note">{mine && stage === "Shipped" ? "Completed issues" : descriptions[stage]}</p>
                    </header>
                    <div className="factory-cards">
                      {items.length ? items.map(item => ticket(item)) : <p className="menu-aside">No tasks here</p>}
                    </div>
                  </section>
                );
              })}
            </div>
          )}
        </>
      )}
    </>
  );
  return (
    <MenuSheet title="Devin World Feed" eyebrow={"Software factory · " + feedSource(feed)} onClose={onClose}>
      <div className="factory-tools">
        <MenuTabs label="World feed">
          {([...tabs, "My Tasks"] as const).map(name => (
            <button key={name} aria-pressed={mine ? name === "My Tasks" : tab === name} onClick={() => {
              setMine(name === "My Tasks");
              if (name !== "My Tasks") select(name);
              setFocus(undefined);
              setArea(undefined);
            }}>{name}{name === "My Tasks" && (
              <>
                <span aria-label={activeCount + " active"}> ({activeCount})</span>
                {unreadCount > 0 && (
                  <span
                    data-testid="my-tasks-unread"
                    className="ml-1.5 inline-block min-w-4 rounded-full bg-[#912f27] px-1 text-center text-[11px] leading-4 font-bold text-[#fff4d9]"
                  >
                    {unreadCount}
                    <span className="sr-only"> unread {unreadCount === 1 ? "update" : "updates"}</span>
                  </span>
                )}
              </>
            )}</button>
          ))}
        </MenuTabs>
        {mine ? <span className="factory-latest">{temporary ? "Not saved on this browser" : "Saved on this browser"}</span> : latest && <a className="factory-latest" href={latest.url} target="_blank" rel="noopener noreferrer">
          {feed.samplePulls ? "Archived PR" : "Recently updated PR"} #{latest.number} ↗
        </a>}
        <a className="menu-action grid place-items-center" href={repoUrl + "/issues/new"} target="_blank" rel="noopener noreferrer">
          Propose an Idea ↗
        </a>
      </div>
      {githubAuth.configured && !githubAuth.signedIn && (
        <div className="factory-auth-bar" data-testid="world-feed-github-auth">
          <span className="menu-note">Sign in to post issues and comment on open PRs as yourself</span>
          <button type="button" className="menu-key" onClick={() => githubAuth.signIn("/?open=world-feed")}>
            Sign in with GitHub
          </button>
        </div>
      )}
      <CommentForms>{body}</CommentForms>
    </MenuSheet>
  );
}

const radius = 9;
const arc = 0.96;
const width = 1728;
const height = 600;
const tabX = 820;
const tabWidth = (width - tabX - 44) / tabs.length;

function display(feed: Feed, tab: typeof selected, page: number) {
  const texture = paint(width, height, c => {
    const bg = c.createLinearGradient(0, 0, width, height);
    bg.addColorStop(0, "#10395b");
    bg.addColorStop(0.55, "#07192d");
    bg.addColorStop(1, "#262457");
    c.fillStyle = bg;
    c.fillRect(0, 0, width, height);
    c.fillStyle = "#84d9fe12";
    for (let x = 0; x < width; x += 36) c.fillRect(x, 0, 2, height);
    for (let y = 0; y < height; y += 36) c.fillRect(0, y, width, 2);
    c.fillStyle = "#89ffea";
    c.font = "bold 60px sans-serif";
    c.fillText("Devin World Feed", 58, 74);
    c.fillStyle = feed.sampleIssues || feed.samplePulls ? "#ffce86" : "#69ffe4";
    c.font = "bold 30px monospace";
    c.fillText(feedSource(feed).toUpperCase(), 60, 119);
    tabs.forEach((name, i) => {
      const x = tabX + i * tabWidth;
      c.fillStyle = tab === name ? "#7af7ec" : "#38486d";
      c.beginPath();
      c.roundRect(x, 31, tabWidth - 12, 94, 19);
      c.fill();
      c.fillStyle = tab === name ? "#0c2240" : "#e6f6ff";
      c.font = "bold 43px sans-serif";
      c.textAlign = "center";
      c.fillText(name, x + tabWidth / 2 - 6, 94, tabWidth - 32);
    });
    c.textAlign = "left";
    const { lanes, dependencies, linkedPulls } = factory(feed);
    // Show one entry per active stage first. Guests with reduced motion
    // stay on this first page, even when the intake lane has many items.
    const items = tab === "Recent activity" ? recentActivity(lanes, linkedPulls)
      : stages.flatMap(stage => lanes[stage].map((item, index) => ({ stage, item, index })))
        .sort((a, b) => a.index - b.index);
    const start = (page % Math.max(1, Math.ceil(items.length / 3))) * 3;
    c.font = "bold 30px sans-serif";
    stages.forEach((stage, index) => {
      const column = (width - 110) / stages.length;
      c.fillStyle = ["#89fffa", "#ffae9a", "#ffda83", "#84deff", "#ffda83", "#b1d6ff", "#ffae9a", "#c6acff", "#79ffe5", "#f1dfd4"][index];
      const label = stage === "Ready / In Review" ? "In Review" : stage === "Checks pending" ? "Pending" : stage;
      c.fillText(lanes[stage].length + " " + label, 58 + index * column, 190, column - 12);
    });
    if (!items.length) c.fillText("Propose an Idea on GitHub ↗", 65, 300);
    for (let i = 0; i < 3 && start + i < items.length; i++) {
      const row = items[start + i];
      const { item, stage } = row;
      const y = 216 + i * 125;
      c.fillStyle = "#90c2ff44";
      c.fillRect(52, y, width - 104, 3);
      c.fillStyle = "#79ffe5";
      c.font = "bold 43px monospace";
      c.fillText("#" + item.number, 60, y + 49);
      c.font = "bold 31px monospace";
      c.fillText(stage.toUpperCase(), 60, y + 89, 246);
      c.font = "bold 45px sans-serif";
      c.fillStyle = "#ecfaff";
      c.fillText(clipTitle(c, item.title, 1290), 350, y + 49);
      c.font = "32px monospace";
      c.fillStyle = "#9dddf7";
      const detail = "area" in item
        ? item.area + (linkedPulls.get(item.number) ?? []).map(pr => "   PR #" + pr.number).join("")
          + (item.requester ? "   Requested by: " + item.requester : "")
          + item.dependsOn.filter(id => dependencies.get(id) !== "done").map(id => "   ← #" + id).join("")
        : "PR   @" + item.author;
      const time = "updatedAt" in row && row.updatedAt > 0 ? activityTime.format(row.updatedAt) + "   " : "";
      c.fillText(time + detail, 350, y + 89, 1290);
    }
  });
  // View the inside of a cylinder, reading left to right.
  texture.repeat.x = -1;
  texture.offset.x = 1;
  return texture;
}

function Wall() {
  const feed = useWorldFeed();
  const { playConsoleClick } = useCozySfx();
  const tab = useTab();
  const [page, setPage] = useState(0);
  useEffect(() => {
    setPage(0);
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const timer = window.setInterval(() => setPage(previous => previous + 1), 7200);
    return () => window.clearInterval(timer);
  }, [tab]);
  const screen = usePainting(useCallback(() => display(feed, tab, page), [feed, tab, page]));
  return (
    <group position={[0, 2.57, radius]}>
      <mesh name="world-feed-display" onClick={event => {
        if (!event.uv || !(event.nativeEvent.target instanceof HTMLCanvasElement)) return;
        const x = (1 - event.uv.x) * width - tabX;
        const y = (1 - event.uv.y) * height;
        if (y < 145 && x >= 0 && x < tabs.length * tabWidth) {
          event.stopPropagation();
          playConsoleClick();
          select(tabs[Math.floor(x / tabWidth)]);
        }
      }}>
        <cylinderGeometry args={[radius, radius, 3, 48, 1, true, Math.PI - arc / 2, arc]} />
        <meshBasicMaterial side={BackSide} map={screen} />
      </mesh>
      {[-1, 1].map(side => (
        <group key={side} position-y={side * 1.6}>
          <mesh>
            <cylinderGeometry args={[radius - 0.08, radius - 0.08, 0.2, 48, 1, true, Math.PI - arc / 2, arc]} />
            <meshStandardMaterial color="#45536f" side={BackSide} />
          </mesh>
          <mesh>
            <cylinderGeometry args={[radius - 0.09, radius - 0.09, 0.039, 48, 1, true, Math.PI - arc / 2, arc]} />
            <meshBasicMaterial color="#82f9ff" side={BackSide} />
          </mesh>
        </group>
      ))}
    </group>
  );
}

export default defineInteractable({
  slug: "world-feed",
  roomSlug: "basement",
  title: "Devin World Feed",
  promptLabel: "Open world feed",
  position: [0, 0, -5.15],
  interactionRadius: 4.4,
  cue: { anchor: [0, 1.12, 0.45], radii: [3.6, 0.8] },
  obstacles: Array.from({ length: 9 }, (_, i) => {
    const x = (i - 4) * 0.94;
    return { x, z: radius - Math.sqrt(radius ** 2 - x ** 2) - 0.18, width: 0.95, depth: 0.98 };
  }),
  Component: Wall,
  Overlay: FeedOverlay,
});
