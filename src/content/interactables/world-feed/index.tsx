"use client";

import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { BackSide } from "three";
import {
  areas, defineInteractable, MenuRule, MenuSheet, MenuTabs, paint, repoUrl, usePainting, useWorldFeed, useCozySfx,
  useSubmittedIssues, type Change, type InteractableOverlayProps, type RoadmapItem,
} from "@sdk";
import {
  factory, feedSource, filterLanes, matchesMissingIssue, matchesSearch, pullLabel, pullStage, searchTokens, stages,
  type Feed, type Stage,
} from "./factory";
import { computeFactoryHealth } from "./health";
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

function Card({ item, dependencies, linkedPulls, feed }: {
  item: Change | RoadmapItem;
  dependencies: ReturnType<typeof factory>["dependencies"];
  linkedPulls: ReturnType<typeof factory>["linkedPulls"];
  feed: Feed;
}) {
  const issue = "area" in item;
  const sample = issue && feed.sampleIssues;
  const prs = issue && !sample ? (linkedPulls.get(item.number) ?? []) : [];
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
      <p className="menu-note mt-2">{sample ? "Sample issue" : "@" + item.author}</p>
    </article>
  );
}

function HealthPanel({ feed }: { feed: Feed }) {
  const health = computeFactoryHealth(feed);
  const maxBucket = Math.max(1, ...health.throughputBuckets.map(b => b.count));
  const statusTone = health.status === "Healthy" ? "ok" : health.status === "Busy" ? "warn" : "alert";
  const ciTone = health.ciPassRate >= 85 ? "ok" : health.ciPassRate >= 60 ? "warn" : "alert";
  const fixTone = health.needsFixCount === 0 ? "ok" : health.needsFixCount < 3 ? "warn" : "alert";

  return (
    <div className="factory-health" aria-label="Factory health monitor">
      <div className="factory-health-kpis">
        <div className="factory-kpi" data-tone={statusTone}>
          <span className="menu-caption">Factory Status</span>
          <strong>{health.status}</strong>
          <span className="menu-note">
            {health.redMinutes && health.redMinutes > 0
              ? `Main red ${health.redMinutes}m`
              : "Main branch green"}
          </span>
        </div>
        <div className="factory-kpi">
          <span className="menu-caption">Throughput</span>
          <strong className="tabular-nums">{health.mergesPerHour.toFixed(1)}/hr</strong>
          <span className="menu-note">{health.shippedCount} merged in feed</span>
        </div>
        <div className="factory-kpi" data-tone={ciTone}>
          <span className="menu-caption">CI Pass Rate</span>
          <strong className="tabular-nums">{health.ciPassRate}%</strong>
          <span className="menu-note">{health.openPrCount} open PRs</span>
        </div>
        <div className="factory-kpi" data-tone={fixTone}>
          <span className="menu-caption">Queue &amp; WIP</span>
          <strong className="tabular-nums">{health.wipCount} WIP · {health.queuedCount} queued</strong>
          <span className="menu-note">
            {health.queueMinutes !== null ? `Wait ~${health.queueMinutes}m · ` : ""}
            {health.needsFixCount} needs fix
          </span>
        </div>
      </div>

      <div className="factory-health-panels">
        <section className="factory-health-panel">
          <MenuRule>Shipping Throughput</MenuRule>
          <p className="menu-note">Merged PR cadence across recent time windows</p>
          <svg className="factory-chart" viewBox="0 0 360 126" role="img" aria-label="Merged PR throughput chart">
            {health.throughputBuckets.map((bucket, idx) => {
              const barH = Math.max(6, Math.round((bucket.count / maxBucket) * 76));
              const x = 14 + idx * 56;
              const y = 96 - barH;
              return (
                <g key={bucket.label}>
                  <rect x={x} y={y} width={38} height={barH} rx={4} fill={idx === 5 ? "#193e34" : "#36624d"} />
                  <text x={x + 19} y={y - 5} textAnchor="middle" fontSize="11" fontFamily="monospace" fill="#503522">
                    {bucket.count}
                  </text>
                  <text x={x + 19} y={114} textAnchor="middle" fontSize="11" fontFamily="monospace" fill="#6f4d35">
                    {bucket.label}
                  </text>
                </g>
              );
            })}
          </svg>
        </section>

        <section className="factory-health-panel">
          <MenuRule>Factory Optimizations ({health.optimizationShare}%)</MenuRule>
          <p className="menu-note">CI speed, merge train, security, and agent tooling work</p>
          {health.optimizations.length === 0 ? (
            <p className="menu-aside mt-2">No factory optimization items in the current feed.</p>
          ) : (
            health.optimizations.map(item => (
              <div key={item.number} className="menu-row">
                <div className="min-w-0 flex-1">
                  <strong>
                    <a href={item.url} target="_blank" rel="noopener noreferrer">
                      #{item.number} {item.title} ↗
                    </a>
                  </strong>
                  <p className="menu-note">
                    {"area" in item ? `${item.area} · ${item.status}` : item.merged ? "Shipped PR" : pullLabel(item)}
                  </p>
                </div>
              </div>
            ))
          )}
        </section>
      </div>
    </div>
  );
}

function FeedOverlay({ onClose, section }: InteractableOverlayProps) {
  const feed = useWorldFeed();
  const saved = useSubmittedIssues();
  const [mine, setMine] = useState(section === "mine");
  const tab = useTab();
  const boardTab = tab === "Health" ? "All" : tab;
  const { lanes, dependencies, linkedPulls, activeCount, missing } = factory(feed, mine ? "My Tasks" : boardTab, saved);
  const [focus, setFocus] = useState<Stage>();
  const [area, setArea] = useState<RoadmapItem["area"]>();
  const [query, setQuery] = useState("");
  const searchRef = useRef<HTMLInputElement>(null);
  const latest = feed.pulls[0];
  const shown: readonly Stage[] = focus ? [focus] : stages;
  const hasQuery = searchTokens(query).length > 0;
  const filteredLanes = filterLanes(lanes, { query, area, linkedPulls });
  const closed = feed.issues.filter(item =>
    item.state === "closed"
    && (!area || item.area === area)
    && matchesSearch(item, query, linkedPulls),
  );
  const filteredMissing = missing.filter(id => matchesMissingIssue(id, query));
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
      if (!query) return;
      event.preventDefault();
      event.stopPropagation();
      setQuery("");
      searchRef.current?.focus();
    }
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [query]);
  function ticket(item: Change | RoadmapItem) {
    return <Card key={item.number} item={item} dependencies={dependencies} linkedPulls={linkedPulls} feed={feed} />;
  }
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
            }}>{name}{name === "My Tasks" && <span aria-label={activeCount + " active"}> ({activeCount})</span>}</button>
          ))}
        </MenuTabs>
        {mine ? <span className="factory-latest">Saved on this browser</span> : latest && <a className="factory-latest" href={latest.url} target="_blank" rel="noopener noreferrer">
          {feed.samplePulls ? "Archived PR" : "Recently updated PR"} #{latest.number} ↗
        </a>}
        <a className="menu-action grid place-items-center" href={repoUrl + "/issues/new"} target="_blank" rel="noopener noreferrer">
          Propose an Idea ↗
        </a>
      </div>
      {!mine && tab === "Health" ? (
        <HealthPanel feed={feed} />
      ) : (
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
              {mine && !saved.length && (
                <p className="menu-aside mt-4">No bookmarks yet. Send /triage &lt;idea&gt; in chat or use the Basement Idea Drop.</p>
              )}
              {mine && !focus && !!filteredMissing.length && (
                <>
                  <MenuRule>Status unknown · not in the current feed</MenuRule>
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
      )}
    </MenuSheet>
  );
}

const radius = 9;
const arc = 0.96;
const width = 1728;
const height = 600;
const tabX = 768;
const tabWidth = 232;

function display(feed: Feed, tab: typeof selected, page: number) {
  const boardTab = tab === "Health" ? "All" : tab;
  const { lanes, dependencies } = factory(feed, boardTab);
  const health = computeFactoryHealth(feed);
  // Show one entry per active stage first. Guests with reduced motion
  // stay on this first page, even when the intake lane has many items.
  const items = stages.flatMap(stage => lanes[stage].map((item, index) => ({ stage, item, index })))
    .sort((a, b) => a.index - b.index);
  const start = page * 3 % Math.max(1, items.length);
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
    c.font = "bold 52px sans-serif";
    c.fillText("Devin World Feed", 52, 72);
    c.fillStyle = feed.sampleIssues || feed.samplePulls ? "#ffce86" : "#69ffe4";
    c.font = "bold 26px monospace";
    c.fillText(feedSource(feed).toUpperCase(), 54, 114);

    // Compact live factory health & throughput ribbon visible on the 3D display on every tab
    const statusColor = health.status === "Healthy" ? "#69ffe4" : health.status === "Busy" ? "#ffda83" : "#ff8b7b";
    c.fillStyle = "#0e2948cc";
    c.beginPath();
    c.roundRect(496, 30, 256, 96, 16);
    c.fill();
    c.strokeStyle = statusColor;
    c.lineWidth = 3;
    c.stroke();
    c.fillStyle = statusColor;
    c.beginPath();
    c.arc(522, 58, 9, 0, Math.PI * 2);
    c.fill();
    c.font = "bold 24px monospace";
    c.fillText(health.status === "Needs Attention" ? "ATTN" : health.status.toUpperCase(), 540, 67);
    c.fillStyle = "#e6f6ff";
    c.font = "bold 22px monospace";
    c.fillText(`${health.mergesPerHour.toFixed(1)}/hr · CI ${health.ciPassRate}%`, 514, 108, 224);

    tabs.forEach((name, i) => {
      const x = tabX + i * tabWidth;
      c.fillStyle = tab === name ? "#7af7ec" : "#38486d";
      c.beginPath();
      c.roundRect(x, 31, tabWidth - 12, 94, 19);
      c.fill();
      c.fillStyle = tab === name ? "#0c2240" : "#e6f6ff";
      c.font = "bold 42px sans-serif";
      c.textAlign = "center";
      c.fillText(name, x + tabWidth / 2 - 6, 94);
    });
    c.textAlign = "left";
    c.font = "bold 30px sans-serif";
    stages.forEach((stage, index) => {
      const column = (width - 110) / stages.length;
      c.fillStyle = ["#89fffa", "#ffae9a", "#ffda83", "#84deff", "#ffda83", "#b1d6ff", "#ffae9a", "#c6acff", "#79ffe5"][index];
      const label = stage === "Ready / In Review" ? "In Review" : stage === "Checks pending" ? "Pending" : stage;
      c.fillText(lanes[stage].length + " " + label, 58 + index * column, 189, column - 12);
    });

    if (tab === "Health") {
      // Dedicated 3D Factory Health & Throughput Dashboard
      c.fillStyle = "#90c2ff44";
      c.fillRect(52, 214, width - 104, 3);

      // Left panel: Throughput Bar Chart
      c.fillStyle = "#89ffea";
      c.font = "bold 34px monospace";
      c.fillText("SHIPPING THROUGHPUT (MERGED PRS)", 58, 266);
      const maxBucket = Math.max(1, ...health.throughputBuckets.map(b => b.count));
      health.throughputBuckets.forEach((bucket, idx) => {
        const bx = 66 + idx * 124;
        const barH = Math.max(14, Math.round((bucket.count / maxBucket) * 195));
        const by = 505 - barH;
        c.fillStyle = idx === 5 ? "#69ffe4" : "#38a3b8";
        c.beginPath();
        c.roundRect(bx, by, 84, barH, 10);
        c.fill();
        c.fillStyle = "#ecfaff";
        c.font = "bold 30px monospace";
        c.textAlign = "center";
        c.fillText(String(bucket.count), bx + 42, by - 12);
        c.fillStyle = "#9dddf7";
        c.font = "bold 26px monospace";
        c.fillText(bucket.label, bx + 42, 548);
      });
      c.textAlign = "left";

      // Right panel: Factory Optimizations & Telemetry
      c.fillStyle = "#ffda83";
      c.font = "bold 34px monospace";
      c.fillText(`FACTORY OPTIMIZATIONS (${health.optimizationShare}% SHARE)`, 860, 266);
      c.fillStyle = "#9dddf7";
      c.font = "bold 28px monospace";
      const queueLabel = health.queueMinutes !== null ? `QUEUE ~${health.queueMinutes}m` : `QUEUED ${health.queuedCount}`;
      c.fillText(`WIP ${health.wipCount}  ·  ${queueLabel}  ·  NEEDS FIX ${health.needsFixCount}`, 860, 312);

      const opts = health.optimizations.slice(0, 3);
      if (!opts.length) {
        c.fillStyle = "#ecfaff";
        c.font = "bold 34px sans-serif";
        c.fillText("All factory pipelines nominal", 860, 390);
      } else {
        opts.forEach((opt, idx) => {
          const y = 342 + idx * 78;
          c.fillStyle = "#90c2ff33";
          c.fillRect(860, y, 810, 2);
          c.fillStyle = "#79ffe5";
          c.font = "bold 30px monospace";
          c.fillText("#" + opt.number, 860, y + 48);
          c.fillStyle = "#ecfaff";
          c.font = "bold 32px sans-serif";
          let title = opt.title;
          while (c.measureText(title).width > 670) title = title.slice(0, -1);
          c.fillText(title + (title.length < opt.title.length ? "…" : ""), 985, y + 48);
        });
      }
      return;
    }

    if (!items.length) c.fillText("Propose an Idea on GitHub ↗", 65, 300);
    for (let i = 0; i < Math.min(3, items.length); i++) {
      const { item, stage } = items[(start + i) % items.length];
      const y = 216 + i * 123;
      c.fillStyle = "#90c2ff44";
      c.fillRect(52, y, width - 104, 3);
      c.fillStyle = "#79ffe5";
      c.font = "bold 47px monospace";
      c.fillText("#" + item.number, 60, y + 55);
      c.font = "bold 33px monospace";
      c.fillText(stage.toUpperCase(), 60, y + 98, 246);
      c.font = "bold 49px sans-serif";
      c.fillStyle = "#ecfaff";
      let title = item.title;
      while (c.measureText(title).width > 1260) title = title.slice(0, -1);
      c.fillText(title + (title.length < item.title.length ? "…" : ""), 350, y + 55);
      c.font = "34px monospace";
      c.fillStyle = "#9dddf7";
      const detail = "area" in item
        ? item.area + item.dependsOn.filter(id => dependencies.get(id) !== "done").map(id => "   ← #" + id).join("")
        : "@" + item.author;
      c.fillText(detail, 350, y + 98, 1290);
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
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const timer = window.setInterval(() => setPage(previous => previous + 1), 7200);
    return () => window.clearInterval(timer);
  }, []);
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
