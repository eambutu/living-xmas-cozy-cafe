import type { RoadmapItem } from "@sdk";
import { factory, type Feed } from "./factory";

function holdReason(issue: RoadmapItem) {
  if (issue.state !== "open") return;
  const labels = issue.labels.map(label => label.toLowerCase());
  if (labels.includes("status:blocked")) return "Marked blocked";
  if (labels.some(label => ["hold", "status:hold", "status:on-hold"].includes(label))) return "On hold";
  if (issue.attentionQuestion || labels.some(label => ["question", "status:needs-input", "status:needs-info"].includes(label))) {
    return "Needs input";
  }
  // A note can explain a triage hold, but can never clear one or approve work.
  const hold = /^(?:on hold|holding|held|waiting (?:on|for)|awaiting|pending (?:a |an )?(?:decision|approval|owner))\b/i;
  if (issue.status === "intake" && hold.test(issue.triageNote?.snippet ?? "")) {
    return "Triage on hold";
  }
}

export function triageSummary(feed: Feed) {
  const groups: Record<"Held" | "Declined" | "Accepted" | "Pending", RoadmapItem[]> = {
    Held: [], Declined: [], Accepted: [], Pending: [],
  };
  if (feed.sampleIssues) return groups;
  for (const issue of feed.issues) {
    const labels = issue.labels.map(label => label.toLowerCase());
    if (issue.status !== "intake" && issue.status !== "Declined" && !issue.requester &&
        !labels.includes("intake") && !labels.includes("roadmap")) continue;
    if (issue.status === "Declined") groups.Declined.push(issue);
    else if (holdReason(issue)) groups.Held.push(issue);
    else if (issue.status === "intake" || labels.includes("status:triage")) groups.Pending.push(issue);
    else if (issue.status === "Shipped" || issue.status === "In Progress" || labels.includes("status:ready")) groups.Accepted.push(issue);
    else groups.Pending.push(issue);
  }
  // Follow closure order, not later edits to the discussion.
  groups.Declined.sort((a, b) => (b.closedAt ?? b.updatedAt).localeCompare(a.closedAt ?? a.updatedAt));
  return groups;
}

export function attentionItems(feed: Feed) {
  if (feed.sampleIssues) return [];
  const { dependencies, linkedPulls } = factory(feed);
  const declined = new Set(feed.issues.filter(issue => issue.status === "Declined").map(issue => issue.number));
  return feed.issues.flatMap(issue => {
    if (issue.state !== "open") return [];
    const pulls = linkedPulls.get(issue.number)?.filter(pr => pr.state === "open") ?? [];
    const reasons: string[] = [];
    for (const id of issue.dependsOn) {
      if (declined.has(id)) reasons.push(`Dependency #${id} was declined`);
      else if (dependencies.get(id) === "waiting") reasons.push(`Waiting for #${id}`);
      else if (!dependencies.has(id)) reasons.push(`Verify #${id} (outside this feed)`);
    }
    const hold = holdReason(issue);
    if (hold) reasons.push(hold);
    else if (issue.status === "intake") reasons.push("Awaiting triage");
    for (const pr of pulls) {
      if (pr.conflicts) reasons.push(`Resolve conflicts on PR #${pr.number}`);
      if (pr.checks === "failed") reasons.push(`Fix checks on PR #${pr.number}`);
    }
    if (!reasons.length && issue.status === "Queued" && !pulls.length) {
      reasons.push(feed.samplePulls ? "Queued · PR data unavailable" : "Queued for a builder · no open PR in this feed");
    }
    return reasons.length ? [{ issue, reasons }] : [];
  });
}
