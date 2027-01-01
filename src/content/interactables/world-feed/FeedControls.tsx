import { useEffect, useState, type RefObject } from "react";
import { refreshNow, useWorldFeedStatus, type Change, type RoadmapItem, type WorldFeedScope, type useGitHubAuth } from "@sdk";
import { stages, type Stage } from "./factory";
import { feedTabs, type FeedTab } from "./feedView";

export function formatUpdatedAgo(updatedAt: number | null, now = Date.now()) {
  if (updatedAt === null) return "";
  const seconds = Math.max(0, Math.floor((now - updatedAt) / 1000));
  if (seconds < 5) return "Updated just now";
  if (seconds < 60) return `Updated ${seconds}s ago`;
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `Updated ${minutes}m ago`;
  return `Updated ${Math.floor(minutes / 60)}h ago`;
}

export function FeedRefreshControl({ scope = "feed" }: { scope?: WorldFeedScope } = {}) {
  const { updatedAt, refreshing } = useWorldFeedStatus(scope);
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    if (updatedAt === null) return;
    setNow(Date.now());
    const id = window.setInterval(() => setNow(Date.now()), 5_000);
    return () => window.clearInterval(id);
  }, [updatedAt]);

  const updatedLabel = formatUpdatedAgo(updatedAt, now);

  return (
    <div className="factory-refresh" data-testid="world-feed-refresh-controls">
      {updatedLabel && (
        <span className="factory-updated" data-testid="world-feed-updated">
          {updatedLabel}
        </span>
      )}
      <button
        type="button"
        className="menu-key factory-refresh-btn"
        data-testid="world-feed-refresh"
        disabled={refreshing}
        aria-busy={refreshing}
        aria-label={refreshing ? "Refreshing feed" : "Refresh feed"}
        onClick={() => { void refreshNow(); }}
      >
        <svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none"
          stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
          <path d="M21 4v6h-6M21 10a9 9 0 1 0-2 8" />
        </svg>
        <span>{refreshing ? "Refreshing…" : "Refresh"}</span>
      </button>
    </div>
  );
}

function FeedPicker<T extends string | number>({ id, label, value, options, onSelect }: {
  id: string;
  label: string;
  value: T;
  options: [T, string][];
  onSelect: (value: T, label: string) => void;
}) {
  return (
    <div>
      <label htmlFor={id}>{label}</label>
      <div className="factory-select">
        <select id={id} value={value} onChange={({ currentTarget }) => onSelect(...options[currentTarget.selectedIndex])}>
          {options.map(([key, name]) => <option key={key} value={key}>{name}</option>)}
        </select>
        {/* Let the current value wrap without replacing the native picker. */}
        <span aria-hidden="true">{options.find(([key]) => key === value)?.[1]}</span>
      </div>
    </div>
  );
}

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
  searchRef,
  query,
  onQueryChange,
  onClearSearch,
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
  searchRef: RefObject<HTMLInputElement | null>;
  query: string;
  onQueryChange: (query: string) => void;
  onClearSearch: () => void;
}) {
  return (
    <>
      <div className="factory-filters" role="group" aria-label="World feed">
        <FeedPicker id="factory-view" label="View" value={tab} onSelect={onSelectTab}
          options={feedTabs.map(name => [name, name])} />
        <FeedPicker id="factory-contributor" label="Contributor" value={contributor}
          onSelect={(value, label) => onSelectContributor({ value, label })}
          options={[
            ["all", "All contributors"],
            ["mine", `Mine (${activeCount} active)`],
            ...(person && !personLabel ? [[person, selectionLabel] as [string, string]] : []),
            ...people,
          ]} />
        {!showNetwork && <>
          <FeedPicker id="factory-time-range" label="Time range" value={hours} onSelect={onSelectHours}
            options={[[0, "All time"], [24, "Last 24 hours"], [1, "Last hour"]]} />
          <FeedPicker<Stage | ""> id="factory-stage" label="Stage" value={focus ?? ""}
            onSelect={stage => onSelectFocus(stage || undefined)}
            options={[
              ["", `All stages (${totalAcrossStages})`],
              ...stages.map((stage): [Stage, string] => [stage, `${stage} (${filteredLanes[stage].length})`]),
            ]} />
          <div className="factory-search" role="search">
            <label htmlFor="factory-search">Search</label>
            <div className="menu-bar">
              <input
                id="factory-search"
                ref={searchRef}
                type="search"
                aria-label="Search factory tasks"
                placeholder="Search title, # or author…"
                value={query}
                autoComplete="off"
                autoCapitalize="off"
                spellCheck={false}
                onChange={event => onQueryChange(event.target.value)}
              />
              {query && <button type="button" className="menu-key" onClick={onClearSearch}>Clear</button>}
            </div>
          </div>
        </>}
      </div>
      {mine && (
        <p className="factory-save-status menu-note">
          {temporary ? "Not saved on this browser" : githubAuth.signedIn ? "Your GitHub tasks & bookmarks" : "Saved on this browser"}
        </p>
      )}
      {githubAuth.configured && !githubAuth.signedIn && (
        <div className="factory-auth-bar" data-testid="world-feed-github-auth">
          <span className="menu-note">Post ideas and comments as yourself</span>
          <button type="button" className="menu-key" onClick={() => githubAuth.signIn("/?open=world-feed")}>
            Sign in with GitHub
          </button>
        </div>
      )}
    </>
  );
}
