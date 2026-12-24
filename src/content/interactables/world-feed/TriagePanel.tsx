import { cleanIdeaTitle, MenuRule, type Change, type RoadmapItem } from "@sdk";
import { attentionSteps, ownerLabel } from "./attentionHelp";
import { DeclineReasonLine } from "./DeclineReason";
import { factory, type Feed } from "./factory";
import { TaskRow, TaskSection } from "./TaskList";
import { attentionItems, triageSummary } from "./triage";

export function TriagePanel({
  feed,
  attention,
  items: precomputed,
}: {
  feed: Feed;
  attention: boolean;
  items?: ReturnType<typeof attentionItems>;
}) {
  const { linkedPulls, dependencies } = factory(feed);
  function row(issue: RoadmapItem | Change, reasons?: string[]) {
    const note = "area" in issue ? issue.triageNote ?? issue.attentionQuestion : undefined;
    const steps = reasons ? attentionSteps(reasons) : [];
    const alert = !("area" in issue) ? issue.regressionAlert : undefined;
    return (
      <TaskRow key={issue.number} item={issue} title={cleanIdeaTitle(issue.title)} linkedPulls={linkedPulls.get(issue.number)}
        summaryNote={note?.snippet} dependencies={dependencies}
        metadata={(
          <>
            {reasons && <b> · {reasons.join(" · ")}</b>}
            {steps.map(step => (
              <span key={step.owner + step.next} className="factory-next-step mt-1 block text-xs" data-owner={step.owner}>
                <strong>{ownerLabel[step.owner]}.</strong> {step.next}
              </span>
            ))}
            {"area" in issue && issue.status === "Declined" && (
              <> · <DeclineReasonLine issue={issue} compact /></>
            )}
            {note ? " · " + note.author + ": " + note.snippet
              : alert ? " · " + alert.summary
              : !reasons && " · No public note in this feed."}
          </>
        )} />
    );
  }
  if (attention) {
    const items = precomputed ?? attentionItems(feed);
    return (
      <TaskSection name="Needs human attention" count={items.length}
        description="Items waiting on a human decision, input, or hold. Each item says who it is waiting on — guests only need to act if it is waiting on them or affects their work.">
        {feed.sampleIssues && <p className="menu-aside">Live issue data is unavailable.</p>}
        {items.length ? items.map(({ issue, reasons }) => row(issue, reasons))
          : !feed.sampleIssues && <p className="menu-aside">Nothing waiting on a human in this feed.</p>}
      </TaskSection>
    );
  }
  if (feed.sampleIssues) return <p className="menu-aside mt-4">Live issue data is unavailable.</p>;
  const groups = triageSummary(feed);
  return (
    <>
      <MenuRule>Product triage</MenuRule>
      <p className="menu-note">Recent ideas by public status, with the latest available bot or maintainer note. Counts cover this feed only.</p>
      {Object.entries(groups).map(([name, issues]) => (
        <TaskSection key={name} name={name} count={issues.length}>
          {issues.length ? issues.slice(0, 3).map(issue => row(issue))
            : <p className="menu-aside">None in this feed.</p>}
          {issues.length > 3 && (
            <details>
              <summary className="cursor-pointer menu-note">Show {issues.length - 3} more</summary>
              {issues.slice(3).map(issue => row(issue))}
            </details>
          )}
        </TaskSection>
      ))}
    </>
  );
}
