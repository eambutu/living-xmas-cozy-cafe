import { repoUrl, type Change, type RoadmapItem, type useGitHubAuth } from "@sdk";
import { CommentComposer } from "./CommentComposer";
import { DeclineReasonLine } from "./DeclineReason";
import { TaskRow } from "./TaskList";
import { contributorName, dispatchSummary, factory, pullLabel, type Feed, type Stage } from "./factory";

const activityTime = new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" });

export const stageDescriptions: Record<Stage, string> = {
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

export function Ticket({ item, activity, dependencies, linkedPulls, feed, auth }: {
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
