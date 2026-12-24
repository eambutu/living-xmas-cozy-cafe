import type { Change, InteractableOverlayProps, RoadmapItem, useGitHubAuth } from "@sdk";
import { ProposeIdea } from "./CommentComposer";
import { stages, type Stage } from "./factory";
import { feedTabs, type FeedTab } from "./feedView";

export function FeedToolbar({
  tab,
  onSelectTab,
  contributor,
  selectionLabel,
  onSelectContributor,
  activeCount,
  person,
  personLabel,
  people,
  showNetwork,
  hours,
  onSelectHours,
  focus,
  onSelectFocus,
  totalAcrossStages,
  filteredLanes,
  mine,
  temporary,
  githubAuth,
  openIdeaIntake,
}: {
  tab: FeedTab;
  onSelectTab: (tab: FeedTab) => void;
  contributor: string;
  selectionLabel: string;
  onSelectContributor: (selection: { value: string; label: string }) => void;
  activeCount: number;
  person?: string;
  personLabel?: string;
  people: [string, string][];
  showNetwork: boolean;
  hours: number;
  onSelectHours: (hours: number) => void;
  focus?: Stage;
  onSelectFocus: (stage: Stage | undefined) => void;
  totalAcrossStages: number;
  filteredLanes: Record<Stage, (Change | RoadmapItem)[]>;
  mine: boolean;
  temporary: boolean;
  githubAuth: ReturnType<typeof useGitHubAuth>;
  openIdeaIntake?: InteractableOverlayProps["openIdeaIntake"];
}) {
  return (
    <>
      <div className="factory-tools">
        <div className="factory-filters" role="group" aria-label="World feed">
          <div>
            <label htmlFor="factory-view">View</label>
            <div className="factory-select">
              <select id="factory-view" value={tab} onChange={event => {
                onSelectTab(feedTabs[event.target.selectedIndex]);
              }}>
                {feedTabs.map(name => <option key={name}>{name}</option>)}
              </select>
            </div>
          </div>
          <div>
            <label htmlFor="factory-contributor">Contributor</label>
            <div className="factory-select">
              <select id="factory-contributor" value={contributor} onChange={({ currentTarget }) => {
                onSelectContributor({ value: currentTarget.value, label: currentTarget.selectedOptions[0].label });
              }}>
                <option value="all">All contributors</option>
                <option value="mine">Mine ({activeCount} active)</option>
                {person && !personLabel && <option value={person}>{selectionLabel}</option>}
                {people.map(([key, name]) => <option key={key} value={key}>{name}</option>)}
              </select>
              {/* Native selects can't wrap long names. Keep the picker as the only hit target. */}
              {person && <span aria-hidden="true">{personLabel ?? selectionLabel}</span>}
            </div>
          </div>
          {!showNetwork && <>
            <div>
              <label htmlFor="factory-time-range">Time range</label>
              <div className="factory-select">
                <select id="factory-time-range" value={hours} onChange={event => onSelectHours(Number(event.currentTarget.value))}>
                  <option value={0}>All time</option>
                  <option value={24}>Last 24 hours</option>
                  <option value={1}>Last hour</option>
                </select>
              </div>
            </div>
            <div>
              <label htmlFor="factory-stage">Stage</label>
              <div className="factory-select">
                <select id="factory-stage" value={focus ?? ""} onChange={({ currentTarget }) => {
                  onSelectFocus(stages.find(stage => stage === currentTarget.value));
                }}>
                  <option value="">All stages ({totalAcrossStages})</option>
                  {stages.map(stage => (
                    <option key={stage} value={stage}>{stage} ({filteredLanes[stage].length})</option>
                  ))}
                </select>
              </div>
            </div>
          </>}
        </div>
        {mine && (
          <span className="factory-save-status">
            {temporary ? "Not saved on this browser" : githubAuth.signedIn ? "Your GitHub tasks & bookmarks" : "Saved on this browser"}
          </span>
        )}
        {openIdeaIntake && <ProposeIdea open={openIdeaIntake} />}
      </div>
      {githubAuth.configured && !githubAuth.signedIn && (
        <div className="factory-auth-bar" data-testid="world-feed-github-auth">
          <span className="menu-note">Sign in to submit ideas and comment on open issues and PRs as yourself</span>
          <button type="button" className="menu-key" onClick={() => githubAuth.signIn("/?open=world-feed")}>
            Sign in with GitHub
          </button>
        </div>
      )}
    </>
  );
}
