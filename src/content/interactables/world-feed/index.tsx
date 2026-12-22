"use client";

import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { BackSide } from "three";
import {
  areas, defineInteractable, MAX_GITHUB_COMMENT_LENGTH, MenuRule, MenuSheet, MenuTabs, paint, postGitHubComment, repoUrl,
  useBookmarkedIssues, useGitHubAuth, usePainting, useWorldFeed, useCozySfx,
  useFactoryNotifications, useSubmittedIssues, type Change, type InteractableOverlayProps, type RoadmapItem,
} from "@sdk";
import {
  factory, feedSource, filterLanes, matchesMissingIssue, matchesSearch, pullLabel, pullStage, searchTokens, stages,
  type Feed, type Stage,
} from "./factory";
import { HealthPanel } from "./HealthPanel";
import { RegressionReview } from "./RegressionReview";
import { factoryHealth } from "./health";
import { clipTitle, dashboard, ribbon } from "./healthWall";
import "./board.css";

// Share the guest's view between the DOM and Fiber roots.
const tabs = ["All", "PRs", "Roadmap", "Health"] as const;
let selected: typeof tabs[number] = "All";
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
  return useSyncExternalStore(subscribe, () => selected, () => "All" as const);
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
  Shipped: "Merged pull requests",
};

function CommentComposer({
  number,
  signedIn,
  author,
  onSignIn,
}: {
  number: number;
  signedIn: boolean;
  author?: string;
  onSignIn: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [body, setBody] = useState("");
  const [sending, setSending] = useState(false);
  const [error, setError] = useState("");
  const [postedUrl, setPostedUrl] = useState("");
  const trimmed = body.trim();
  const valid = trimmed.length >= 2 && body.length <= MAX_GITHUB_COMMENT_LENGTH;

  async function onSubmit(event: React.FormEvent) {
    event.preventDefault();
    if (sending || !valid || !signedIn) return;
    setSending(true);
    setError("");
    try {
      const result = await postGitHubComment(number, trimmed);
      setBody("");
      setOpen(false);
      setPostedUrl(result.url);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Unable to post comment right now.");
    } finally {
      setSending(false);
    }
  }

  return (
    <div className="factory-comment">
      {!open ? (
        signedIn && author ? (
          <div className="factory-comment-actions">
            <button
              type="button"
              className="menu-key"
              onClick={() => {
                setOpen(true);
                setError("");
              }}
            >
              Comment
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
            placeholder={author ? "Comment as @" + author + "…" : "Your comment…"}
            value={body}
            onChange={event => {
              setBody(event.target.value);
              setError("");
            }}
          />
          {error && <p role="alert" className="menu-note mt-1 text-[#912f27]">{error}</p>}
          <div className="factory-comment-actions">
            {signedIn ? (
              <button type="submit" className="menu-key" disabled={sending || !valid}>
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
              onClick={() => {
                setOpen(false);
                setError("");
              }}
            >
              Cancel
            </button>
          </div>
        </form>
      )}
    </div>
  );
}

function Card({ item, dependencies, linkedPulls, feed, auth, onReview }: {
  item: Change | RoadmapItem;
  dependencies: ReturnType<typeof factory>["dependencies"];
  linkedPulls: ReturnType<typeof factory>["linkedPulls"];
  feed: Feed;
  auth: ReturnType<typeof useGitHubAuth>;
  onReview: (number: number) => void;
}) {
  const issue = "area" in item;
  const sample = issue && feed.sampleIssues;
  const prs = issue && !sample ? (linkedPulls.get(item.number) ?? []) : [];
  const reviews = feed.samplePulls ? [] : (issue ? prs : [item]).filter(pr =>
    pr.state === "open" && !pr.merged && !pr.draft && pr.regressionAlert,
  );
  const commentable = auth.configured && item.state === "open" && (issue ? !sample : !feed.samplePulls && !item.merged && !reviews.length);
  const linkedIssues = !issue ? (item.linkedIssues ?? []) : [];
  const heading = (
    <>
      <span className="flex items-center justify-between gap-1 font-mono text-xs font-bold">
        #{item.number}
        <span className="text-right font-sans">{issue ? item.area : "Pull request"}{!sample && " ↗"}</span>
      </span>
      <strong>{item.title}</strong>
    </>
  );
  return (
    <article className="factory-ticket">
      {sample ? <div>{heading}</div> : (
        <a href={item.url} target="_blank" rel="noopener noreferrer">{heading}</a>
      )}
      {issue && !sample && item.state === "open" && !prs.length && (
        <p className="menu-note mt-2">{feed.samplePulls ? "Only archived PRs in this feed" : "No linked PR in this feed"}</p>
      )}
      {issue && (!!item.dependsOn.length || !!prs.length) && (
        <div className="mt-2 flex flex-wrap gap-1">
          {prs.map(pr => (
            <a key={pr.number} data-link="status" data-stage={pr.merged ? "Shipped" : pullStage(pr)}
              href={pr.url} target="_blank" rel="noopener noreferrer">
              PR #{pr.number} · {pullLabel(pr)} ↗
            </a>
          ))}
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
      {reviews.map(pr => (
        <p key={"reg-" + pr.number} className="menu-note mt-2 break-words text-[var(--berry)]">
          Merge paused · {pr.regressionAlert?.summary}{" "}
          <button type="button" className="menu-key mt-1" onClick={() => onReview(pr.number)}>
            Approve or object on PR #{pr.number}
          </button>
        </p>
      ))}
      {issue && item.attentionQuestion && (
        <p className="menu-note mt-2 break-words text-[var(--berry)]">
          Needs input · @{item.attentionQuestion.author}: “{item.attentionQuestion.snippet}”{" "}
          <a href={repoUrl + "/issues/" + item.number + "#new_comment_field"} target="_blank" rel="noopener noreferrer" className="underline">
            Reply ↗
          </a>
        </p>
      )}
      {issue && item.requester && <p className="menu-note mt-2 break-words">Requested by: {item.requester}</p>}
      <p className="menu-note mt-2">{sample ? "Sample issue" : "@" + item.author}</p>
      {commentable && (
        <CommentComposer
          number={item.number}
          signedIn={auth.signedIn}
          author={auth.user?.login}
          onSignIn={() => auth.signIn("/?open=world-feed")}
        />
      )}
    </article>
  );
}

function FeedOverlay({ onClose, section }: InteractableOverlayProps) {
  const feed = useWorldFeed();
  const githubAuth = useGitHubAuth();
  const { unreadCount, notifications, markNotificationSeen } = useFactoryNotifications();
  const reviews = notifications.filter(item => item.kind === "pr_regression");
  const [review, setReview] = useState(() => Number(section?.match(/^review-(\d+)$/)?.[1]) || undefined);
  const bookmarks = useSubmittedIssues();
  const receipt = section?.startsWith("#") ? Number(section.slice(1)) : 0;
  const issue = Number.isSafeInteger(receipt) && receipt > 0 ? receipt : 0;
  const [query, setQuery] = useState(issue ? `#${issue}` : "");
  const [mine, setMine] = useState(section === "mine" || !!issue);
  // Keep the receipt reachable even if the browser couldn't save its bookmark.
  const receiptNumber = mine && issue > 0 && query === `#${issue}` ? issue : undefined;
  const temporary = receiptNumber !== undefined && !bookmarks.includes(receiptNumber);
  const saved = temporary ? [issue, ...bookmarks] : bookmarks;
  const { resolved, resolving } = useBookmarkedIssues(feed, saved, temporary ? issue : undefined);
  const tab = useTab();
  const { lanes, dependencies, linkedPulls, activeCount, missing } = factory(
    feed,
    mine ? "My Tasks" : tab === "Health" ? "All" : tab,
    saved,
    resolved,
  );
  const [focus, setFocus] = useState<Stage>();
  const [area, setArea] = useState<RoadmapItem["area"]>();
  const searchRef = useRef<HTMLInputElement>(null);
  const latest = feed.pulls[0];
  const shown: readonly Stage[] = focus ? [focus] : stages;
  const hasQuery = searchTokens(query).length > 0;
  const filteredLanes = filterLanes(lanes, { query, area, linkedPulls, receiptNumber });
  const closed = feed.issues.filter(item =>
    item.state === "closed"
    && (!area || item.area === area)
    && matchesSearch(item, query, linkedPulls),
  );
  const filteredMissing = missing.filter(id => receiptNumber ? id === receiptNumber : matchesMissingIssue(id, query));
  const shownOpenCount = shown.reduce((sum, stage) => sum + filteredLanes[stage].length, 0);
  const shownClosedCount = !mine && tab === "Roadmap" && !focus ? closed.length : 0;
  const shownMissingCount = mine && !focus ? filteredMissing.length : 0;
  const totalVisible = shownOpenCount + shownClosedCount + shownMissingCount;
  const totalAcrossStages = stages.reduce((sum, stage) => sum + filteredLanes[stage].length, 0)
    + (!mine && tab === "Roadmap" ? closed.length : 0)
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
  function openReview(number: number) {
    const notification = reviews.find(item => item.pull.number === number);
    if (notification) void markNotificationSeen(notification);
    setReview(number);
  }
  if (review) {
    const pull = !feed.samplePulls && feed.pulls.find(pr => pr.number === review && pr.state === "open" && !pr.merged && !pr.draft);
    return (
      <MenuSheet title={"Review PR #" + review} eyebrow="Software factory · Merge check" onClose={onClose}>
        {pull && pull.regressionAlert ? (
          <RegressionReview key={pull.regressionAlert.headSha + pull.regressionAlert.updatedAt}
            pull={pull} alert={pull.regressionAlert} auth={githubAuth} />
        ) : (
          <p role="status">
            {feed.samplePulls ? "Waiting for the live feed." : "No active merge check for this PR in the latest feed."}{" "}
            <a className="underline" href={repoUrl + "/pull/" + review} target="_blank" rel="noopener noreferrer">Check GitHub ↗</a>
          </p>
        )}
        <button type="button" className="factory-signin-link mt-4" onClick={() => setReview(undefined)}>Back to World Feed</button>
      </MenuSheet>
    );
  }
  function ticket(item: Change | RoadmapItem) {
    return <Card key={item.number} item={item} dependencies={dependencies} linkedPulls={linkedPulls} feed={feed} auth={githubAuth} onReview={openReview} />;
  }
  const body = !mine && tab === "Health" ? <HealthPanel feed={feed} /> : (
    <>
      <div className="factory-search menu-bar" role="search">
        <input
          ref={searchRef}
          type="search"
          aria-label="Search factory tasks"
          placeholder="Search tasks, #number, area, or author…"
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
      {!mine && tab === "Roadmap" && (
        <div className="factory-areas" role="group" aria-label="Filter roadmap by area">
          {areas.filter(name => feed.issues.some(item => item.area === name)).map(name => (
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
          {mine && !saved.length && !reviews.length && (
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
          {(!hasQuery || shownOpenCount > 0) && (
            <div className="factory-lanes">
              {shown.map(stage => {
                const items = filteredLanes[stage];
                if (mine && !focus && !items.length) return null;
                return (
                  <section key={stage} data-stage={stage} data-empty={!items.length}>
                    <h3>{stage}</h3>
                    <p className="menu-note">{mine && stage === "Shipped" ? "Completed issues" : descriptions[stage]}</p>
                    <div className="factory-cards">
                      {items.length ? items.map(ticket) : <p className="menu-aside">No tasks here</p>}
                    </div>
                  </section>
                );
              })}
            </div>
          )}
          {!mine && tab === "Roadmap" && !focus && !!closed.length && (
            <>
              <MenuRule>Completed issues</MenuRule>
              <div className="factory-cards">{closed.map(ticket)}</div>
            </>
          )}
        </>
      )}
    </>
  );
  return (
    <MenuSheet title="Devin World Feed" eyebrow={"Software factory · " + feedSource(feed)} onClose={onClose}>
      <div className="factory-tools">
        <MenuTabs label="World feed">
          {[...tabs, "My Tasks" as const].map(name => (
            <button key={name} aria-pressed={name === "My Tasks" ? mine : !mine && !focus && tab === name} onClick={() => {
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
      {githubAuth.configured && (
        <div className="factory-auth-bar" data-testid="world-feed-github-auth">
          {githubAuth.signedIn && githubAuth.user ? (
            <>
              <span>Signed in as <strong>@{githubAuth.user.login}</strong></span>
              <button type="button" className="menu-key" onClick={() => void githubAuth.signOut()}>
                Sign out
              </button>
            </>
          ) : (
            <>
              <span className="menu-note">Sign in to post issues and comment on open PRs as yourself</span>
              <button type="button" className="menu-key" onClick={() => githubAuth.signIn("/?open=world-feed")}>
                Sign in with GitHub
              </button>
            </>
          )}
        </div>
      )}
      {mine && reviews.map(({ pull }) => (
        <button type="button" key={pull.number} className="menu-key mt-2 w-full break-words" onClick={() => openReview(pull.number)}>
          Merge paused · Approve or object on PR #{pull.number}: {pull.title}
        </button>
      ))}
      {body}
    </MenuSheet>
  );
}

const radius = 9;
const arc = 0.96;
const width = 1728;
const height = 600;
const tabX = 820;
const tabWidth = 216;

function display(feed: Feed, tab: typeof selected, page: number) {
  const health = factoryHealth(feed);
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
    ribbon(c, health);
    if (tab === "Health") return dashboard(c, health);
    const { lanes, dependencies } = factory(feed, tab);
    // Show one entry per active stage first. Guests with reduced motion
    // stay on this first page, even when the intake lane has many items.
    const items = stages.flatMap(stage => lanes[stage].map((item, index) => ({ stage, item, index })))
      .sort((a, b) => a.index - b.index);
    const start = page * 3 % Math.max(1, items.length);
    c.font = "bold 30px sans-serif";
    stages.forEach((stage, index) => {
      const column = (width - 110) / stages.length;
      c.fillStyle = ["#89fffa", "#ffae9a", "#ffda83", "#84deff", "#ffda83", "#b1d6ff", "#ffae9a", "#c6acff", "#79ffe5"][index];
      const label = stage === "Ready / In Review" ? "In Review" : stage === "Checks pending" ? "Pending" : stage;
      c.fillText(lanes[stage].length + " " + label, 58 + index * column, 241, column - 12);
    });
    if (!items.length) c.fillText("Propose an Idea on GitHub ↗", 65, 300);
    for (let i = 0; i < Math.min(3, items.length); i++) {
      const { item, stage } = items[(start + i) % items.length];
      const y = 258 + i * 108;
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
        ? item.area + (item.requester ? "   Requested by: " + item.requester : "") + item.dependsOn.filter(id => dependencies.get(id) !== "done").map(id => "   ← #" + id).join("")
        : "@" + item.author;
      c.fillText(detail, 350, y + 89, 1290);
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
    if (tab === "Health" || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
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
