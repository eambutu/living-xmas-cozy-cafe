import { declineCopy, repoUrl, type RoadmapItem } from "@sdk";

/** One line saying why a Declined idea was closed, with a link to the issue or PR that replaced it. */
export function DeclineReasonLine({ issue, compact = false }: { issue: RoadmapItem; compact?: boolean }) {
  const reason = issue.declineReason;
  if (issue.status !== "Declined" || !reason) return null;
  const copy = declineCopy[reason.kind];
  const ref = reason.ref && reason.ref !== issue.number ? reason.ref : undefined;
  return (
    <span className="factory-decline-reason" data-decline-kind={reason.kind}>
      <strong>{copy.title}</strong>
      {!compact && <> · {copy.detail}</>}
      {ref && (
        <>
          {" "}
          {compact ? (
            <span>· #{ref}</span>
          ) : (
            <a href={`${repoUrl}/issues/${ref}`} target="_blank" rel="noopener noreferrer">See #{ref} ↗</a>
          )}
        </>
      )}
    </span>
  );
}
