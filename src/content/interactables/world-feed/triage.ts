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
  const holdLead = publicHoldLead(issue.triageNote?.snippet ?? "");
  if (holdLead) {
    if (/\b(?:from|by) (?:the )?(?:requester|suggester|visitor|submitter|author)\b/i.test(holdLead)) {
      return "Needs input";
    }
    return "Triage on hold";
  }
}

const statusPrefix = /^(?:(?:we(?:['’]re| are)|this is|it is) )?(?:(?:still|currently|now) )?/i;

function decisionWait(lead: string) {
  const wait = lead.match(/^(?:waiting (?:on|for)|awaiting|pending) (?:an? |the )?(.+)$/i);
  if (!wait || /\b(?:no longer|not) (?:needed|required|necessary)\b/i.test(lead)) return false;
  // Match an automated actor, not a prefix of a person's title (e.g. build lead).
  const actor = lead.match(/\b(?:from|by) (?:the )?(.+?)(?: (?:of|on|for|to|before|about|regarding)\b|$)/i)?.[1];
  if (actor && /\b(?:ci|automation|github actions|bot|checks?|pipeline|suite|workflow|system)$/i.test(actor)) return false;
  const [object] = wait[1].split(/:| (?:of|on|for|from|to|before|about|regarding|by)\b/i, 1);
  return /^(?:(?:final|owner['’]?s?|product|design|manual) ){0,2}(?:approval|decision|input|clarification|sign-off|owner)$/i.test(object);
}

function assertsRelease(sentence: string) {
  // Keep a condition together with its consequence, including across a comma.
  if (/\b(?:if|when|once|until|unless|after|before)\b/i.test(sentence)) return false;
  return sentence.split(/,|\b(?:but|and)\b/i).some(part => {
    const clause = part.trim().replace(statusPrefix, "");
    return /^no longer on hold\b/i.test(clause) ||
      /^(?:(?:the|this) )?(?:hold|block) (?:is |has been )?(?:now )?(?:lifted|cleared|released)\b/i.test(clause) ||
      /^(?:(?:we|i) (?:have )?)?(?:lifted|cleared|released) (?:the |this )?hold\b/i.test(clause);
  });
}

// Labels take precedence; infer only a limited set of leading public statuses.
function publicHoldLead(note: string) {
  const sentences = note.split(/[.;!?]/);
  const [lead] = sentences[0].replace(statusPrefix, "").split(/,|\b(?:but|and|while)\b/i, 1);
  const trimmed = lead.trim();
  const explicitHold = /^(?:on hold\b|(?:holding|held)(?:$|:| (?:for|until|pending|on|back)\b))/i;
  return (explicitHold.test(trimmed) || decisionWait(trimmed)) && !sentences.some(assertsRelease)
    ? trimmed
    : undefined;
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
    if (hold) {
      reasons.push(hold);
      if (hold !== "Needs input" && issue.attentionQuestion?.snippet.includes("?")) reasons.push("Needs input");
    } else {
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
