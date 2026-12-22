import { useState } from "react";
import { MenuRule, MenuTabs } from "@sdk";
import { TriagePanel } from "./TriagePanel";
import type { Feed } from "./factory";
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

function Metrics({ feed }: { feed: Feed }) {
  const h = factoryHealth(feed);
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
      <MenuRule>Recent Factory optimizations</MenuRule>
      {h.optimizations.length ? h.optimizations.slice(0, 5).map(item => (
        <a className="menu-row" key={item.number} href={item.url} target="_blank" rel="noopener noreferrer">
          <b className="font-mono text-xs whitespace-nowrap">{"area" in item ? "Issue" : "PR"} #{item.number}</b>
          <strong>{item.title}</strong>
          <span className="ml-auto" aria-hidden="true">↗</span>
        </a>
      )) : <p className="menu-aside">{h.emptyWork}.</p>}
    </>
  );
}
