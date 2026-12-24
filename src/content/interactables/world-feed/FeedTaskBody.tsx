import type { RefObject } from "react";
import type { Change, RoadmapItem, useGitHubAuth } from "@sdk";
import { TaskRow, TaskSection } from "./TaskList";
import { stageDescriptions, Ticket } from "./TicketRow";
import { factory, recentActivity, type Feed, type Stage } from "./factory";
import { feedTabs, searchStatusText, type FeedTab } from "./feedView";

export function FeedTaskBody({
  searchRef,
  query,
  onQueryChange,
  onClearSearch,
  hasQuery,
  focus,
  shown,
  shownCount,
  totalVisible,
  totalAcrossStages,
  mine,
  person,
  savedCount,
  hours,
  resolving,
  filteredMissing,
  filteredLanes,
  tab,
  dependencies,
  linkedPulls,
  feed,
  githubAuth,
}: {
  searchRef: RefObject<HTMLInputElement | null>;
  query: string;
  onQueryChange: (query: string) => void;
  onClearSearch: () => void;
  hasQuery: boolean;
  focus?: Stage;
  shown: readonly Stage[];
  shownCount: number;
  totalVisible: number;
  totalAcrossStages: number;
  mine: boolean;
  person?: string;
  savedCount: number;
  hours: number;
  resolving: boolean;
  filteredMissing: number[];
  filteredLanes: Record<Stage, (Change | RoadmapItem)[]>;
  tab: FeedTab;
  dependencies: ReturnType<typeof factory>["dependencies"];
  linkedPulls: ReturnType<typeof factory>["linkedPulls"];
  feed: Feed;
  githubAuth: ReturnType<typeof useGitHubAuth>;
}) {
  function ticket(item: Change | RoadmapItem, activity?: { stage: Stage; updatedAt: number }) {
    return (
      <Ticket
        key={item.number}
        item={item}
        activity={activity}
        dependencies={dependencies}
        linkedPulls={linkedPulls}
        feed={feed}
        auth={githubAuth}
      />
    );
  }

  return (
    <>
      <div className="factory-search menu-bar" role="search">
        <input
          ref={searchRef}
          type="search"
          aria-label="Search factory tasks"
          placeholder="Title, #number or author…"
          value={query}
          autoComplete="off"
          autoCapitalize="off"
          spellCheck={false}
          onChange={event => onQueryChange(event.target.value)}
        />
        {query && (
          <button type="button" className="menu-key" onClick={onClearSearch}>Clear</button>
        )}
      </div>
      <p className="factory-search-status menu-note" role="status" aria-live="polite">
        {searchStatusText({ hasQuery, focus, totalVisible, totalAcrossStages })}
      </p>
      {hasQuery && totalVisible === 0 ? (
        <div className="factory-empty">
          <p className="menu-aside">No matching tasks</p>
          <button type="button" className="menu-key" onClick={onClearSearch}>Clear search</button>
        </div>
      ) : !totalAcrossStages ? (
        <p className="menu-aside mt-4">{mine && !savedCount && !hours
          ? "No tasks yet. Send /change <idea> in chat or use the Basement Idea Drop."
          : "No tasks match these filters."}</p>
      ) : (
        <>
          {mine && !focus && !!filteredMissing.length && (
            <TaskSection name={resolving ? "Checking status…" : "Status unknown · not in the current feed"} count={filteredMissing.length}>
              {filteredMissing.map(id => (
                <TaskRow key={id} item={{ number: id, title: "Issue #" + id, missing: true }} />
              ))}
            </TaskSection>
          )}
          {tab === feedTabs[1] ? (
            <TaskSection name="Latest issue and PR updates" count={shownCount}>
              {recentActivity(filteredLanes, linkedPulls, shown).map(row => ticket(row.item, row))}
              {!shownCount && <p className="menu-aside">No tasks here</p>}
            </TaskSection>
          ) : (!hasQuery || shownCount > 0) && (
            <div className="factory-lanes">
              {shown.map(stage => {
                const items = filteredLanes[stage];
                if ((mine || person) && !focus && !items.length) return null;
                return (
                  <TaskSection key={stage} name={stage} count={items.length}
                    description={mine && stage === "Shipped" ? "Completed issues" : stageDescriptions[stage]}>
                    {items.length ? items.map(item => ticket(item)) : <p className="menu-aside">No tasks here</p>}
                  </TaskSection>
                );
              })}
            </div>
          )}
        </>
      )}
    </>
  );
}
