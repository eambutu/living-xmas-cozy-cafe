"use client";

import { createContext, useCallback, useContext, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { BackSide } from "three";
import {
  defineInteractable, MAX_GITHUB_COMMENT_LENGTH, MenuAction, MenuSheet, MenuTabs, paint, postGitHubComment, repoUrl,
  cleanIdeaTitle, useBookmarkedIssues, useFactoryNetwork, useGitHubAuth, usePainting, useWorldFeed,
  useSubmittedIssues, type Change, type FeedComment, type InteractableOverlayProps, type RoadmapItem,
} from "@sdk";
import {
  contributorName, contributors, dispatchSummary, factory, feedSource, filterLanes, matchesMissingIssue, pullLabel, recentActivity, searchTokens, stages,
  type Feed, type Stage,
} from "./factory";
import { AgentNetwork } from "./AgentNetwork";
import { FactoryMap } from "./FactoryMap";
import { DeclineReasonLine } from "./DeclineReason";
import { wallActivity, type ActivityStage } from "./activity";
import { PostedComments } from "./Discussion";
import { clipTitle } from "./SideMonitor";
import { TaskRow, TaskRowStates, TaskSection } from "./TaskList";
import "./board.css";

// Remember the guest's menu view between visits, independently of the TV.
const tabs = ["Group by stage", "Sort by recent activity", "Agent network"] as const;
const activityTime = new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" });
let selected: typeof tabs[number] = tabs[0];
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

const emptyForm = { body: "", sending: false, error: "", postedUrl: "" };
type CommentForm = typeof emptyForm;
const Forms = createContext<{
  forms: Record<string, CommentForm>;
  update: (key: string, patch: Partial<CommentForm>) => void;
  addComment: (number: number, comment: FeedComment) => void;
} | null>(null);

// Rows remount when switching between stage sections and chronological order.
function CommentForms({ children }: { children: React.ReactNode }) {
  const [forms, setForms] = useState<Record<string, CommentForm>>({});
  const [posted, setPosted] = useState<Record<number, FeedComment[]>>({});
  const acknowledge = useCallback((number: number, comments: FeedComment[]) => {
    const ids = new Set(comments.map(comment => comment.id));
    setPosted(current => {
      const previews = current[number] ?? [];
      const remaining = previews.filter(comment => !ids.has(comment.id));
      return remaining.length === previews.length ? current : { ...current, [number]: remaining };
    });
  }, []);
  function addComment(number: number, comment: FeedComment) {
    setPosted(current => ({ ...current, [number]: [comment, ...(current[number] ?? [])] }));
  }
  function update(key: string, patch: Partial<CommentForm>) {
    setForms(current => ({ ...current, [key]: { ...(current[key] ?? emptyForm), ...patch } }));
  }
  return (
    <Forms.Provider value={{ forms, update, addComment }}>
      <PostedComments.Provider value={{ posted, acknowledge }}>
        <TaskRowStates>{children}</TaskRowStates>
      </PostedComments.Provider>
    </Forms.Provider>
  );
}

function ProposeIdea({ open }: { open: NonNullable<InteractableOverlayProps["openIdeaIntake"]> }) {
  const { forms } = useContext(Forms)!;
  const comments = Object.values(forms);
  return (
    <MenuAction disabled={comments.some(form => form.sending)} onClick={() => open(comments.some(form => !!form.body.trim()))}>
      Propose an Idea
    </MenuAction>
  );
}

function CommentComposer({ row, number, auth }: {
  row: number;
  number: number;
  auth: ReturnType<typeof useGitHubAuth>;
}) {
  const { forms, update, addComment } = useContext(Forms)!;
  const key = row + ":" + number;
  const { body, sending, error, postedUrl } = forms[key] ?? emptyForm;
  const trimmed = body.trim();
  const valid = trimmed.length >= 2 && body.length <= MAX_GITHUB_COMMENT_LENGTH;

  async function onSubmit(event: React.FormEvent) {
    event.preventDefault();
    if (sending || !valid || !auth.signedIn || auth.signingOut) return;
    update(key, { sending: true, error: "" });
    try {
      const result = await postGitHubComment(number, trimmed);
      update(key, { ...emptyForm, postedUrl: result.url });
      if (result.preview) addComment(number, { id: result.id, author: result.author, body: result.preview });
    } catch (reason) {
      update(key, { sending: false, error: reason instanceof Error ? reason.message : "Unable to post comment right now." });
    }
  }

  return (
    <form className="factory-comment" onSubmit={onSubmit}>
      {(auth.signedIn || body) && (
        <textarea
          aria-label={"Comment on #" + number}
          rows={2}
          maxLength={MAX_GITHUB_COMMENT_LENGTH}
          disabled={sending}
          placeholder="Add a comment…"
          value={body}
          onChange={event => update(key, { body: event.target.value, error: "" })}
        />
      )}
      {error && <p role="alert" className="menu-note text-[#912f27]">{error}</p>}
      <div className="factory-comment-actions">
        {auth.signedIn ? (
          <MenuAction type="submit" disabled={sending || auth.signingOut || !valid}>
            {sending ? "Posting…" : "Post comment"}
          </MenuAction>
        ) : (
          <button type="button" className="menu-key" onClick={() => auth.signIn("/?open=world-feed")}>
            {body ? "Sign in with GitHub" : "Sign in with GitHub to comment"}
          </button>
        )}
        {postedUrl && (
          <a href={postedUrl} target="_blank" rel="noopener noreferrer" className="menu-note underline">
            Comment posted ↗
          </a>
        )}
      </div>
    </form>
  );
}

function Ticket({ item, activity, dependencies, linkedPulls, feed, auth }: {
  item: Change | RoadmapItem;
  activity?: { stage: Stage; updatedAt: number };
  dependencies: ReturnType<typeof factory>["dependencies"];
  linkedPulls: ReturnType<typeof factory>["linkedPulls"];
  feed: Feed;
  auth: ReturnType<typeof useGitHubAuth>;
}) {
  const issue = "area" in item;
  const sample = issue && feed.sampleIssues;
  const name = contributorName(item);
  const prs = issue && !sample ? (linkedPulls.get(item.number) ?? []) : [];
  const commentTargets = auth.configured && !(issue ? sample : feed.samplePulls)
    ? [item, ...prs].filter(target => target.state === "open") : [];
  const pulls = issue ? prs : [item];
  const hasOpenPr = prs.some(pr => pr.state === "open");
  const dispatch = issue && !sample && !hasOpenPr ? dispatchSummary(item) : undefined;
  const metadata = (
    <>
      {activity && activity.updatedAt > 0 && <> · <time dateTime={new Date(activity.updatedAt).toISOString()}>
        {activityTime.format(activity.updatedAt)}
      </time></>}
      {issue && item.attentionQuestion && <b> · Needs input</b>}
      {dispatch && <b> · {dispatch.short}</b>}
      {issue && item.status === "Declined" && <b> · Why it was closed</b>}
      {pulls.some(pr => pr.state === "open" && pr.regressionAlert) && <b> · Possible regression</b>}
      {pulls.map(pr => (
        <span key={pr.number}> · {issue && "PR #" + pr.number + " · "}{pullLabel(pr)}
          {pr.title !== item.title && " · " + pr.title}
        </span>
      ))}
      {sample ? <span> · Sample issue</span> : name && <span> · {issue ? "Requested by: " : "@"}{name}</span>}
      {issue && !sample && item.state === "open" && !prs.length && !dispatch && (
        <span> · {feed.samplePulls ? "Only archived PRs in this feed" : "No linked PR in this feed"}</span>
      )}
    </>
  );
  return (
    <TaskRow item={item} stage={activity?.stage} sample={issue ? sample : feed.samplePulls} linkedPulls={prs} metadata={metadata}
      renderComposer={number => commentTargets.some(target => target.number === number) && (
        <CommentComposer row={item.number} number={number} auth={auth} />
      )}>
      <div className="factory-details menu-note">
        {pulls.filter(pr => !pr.merged).map(pr => (
          <a key={pr.number} className="underline" href={pr.url + "/checks"} target="_blank" rel="noopener noreferrer">
            Checks for PR #{pr.number}
          </a>
        ))}
        {issue && item.dependsOn.map(id => {
          const state = dependencies.get(id);
          const label = state === "done" ? "← #" + id + " done" : state === "waiting" ? "Waiting on #" + id : "Verify #" + id;
          return sample ? <span key={id} data-dep={state}>{label}</span> : (
            <a key={id} data-dep={state ?? "unknown"} href={repoUrl + "/issues/" + id}
              target="_blank" rel="noopener noreferrer">{label}</a>
          );
        })}
        {pulls.filter(pr => pr.state === "open" && pr.regressionAlert).map(pr => (
          <p key={"reg-" + pr.number} className="text-[var(--berry)]">
            Possible regression (PR #{pr.number}) · {pr.regressionAlert?.summary}{" "}
            <a href={pr.url + "#new_comment_field"} target="_blank" rel="noopener noreferrer" className="underline">
              Comment ↗
            </a>
          </p>
        ))}
        {dispatch && (
          <p data-dispatch={dispatch.kind}>
            {dispatch.summary}
            {dispatch.behindIssue !== undefined && (
              <>{" "}
                <a href={repoUrl + "/issues/" + dispatch.behindIssue} target="_blank" rel="noopener noreferrer" className="underline">
                  View #{dispatch.behindIssue} ↗
                </a>
              </>
            )}
          </p>
        )}
        {issue && item.attentionQuestion && (
          <p className="text-[var(--berry)]">
            Needs input · @{item.attentionQuestion.author}: “{item.attentionQuestion.snippet}”{" "}
            <a href={item.url + "#new_comment_field"} target="_blank" rel="noopener noreferrer" className="underline">
              Reply ↗
            </a>
          </p>
        )}
      </div>
      {issue && item.status === "Declined" && (
        <div className="factory-details factory-decision">
          <DeclineReasonLine issue={item} />
          {item.triageNote ? (
            <blockquote>
              “{item.triageNote.snippet}”
              <footer>— @{item.triageNote.author}</footer>
            </blockquote>
          ) : <p>No closing note available here.</p>}
          {item.triageNote && item.triageNote.url !== item.url && (
            <a href={item.triageNote.url} target="_blank" rel="noopener noreferrer">View closing note ↗</a>
          )}
        </div>
      )}
    </TaskRow>
  );
}

// Background percentages include the reserved scrollbar gutter; clientWidth excludes it.
function sizeFeedBacking(activity: HTMLDivElement | null) {
  const sheet = activity?.closest<HTMLElement>(".menu-sheet");
  if (!sheet) return;
  const observer = new ResizeObserver(() => {
    sheet.style.setProperty("--feed-width", sheet.clientWidth + "px");
  });
  observer.observe(sheet);
  return () => observer.disconnect();
}

function FeedOverlay({ onClose, section, openIdeaIntake }: InteractableOverlayProps) {
  const feed = useWorldFeed();
  const githubAuth = useGitHubAuth();
  const bookmarks = useSubmittedIssues();
  const receipt = section?.startsWith("#") ? Number(section.slice(1)) : 0;
  const issue = Number.isSafeInteger(receipt) && receipt > 0 ? receipt : 0;
  const [query, setQuery] = useState(issue ? `#${issue}` : "");
  const [hours, setHours] = useState(0);
  const [selection, setSelection] = useState({
    value: section === "mine" || section === "my-tasks" || issue > 0 ? "mine" : "all",
    label: "",
  });
  const contributor = selection.value;
  const mine = contributor === "mine";
  // A receipt or My Tasks shortcut must still open the task list.
  const remembered = useTab();
  const [useShortcut, setUseShortcut] = useState(mine);
  const tab = useShortcut && remembered === tabs[2] ? tabs[0] : remembered;
  const [showMap, setShowMap] = useState(false);
  const showNetwork = tab === tabs[2];
  const network = useFactoryNetwork(showNetwork && !showMap);
  const people = contributors(feed, showNetwork ? network : undefined);
  const person = mine || contributor === "all" ? undefined : contributor;
  const personLabel = people.find(([key]) => key === person)?.[1];
  // Keep the receipt reachable even if the browser couldn't save its bookmark.
  const receiptNumber = mine && issue > 0 && query === `#${issue}` ? issue : undefined;
  const temporary = receiptNumber !== undefined && !bookmarks.includes(receiptNumber);
  const saved = temporary ? [issue, ...bookmarks] : bookmarks;
  const { resolved, resolving } = useBookmarkedIssues(feed, saved, temporary ? issue : undefined);
  const { lanes, dependencies, linkedPulls, activeCount, missing } = factory(
    feed,
    mine ? "My Tasks" : "Board",
    saved,
    resolved,
    githubAuth.signedIn ? githubAuth.user?.login : undefined,
  );
  const [focus, setFocus] = useState<Stage>();
  const searchRef = useRef<HTMLInputElement>(null);
  const shown: readonly Stage[] = focus ? [focus] : stages;
  const hasQuery = searchTokens(query).length > 0;
  const filteredLanes = filterLanes(lanes, {
    query, hours, linkedPulls, receiptNumber, contributor: person, sampleIssues: feed.sampleIssues,
  });
  const filteredMissing = hours ? [] : missing.filter(id => receiptNumber ? id === receiptNumber : matchesMissingIssue(id, query));
  const shownCount = shown.reduce((sum, stage) => sum + filteredLanes[stage].length, 0);
  const shownMissingCount = mine && !focus ? filteredMissing.length : 0;
  const totalVisible = shownCount + shownMissingCount;
  const totalAcrossStages = stages.reduce((sum, stage) => sum + filteredLanes[stage].length, 0)
    + (mine ? filteredMissing.length : 0);
  const matches = new Set<number>();
  if (showNetwork && contributor !== "all") {
    const login = githubAuth.signedIn && githubAuth.user?.login;
    const author = login && "github:" + login.toLowerCase();
    for (const node of network?.nodes ?? []) {
      const personal = (author && node.author === author) || (node.kind === "issue" && saved.includes(node.number));
      if (mine ? personal : node.human === person) matches.add(node.number);
    }
  }
  function clearSearch() {
    setQuery("");
    searchRef.current?.focus();
  }
  useEffect(() => {
    if (showMap) return;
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
  }, [query, showMap]);
  function ticket(item: Change | RoadmapItem, activity?: { stage: Stage; updatedAt: number }) {
    return <Ticket key={item.number} item={item} activity={activity} dependencies={dependencies} linkedPulls={linkedPulls} feed={feed} auth={githubAuth} />;
  }
  const body = (
    <>
      <div className="factory-search menu-bar" role="search">
        <input
          ref={searchRef}
          type="search"
          aria-label="Search factory tasks"
          placeholder="Title, #number or author…"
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
      {hasQuery && totalVisible === 0 ? (
        <div className="factory-empty">
          <p className="menu-aside">No matching tasks</p>
          <button type="button" className="menu-key" onClick={clearSearch}>Clear search</button>
        </div>
      ) : !totalAcrossStages ? (
        <p className="menu-aside mt-4">{mine && !saved.length && !hours
          ? "No tasks yet. Send /change <idea> in chat or use the Basement Idea Drop."
          : "No tasks match these filters."}</p>
      ) : (
        <>
          {mine && !focus && !!filteredMissing.length && (
            <TaskSection name={resolving ? "Checking status…" : "Status unknown · not in the current feed"} count={filteredMissing.length}>
              {filteredMissing.map(id => (
                <TaskRow key={id} item={{ number: id, title: "Issue #" + id, missing: true }} />
              ))}
            </TaskSection>
          )}
          {tab === tabs[1] ? (
            <TaskSection name="Latest issue and PR updates" count={shownCount}>
              {recentActivity(filteredLanes, linkedPulls, shown).map(row => ticket(row.item, row))}
              {!shownCount && <p className="menu-aside">No tasks here</p>}
            </TaskSection>
          ) : (!hasQuery || shownCount > 0) && (
            <div className="factory-lanes">
              {shown.map(stage => {
                const items = filteredLanes[stage];
                if ((mine || person) && !focus && !items.length) return null;
                return (
                  <TaskSection key={stage} name={stage} count={items.length}
                    description={mine && stage === "Shipped" ? "Completed issues" : descriptions[stage]}>
                    {items.length ? items.map(item => ticket(item)) : <p className="menu-aside">No tasks here</p>}
                  </TaskSection>
                );
              })}
            </div>
          )}
        </>
      )}
    </>
  );
  const activity = (
    <div ref={sizeFeedBacking} hidden={showMap}>
      <div className="factory-tools">
        <div className="factory-filters" role="group" aria-label="World feed">
          <div>
            <label htmlFor="factory-view">View</label>
            <div className="factory-select">
              <select id="factory-view" value={tab} onChange={event => {
                setUseShortcut(false);
                select(tabs[event.target.selectedIndex]);
              }}>
                {tabs.map(name => <option key={name}>{name}</option>)}
              </select>
            </div>
          </div>
          <div>
            <label htmlFor="factory-contributor">Contributor</label>
            <div className="factory-select">
              <select id="factory-contributor" value={contributor} onChange={({ currentTarget }) => {
                setSelection({ value: currentTarget.value, label: currentTarget.selectedOptions[0].label });
              }}>
                <option value="all">All contributors</option>
                <option value="mine">Mine ({activeCount} active)</option>
                {person && !personLabel && <option value={person}>{selection.label}</option>}
                {people.map(([key, name]) => <option key={key} value={key}>{name}</option>)}
              </select>
              {/* Native selects can't wrap long names. Keep the picker as the only hit target. */}
              {person && <span aria-hidden="true">{personLabel ?? selection.label}</span>}
            </div>
          </div>
          {!showNetwork && <>
            <div>
              <label htmlFor="factory-time-range">Time range</label>
              <div className="factory-select">
                <select id="factory-time-range" value={hours} onChange={event => setHours(Number(event.currentTarget.value))}>
                  <option value={0}>All time</option>
                  <option value={24}>Last 24 hours</option>
                  <option value={1}>Last hour</option>
                </select>
              </div>
            </div>
            <div>
              <label htmlFor="factory-stage">Stage</label>
              <div className="factory-select">
                <select id="factory-stage" value={focus ?? ""} onChange={({ currentTarget }) => {
                  setFocus(stages.find(stage => stage === currentTarget.value));
                }}>
                  <option value="">All stages ({totalAcrossStages})</option>
                  {stages.map(stage => (
                    <option key={stage} value={stage}>{stage} ({filteredLanes[stage].length})</option>
                  ))}
                </select>
              </div>
            </div>
          </>}
        </div>
        {mine && (
          <span className="factory-save-status">
            {temporary ? "Not saved on this browser" : githubAuth.signedIn ? "Your GitHub tasks & bookmarks" : "Saved on this browser"}
          </span>
        )}
        {openIdeaIntake && <ProposeIdea open={openIdeaIntake} />}
      </div>
      {githubAuth.configured && !githubAuth.signedIn && (
        <div className="factory-auth-bar" data-testid="world-feed-github-auth">
          <span className="menu-note">Sign in to submit ideas and comment on open issues and PRs as yourself</span>
          <button type="button" className="menu-key" onClick={() => githubAuth.signIn("/?open=world-feed")}>
            Sign in with GitHub
          </button>
        </div>
      )}
      {showNetwork ? (
        <AgentNetwork key={contributor} network={network} matches={contributor === "all" ? undefined : matches} />
      ) : body}
    </div>
  );
  return (
    <MenuSheet title="Devin World Feed" eyebrow={"Software factory · " + feedSource(feed)} onClose={onClose}>
      <MenuTabs label="World feed sections">
        <button type="button" aria-pressed={!showMap} onClick={() => setShowMap(false)}>Activity</button>
        <button type="button" aria-pressed={showMap} onClick={() => setShowMap(true)}>Factory map</button>
      </MenuTabs>
      {activity}
      {showMap && <FactoryMap />}
    </MenuSheet>
  );
}

const radius = 9;
const arc = 0.96;
const width = 1728;
const height = 600;
const stageColors: Record<Stage | ActivityStage, string> = {
  Closed: "#e5cbd6", Reopened: "#85e7f8",
  "PR opened": "#c6b2ff", "Checks passed": "#d4baff", "Checks canceled": "#ffda83",
  Intake: "#85e7f8", Blocked: "#ffb398", Queued: "#ffda83", Building: "#88caff", "Open PR": "#c6b2ff",
  "Checks pending": "#a6dfff", "Needs Fix": "#ff9e98", "Ready / In Review": "#d4baff", Shipped: "#74f4ca", Declined: "#e5cbd6",
};
const clock = new Intl.DateTimeFormat(undefined, { hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
const day = new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric" });

function display(feed: Feed) {
  const { rows, lanes, dependencies } = wallActivity(feed);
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
    c.font = "bold 61px sans-serif";
    c.fillText("Factory activity", 52, 76);
    c.fillStyle = feed.sampleIssues || feed.samplePulls ? "#ffce86" : "#b2e4ff";
    c.font = "bold 27px monospace";
    c.fillText("DEVIN WORLD FEED · " + feedSource(feed).toUpperCase(), 55, 119, 510);

    c.textAlign = "center";
    stages.forEach((stage, index) => {
      const x = 610 + index % 5 * 214;
      const y = 23 + Math.floor(index / 5) * 56;
      const color = stageColors[stage];
      c.fillStyle = color + "1c";
      c.beginPath();
      c.roundRect(x, y, 204, 48, 10);
      c.fill();
      c.fillStyle = color;
      c.font = "bold 30px sans-serif";
      const label = stage === "Ready / In Review" ? "In Review" : stage === "Checks pending" ? "Pending" : stage;
      c.fillText(lanes[stage].length + " " + label, x + 102, y + 35, 182);
    });
    c.textAlign = "left";
    if (!rows.length) {
      c.fillStyle = "#b2e4ff";
      c.font = "bold 44px sans-serif";
      c.fillText("Waiting for the next stage change", 54, 320);
    }
    rows.forEach(({ item, stage, at }, i) => {
      const y = 146 + i * 110;
      const color = stageColors[stage];
      c.fillStyle = "#90c2ff44";
      c.fillRect(52, y, width - 104, 2);
      if (i < rows.length - 1) c.fillRect(208, y + 55, 5, 110);
      c.fillStyle = color;
      c.beginPath();
      c.arc(210, y + 55, i === 0 ? 15 : 10, 0, Math.PI * 2);
      c.fill();
      c.font = "bold 38px monospace";
      c.fillText(clock.format(at), 1534, y + 52, 132);
      c.fillStyle = "#b3d6ee";
      c.font = "30px sans-serif";
      c.fillText(day.format(at), 1535, y + 88, 132);
      c.fillStyle = color + "88";
      c.font = "bold 54px monospace";
      c.fillText("0" + (i + 1), 78, y + 74);
      c.fillStyle = color;
      c.font = "bold 37px sans-serif";
      c.fillText("→ " + stage, 250, y + 69, 344);
      c.fillStyle = "#f2faff";
      c.font = "bold 42px sans-serif";
      c.fillText(clipTitle(c, cleanIdeaTitle(item.title), 880), 625, y + 50);
      c.font = "30px monospace";
      c.fillStyle = "#aedaf3";
      const name = contributorName(item);
      const detail = "area" in item
        ? "Issue #" + item.number + " · " + item.area
          + (name ? " · Requested by: " + name : "")
          + item.dependsOn.filter(id => dependencies.get(id) !== "done").map(id => "   ← #" + id).join("")
        : "PR #" + item.number + (name ? " · @" + name : "");
      c.fillText(clipTitle(c, detail, 880), 625, y + 89);
    });
  });
  // View the inside of a cylinder, reading left to right.
  texture.repeat.x = -1;
  texture.offset.x = 1;
  return texture;
}

function Wall() {
  const feed = useWorldFeed();
  const screen = usePainting(useCallback(() => display(feed), [feed]));
  return (
    <group position={[0, 2.57, radius]}>
      <mesh name="world-feed-display">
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
  Overlay: props => <CommentForms><FeedOverlay {...props} /></CommentForms>,
});
