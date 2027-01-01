import { cleanIdeaTitle, declineCopy, FeedByline, repoUrl, type Change, type RoadmapItem, type useGitHubAuth } from "@sdk";
import { CommentComposer } from "./CommentComposer";
import { DeclineDecision } from "./DeclineReason";
import { TaskRow } from "./TaskList";
import { contributorName, dispatchSummary, factory, issueIndex, linkedPrompterName, pullLabel, readyNote, type Feed, type Stage } from "./factory";

const activityTime = new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" });

export const stageDescriptions: Record<Stage, string> = {
  Intake: "The Factory reviews new ideas. Only reply if asked.",
  Blocked: "Waiting on dependencies",
  Queued: readyNote,
  Building: "Work underway or in draft",
  "Open PR": "Open the pull request for the latest checks",
  "Checks pending": "Checks queued or running",
  "Needs Fix": "Failed checks or merge conflicts",
  "Ready / In Review": "Checks passed · awaiting review or merge",
  Shipped: "Completed issues and merged pull requests",
  Declined: "Closed in triage, including duplicates",
};

export function Ticket({ item, activity, stage, dependencies, linkedPulls, feed, auth, showDeclineReason, station, returnTo }: {
  item: Change | RoadmapItem;
  activity?: { stage: Stage; updatedAt: number };
  stage?: string;
  dependencies: ReturnType<typeof factory>["dependencies"];
  linkedPulls: ReturnType<typeof factory>["linkedPulls"];
  feed: Feed;
  auth: ReturnType<typeof useGitHubAuth>;
  showDeclineReason?: boolean;
  station?: boolean;
  returnTo?: string;
}) {
  const issue = "area" in item;
  const sample = issue && feed.sampleIssues;
  const issuesByNumber = issueIndex(feed);
  const name = contributorName(item, issuesByNumber);
  const requested = issue || Boolean(linkedPrompterName(item, issuesByNumber));
  const prs = issue && !sample ? (linkedPulls.get(item.number) ?? []) : [];
  const commentTargets = auth.configured && !(issue ? sample : feed.samplePulls)
    ? [item, ...prs].filter(target => target.state === "open") : [];
  const pulls = issue ? prs : [item];
  const hasOpenPr = prs.some(pr => pr.state === "open");
  const dispatch = issue && !sample && !hasOpenPr ? dispatchSummary(item) : undefined;
  const pullDetails = pulls.map(pr => (
    <span key={pr.number}>{!station && " · "}{issue && "PR #" + pr.number + " · "}{pullLabel(pr)}
      {pr.title !== item.title && " · " + pr.title}
    </span>
  ));
  const archive = !issue && feed.samplePulls;
  const metadata = (
    <>
      {activity && activity.updatedAt > 0 && <> · <time dateTime={new Date(activity.updatedAt).toISOString()}>
        {activityTime.format(activity.updatedAt)}
      </time></>}
      {dispatch && <b> · {dispatch.short}</b>}
      {issue && item.status === "Declined" && !showDeclineReason && (
        <b> · {item.declineReason ? declineCopy[item.declineReason.kind].title + " · " : ""}Why it was closed</b>
      )}
      {pulls.some(pr => pr.state === "open" && pr.regressionAlert) && <b> · Possible regression</b>}
      {!station && pullDetails}
      {sample && <span> · Sample issue</span>}
      {station && archive && <span> · Archive</span>}
      {station && !sample && !archive && <FeedByline item={item} />}
      {!station && !sample && name && <span> · {requested ? "Requested by: " : "@"}{name}</span>}
      {!station && issue && !sample && item.state === "open" && !prs.length && !dispatch && (
        <span> · {feed.samplePulls ? "Only archived PRs in this feed" : "No linked PR in this feed"}</span>
      )}
    </>
  );
  return (
    <TaskRow item={item} stage={stage ?? activity?.stage} sample={issue ? sample : feed.samplePulls} linkedPulls={prs}
      title={issue ? cleanIdeaTitle(item.title) || item.title : item.title}
      metadata={metadata} dependencies={dependencies} station={station}
      renderComposer={number => commentTargets.some(target => target.number === number) && (
        <CommentComposer row={item.number} number={number} auth={auth} returnTo={returnTo} />
      )}>
      <div className="factory-details menu-note">
        {station && issue && pullDetails}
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
      </div>
      {issue && <DeclineDecision issue={item} alwaysVisible={showDeclineReason} />}
    </TaskRow>
  );
}
