import { useState } from "react";
import { isRepositoryOwner, MenuRule, MenuTabs, publicBlockReason, useGitHubAuth } from "@sdk";
import { TriagePanel } from "./TriagePanel";
import { factory, type Feed } from "./factory";
import { TaskRow, TaskSection } from "./TaskList";
import { factoryHealth, type Health } from "./health";
import { attentionItems } from "./triage";

function Throughput({ buckets, peak, hasMergeTimes, reportBuckets }: Health) {
  return (
    <svg viewBox="0 0 360 146" className="factory-chart" role="img"
      aria-label={(hasMergeTimes ? "Merged PRs" : "Merged PR updates") + " per 20 minutes, oldest first: " + buckets.join(", ")}>
      {[36, 76, 116].map(y => <path key={y} d={`M0 ${y}h360`} stroke="var(--hairline)" />)}
      {buckets.map((count, i) => {
        const h = count / peak * 88;
        return (
          <g key={i} transform={`translate(${30 + i * 60} 116)`}>
            <rect x="-20" y={-h} width="40" height={h} rx="3" fill={i === 5 ? "var(--berry)" : "var(--pine)"} />
            <text y={-h - 6} textAnchor="middle">{count}</text>
          </g>
        );
      })}
      <text y="137">2h ago</text>
      <text x="180" y="137" textAnchor="middle">1h ago</text>
      <text x="360" y="137" textAnchor="end">{reportBuckets ? "Report" : "Now"}</text>
    </svg>
  );
}

export function HealthPanel({ feed }: { feed: Feed }) {
  const [view, setView] = useState("Metrics");
  const attention = attentionItems(feed);
  const liveAttention = !feed.sampleIssues || !feed.samplePulls;
  return (
    <section className="factory-health" aria-label="Factory health">
      <MenuTabs label="Health view">
        {["Metrics", "Triage", "Attention"].map(name => (
          <button key={name} aria-pressed={view === name} onClick={() => setView(name)}>
            {name === "Attention" && liveAttention ? `${name} · ${attention.length}` : name}
          </button>
        ))}
      </MenuTabs>
      {view === "Metrics"
        ? <Metrics feed={feed} />
        : <TriagePanel feed={feed} attention={view === "Attention"} items={attention} />}
    </section>
  );
}

const intakeTiers = [
  ["allow", "Auto-through", "var(--pine)"],
  ["review", "Needs review", "#92510a"],
  ["block", "Blocked", "var(--berry)"],
] as const;

function IntakeSafety({ feed }: { feed: Feed }) {
  const auth = useGitHubAuth();
  const day = feed.intakeSafety?.["24h"];
  const total = day ? day.allow + day.review + day.block : 0;
  return (
    <section aria-label="Intake safety" className="factory-health-columns factory-safety">
      <div>
        <MenuRule>Intake Safety (24h)</MenuRule>
        {day ? intakeTiers.map(([key, label, color]) => (
          <div key={key} className="factory-flow" style={{ color }}>
            {label}
            <span aria-hidden="true">
              <span style={{ background: color, width: day[key] / Math.max(total, 1) * 100 + "%" }} />
            </span>
            <b>{day[key]}</b>
          </div>
        )) : <p className="menu-aside">Intake metrics unavailable.</p>}
        {day && <p className="menu-note mt-1">Logged decisions only. During bursts, some blocks go unrecorded.</p>}
        {auth.signedIn && !auth.signingOut && isRepositoryOwner(auth.user?.login) && (
          <a className="menu-note inline-flex items-center min-h-11 underline" href="/admin/intake"
            target="_blank" rel="noopener noreferrer">View intake audit ↗</a>
        )}
      </div>
      {day && (
        <div>
          <MenuRule>Top block reasons (24h)</MenuRule>
          {day.topBlockReasons.length ? (
            <ul>
              {day.topBlockReasons.map(({ reasonCode, count }) => (
                <li key={reasonCode} className="flex items-center justify-between gap-2 text-[13px] leading-6">
                  {publicBlockReason(reasonCode)} <b className="font-mono">{count}</b>
                </li>
              ))}
            </ul>
          ) : <p className="menu-aside">No blocks recorded.</p>}
        </div>
      )}
    </section>
  );
}

function Metrics({ feed }: { feed: Feed }) {
  const h = factoryHealth(feed);
  const { linkedPulls, dependencies } = factory(feed);
  const optimizations = h.optimizations.map(item => (
    <TaskRow key={item.number} item={item} linkedPulls={linkedPulls.get(item.number)}
      dependencies={dependencies} />
  ));
  const metrics = [
    ["Merges / hr", h.rate, h.rateDetail],
    ["CI pass rate", h.ci, h.ciDetail],
    ["Median queue", h.queue, h.queueDetail],
    ["Median PR to merge", h.merge, h.mergeDetail],
    ["Main red", h.red, h.redDetail],
    ["Factory share", h.share, h.missingLinks ? "Some linked issues unavailable" : h.total ? h.optimizations.length + " of " + h.total + " live items" : "No live items"],
  ];
  return (
    <>
      <div className="factory-condition" data-condition={h.status}>
        <strong>{h.status}</strong>
        <span>{h.reason}</span>
        {!feed.samplePulls && <b className="ml-auto">{h.open} open PRs</b>}
      </div>
      <dl>
        {metrics.map(([label, value, detail]) => (
          <div key={label}>
            <dt className="menu-caption">{label}</dt>
            <dd>{value}</dd>
            <dd className="menu-note">{detail}</dd>
          </div>
        ))}
      </dl>
      <IntakeSafety feed={feed} />
      <div className="factory-health-columns">
        <section>
          <MenuRule>Throughput · 20 min intervals</MenuRule>
          {!h.hasMergeData ? <p className="menu-aside">No merge history in this feed.</p> : (
            <>
              <Throughput {...h} />
              <p className="menu-note">
                {feed.health?.mergeBuckets ? "Merged PRs · " + h.rateDetail + " · Factory report" : h.hasMergeTimes
                  ? "Merged PRs in this feed over the last 2 hours."
                  : "Estimated from the last update of each merged PR in this feed."}
              </p>
            </>
          )}
        </section>
        <section>
          <MenuRule>{h.pipelineTitle}</MenuRule>
          {h.total ? h.pipeline.map(({ stage, count }) => (
            <div className="factory-flow" key={stage} data-stage={stage}>
              {stage}
              <span><span style={{ width: count / h.busiest * 100 + "%" }} /></span>
              <b>{count}</b>
            </div>
          )) : <p className="menu-aside">No live tasks in this feed.</p>}
        </section>
      </div>
      <TaskSection name="Recent Factory optimizations" count={optimizations.length}>
        {optimizations.length ? optimizations.slice(0, 5) : <p className="menu-aside">{h.emptyWork}.</p>}
        {optimizations.length > 5 && (
          <details>
            <summary className="cursor-pointer menu-note py-3">Show {optimizations.length - 5} more</summary>
            {optimizations.slice(5)}
          </details>
        )}
      </TaskSection>
    </>
  );
}
