import type { Change, RoadmapItem } from "@sdk";
import { factory, type Feed } from "./factory";

function holdReason(issue: RoadmapItem) {
  if (issue.state !== "open") return;
  const labels = issue.labels.map(label => label.toLowerCase());
  if (labels.includes("status:blocked")) return "Marked blocked";
  if (labels.some(label => ["hold", "status:hold", "status:on-hold"].includes(label))) return "On hold";
  if (issue.attentionQuestion || labels.some(label => ["question", "status:needs-input", "status:needs-info"].includes(label))) {
    return "Needs input";
  }
  if (publicHold(issue.triageNote?.snippet ?? "")) return "Triage on hold";
}

// Only infer a hold from a leading status, never from mentions later in a build update.
function publicHold(note: string) {
  const status = note.replace(/^(?:(?:we(?:'re|’re| are)|this is|it is) )?(?:(?:still|currently) )?/i, "");
  const clauses = status.split(/[.,;!?]|\b(?:but|and|while)\b/i).map(clause => clause.trim());
  const lead = clauses[0];
  const explicitHold = /^(?:on hold\b|(?:holding|held)(?:$|:| (?:for|until|pending|on|back)\b))/i;
  const decisionWait = /^(?:waiting (?:on|for)|awaiting|pending) (?:an? |the )?(?:(?:final|owner['’]?s?|product|design|manual) ){0,2}(?:approval|decision|input|clarification|sign-off|owner)(?:$|:| (?:on|for|from|to|before|about|regarding|by)\b)/i;
  if (!explicitHold.test(lead) && !decisionWait.test(lead)) return false;
  // A release must be asserted, not just mentioned as a future condition.
  const release = /^(?:now |already )?(?:no longer on hold|(?:(?:the|this) )?(?:hold|block) (?:is |has been )?(?:now )?(?:lifted|cleared|released)|(?:(?:we|i) (?:have )?)?(?:lifted|cleared|released) (?:the |this )?hold)\b/i;
  return !clauses.some(clause => release.test(clause));
}

function pendingTriage(issue: RoadmapItem) {
  return issue.status === "intake" || issue.labels.some(label => label.toLowerCase() === "status:triage") ||
    (issue.status === "Queued" && !issue.labels.some(label => /^status:(ready|queued)$/i.test(label)));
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
    else if (pendingTriage(issue)) groups.Pending.push(issue);
    else groups.Accepted.push(issue);
  }
  // Follow closure order, not later edits to the discussion.
  groups.Declined.sort((a, b) => (b.closedAt ?? b.updatedAt).localeCompare(a.closedAt ?? a.updatedAt));
  return groups;
}

function pullReasons(pr: Change) {
  const reasons: string[] = [];
  if (pr.conflicts) reasons.push(`Resolve conflicts on PR #${pr.number}`);
  if (pr.checks === "failed") reasons.push(`Fix checks on PR #${pr.number}`);
  return reasons;
}

export function attentionItems(feed: Feed) {
  const { dependencies, linkedPulls } = factory(feed);
  const declined = new Set(feed.issues.filter(issue => issue.status === "Declined").map(issue => issue.number));
  const represented = new Set<number>();
  const items: { issue: Change | RoadmapItem; reasons: string[] }[] = [];
  for (const issue of feed.sampleIssues ? [] : feed.issues) {
    if (issue.state !== "open") continue;
    const pulls = linkedPulls.get(issue.number)?.filter(pr => pr.state === "open") ?? [];
    const reasons: string[] = [];
    for (const id of issue.dependsOn) {
      if (declined.has(id)) reasons.push(`Dependency #${id} was declined`);
      else if (dependencies.get(id) === "waiting") reasons.push(`Waiting for #${id}`);
      else if (!dependencies.has(id)) reasons.push(`Verify #${id} (outside this feed)`);
    }
    const hold = holdReason(issue);
    if (hold) reasons.push(hold);
    else {
      if (pendingTriage(issue)) reasons.push("Awaiting triage");
      if (issue.triageNote?.hasQuestion ?? issue.triageNote?.snippet.includes("?")) reasons.push("Review public question");
    }
    for (const pr of pulls) {
      represented.add(pr.number);
      reasons.push(...pullReasons(pr));
    }
    if (!reasons.length && issue.status === "Queued" && !pulls.length) {
      reasons.push(feed.samplePulls ? "Queued · PR data unavailable" : "Queued for a builder · no open PR in this feed");
    }
    if (reasons.length) items.push({ issue, reasons });
  }
  for (const pr of feed.samplePulls ? [] : feed.pulls) {
    if (pr.state !== "open" || represented.has(pr.number)) continue;
    const reasons = pullReasons(pr);
    if (reasons.length) items.push({ issue: pr, reasons });
  }
  return items;
}
