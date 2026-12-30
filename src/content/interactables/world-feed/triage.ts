import type { Change, RoadmapItem } from "@sdk";
import type { Feed } from "./factory";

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

const automatedSubject = /^(?:ci|automation|github actions|bot|checks?|pipeline|suite|workflow|system|(?:(?:ci|build|test|integration|smoke) )+(?:checks?|pipeline|suite|workflow|run|job|bot)|(?:ci|build|test)s?)(?: (?:passes?|passing|finishes?|finishing|completes?|completing|runs?|running|succeeds?|succeeding|is green|turns? green))?$/i;

function automatedHold(sentence: string, note: string) {
  const reason = sentence.match(/^(?:on hold|holding|held)\s+(?:for|until|pending|on)\s+(?:the\s+)?(.+)$/i)?.[1]?.trim();
  if (!reason) return false;
  if (/\b(?:owner|human|maintainer|product|design|approval|approves?|decision|review|sign-off|input|clarification)\b/i.test(note)) {
    return false;
  }
  return automatedSubject.test(reason);
}

// Labels take precedence; infer only a limited set of leading public statuses.
function publicHoldLead(note: string) {
  const sentences = note.split(/[.;!?]/);
  const firstSentence = sentences[0].replace(statusPrefix, "").trim();
  const [lead] = firstSentence.split(/,|\b(?:but|and|while)\b/i, 1);
  const trimmed = lead.trim();
  const explicitHold = /^(?:on hold\b|(?:holding|held)(?:$|:| (?:for|until|pending|on|back)\b))/i;
  return ((explicitHold.test(trimmed) && !automatedHold(firstSentence, note)) || decisionWait(trimmed)) && !sentences.some(assertsRelease)
    ? trimmed
    : undefined;
}

function pendingTriage(issue: RoadmapItem) {
  return issue.status === "intake" || issue.labels.some(label => label.toLowerCase() === "status:triage") ||
    (issue.status === "Queued" && !issue.labels.some(label => /^status:(ready|queued)$/i.test(label)));
}

type Guidance = {
  label: string;
  message: string;
  note?: { snippet: string; author: string };
  earlier?: { snippet: string; author: string };
  reply?: boolean;
};

export function guestGuidance(issue: RoadmapItem | Change, waiting: boolean, pulls: Change[]): Guidance | undefined {
  if (issue.state !== "open") return;
  const fixes = pulls.some(pr => pr.state === "open" && (pr.conflicts || pr.checks === "failed"));
  const regression = pulls.some(pr => pr.state === "open" && pr.regressionAlert);
  const prInput = pulls.some(pr => pr.state === "open" && needsInput(pr));
  const held = pulls.some(pr => pr.state === "open" && pullReasons(pr).length > 0);
  const repair = regression ? {
    label: "Review requested",
    message: "Check the flagged PR below for the affected work.",
  } : prInput ? {
    label: "Check PR",
    message: "Check the PR discussion. Only reply if the request is for you.",
  } : fixes ? {
    label: "Factory fix",
    message: "The builder needs to resolve the PR checks or conflicts. No guest reply is needed.",
  } : held ? {
    label: "PR on hold",
    message: "The builder or maintainer needs to clear a PR hold. You can wait.",
  } : undefined;
  if (!("area" in issue)) return repair;
  const note = issue.triageNote ?? issue.attentionQuestion;
  const question = issue.triageNote?.hasQuestion ?? note?.snippet.includes("?");
  const input = needsInput(issue);
  const hold = currentHold(issue);
  if (issue.triageNote?.guestReply ?? (input || question || (hold === "Needs input" && !issue.attentionQuestion))) {
    // Labeled items may carry an earlier question alongside the latest update.
    const context = issue.attentionQuestion;
    const earlier = input && !question && issue.triageNote?.hasQuestion === undefined && context && issue.triageNote &&
      !issue.triageNote.snippet.startsWith(context.snippet.replace(/…$/, "")) ? context : undefined;
    return {
      label: "Check request",
      message: "If this request is for you and still open, reply on GitHub with the missing details.",
      note: issue.triageNote?.requestExcerpt
        ? { author: issue.triageNote.author, snippet: issue.triageNote.requestExcerpt } : note,
      earlier: issue.triageNote?.earlierRequest ?? earlier,
      reply: true,
    };
  }
  if (regression || prInput) return repair;
  if (hold) return {
    label: "On hold",
    message: "The Factory needs to clear a hold. You can wait unless the latest update asks you for details.",
    note,
  };
  if (repair) return repair;
  const hasOpenPull = pulls.some(pr => pr.state === "open");
  if (pendingTriage(issue) && (!hasOpenPull || issue.labels.some(label => /^status:triage$/i.test(label)))) return {
    label: "No action",
    message: "The Factory will review this idea. You don’t need to do anything.",
  };
  if (waiting) return {
    label: "No action",
    message: "The Factory needs to check the linked tasks first. No guest action is needed.",
  };
  if (issue.status === "Queued" && !hasOpenPull) return {
    label: "No action",
    message: "The Factory manages this queue. No guest action is needed.",
  };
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

function needsInput(item: Change) {
  return item.labels.some(label => /^(question|status:needs-input|status:needs-info)$/i.test(label));
}

function currentHold(issue: RoadmapItem) {
  const hold = holdReason(issue);
  if (hold === "Needs input" && issue.triageNote?.guestReply === false) {
    const note = issue.triageNote.snippet;
    return !note.split(/[.;!?]/).some(assertsRelease) && note.split(/(?<=[.!?])\s+/).some(publicHoldLead)
      ? "Triage on hold" : undefined;
  }
  return hold;
}

export function pullReasons(pr: Change) {
  const reasons: string[] = [];
  const labels = pr.labels.map(label => label.toLowerCase());
  if (labels.includes("status:blocked")) reasons.push(`PR #${pr.number} marked blocked`);
  if (labels.some(label => ["hold", "status:hold", "status:on-hold", "do-not-merge"].includes(label)) || (!pr.draft && labels.includes("wip"))) {
    reasons.push(`PR #${pr.number} on hold`);
  }
  if (labels.some(label => ["question", "status:needs-input", "status:needs-info"].includes(label))) {
    reasons.push(`PR #${pr.number} needs input`);
  }
  if (pr.regressionAlert) reasons.push(`Review regression alert on PR #${pr.number}`);
  return reasons;
}

export function attentionItems(feed: Feed) {
  const declined = new Set(feed.issues.filter(issue => issue.status === "Declined").map(issue => issue.number));
  const openIssues = new Map<number, RoadmapItem>();
  const issueReasons = new Map<number, string[]>();
  const items: { issue: Change | RoadmapItem; reasons: string[] }[] = [];
  for (const issue of feed.sampleIssues ? [] : feed.issues) {
    if (issue.state !== "open") continue;
    openIssues.set(issue.number, issue);
    const reasons: string[] = [];
    for (const id of issue.dependsOn) {
      if (declined.has(id)) reasons.push(`Dependency #${id} was declined`);
    }
    const hold = currentHold(issue);
    const reply = guestGuidance(issue, false, [])?.reply;
    if (hold) {
      reasons.push(hold);
      if (hold !== "Needs input" && reply) reasons.push("Needs input");
    } else if (reply) {
      const question = issue.triageNote?.hasQuestion ?? issue.triageNote?.snippet.includes("?");
      reasons.push(question ? "Review public question" : "Review public request");
    }
    issueReasons.set(issue.number, reasons);
  }
  const standalonePulls: { issue: Change; reasons: string[] }[] = [];
  const openPulls = (feed.samplePulls ? [] : feed.pulls).filter(pr => pr.state === "open");
  const baseIssueReasons = new Map(Array.from(issueReasons, ([id, reasons]) => [id, reasons.length > 0]));
  for (const pr of openPulls) {
    const reasons = pullReasons(pr);
    if (!reasons.length) continue;
    const targets = (pr.linkedIssues ?? []).filter(id => openIssues.has(id));
    if (targets.length) {
      const heldTargets = targets.filter(id => baseIssueReasons.get(id));
      const target = Math.min(...(heldTargets.length ? heldTargets : targets));
      issueReasons.get(target)!.push(...reasons);
    } else {
      standalonePulls.push({ issue: pr, reasons });
    }
  }
  for (const issue of openIssues.values()) {
    const reasons = issueReasons.get(issue.number)!;
    if (reasons.length) items.push({ issue, reasons });
  }
  items.push(...standalonePulls);
  return items;
}
