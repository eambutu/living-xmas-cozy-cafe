import { useEffect, useRef, useState } from "react";
import {
  MenuSheet, MenuTabs, useBookmarkedIssues, useFactoryNetwork, useGitHubAuth,
  usePrompters, useSubmittedIssues, useWorldFeed, type InteractableOverlayProps,
} from "@sdk";
import { AgentNetwork } from "./AgentNetwork";
import { FactoryMap } from "./FactoryMap";
import { ProposeIdea } from "./CommentComposer";
import { FeedRefreshControl, FeedToolbar } from "./FeedControls";
import { FeedTaskBody } from "./FeedTaskBody";
import { contributors, factory, feedSource, filterLanes, issueIndex, matchesMissingIssue, searchTokens, stages, type Stage } from "./factory";
import {
  feedTabs, initialContributorSelection, networkMatches, parseReceiptIssue,
  resolveVisibleTab, selectFeedTab, useFeedTab,
} from "./feedView";

// Background percentages include the reserved scrollbar gutter; clientWidth excludes it.
function sizeFeedBacking(activity: HTMLDivElement | null) {
  const sheet = activity?.closest<HTMLElement>(".menu-sheet");
  if (!sheet) return;
  const observer = new ResizeObserver(() => {
    sheet.style.setProperty("--feed-width", sheet.clientWidth + "px");
  });
  observer.observe(sheet);
  return () => observer.disconnect();
}

export function FeedOverlay({ onClose, section, openIdeaIntake }: InteractableOverlayProps) {
  const feed = useWorldFeed();
  const prompters = usePrompters();
  const githubAuth = useGitHubAuth();
  const bookmarks = useSubmittedIssues();
  const issue = parseReceiptIssue(section);
  const [query, setQuery] = useState(issue ? `#${issue}` : "");
  const [hours, setHours] = useState(0);
  const [selection, setSelection] = useState(() => initialContributorSelection(section, issue));
  const contributor = selection.value;
  const mine = contributor === "mine";
  const remembered = useFeedTab();
  const [useShortcut, setUseShortcut] = useState(mine);
  const tab = resolveVisibleTab(remembered, useShortcut);
  const [showMap, setShowMap] = useState(false);
  const showNetwork = tab === feedTabs[2];
  const network = useFactoryNetwork(showNetwork && !showMap);
  const people = contributors(feed, showNetwork ? network : undefined, prompters);
  const issuesByNumber = issueIndex(feed);
  const person = mine || contributor === "all" ? undefined : contributor;
  const personLabel = people.find(([key]) => key === person)?.[1];
  // Keep the receipt reachable even if the browser couldn't save its bookmark.
  const receiptNumber = mine && issue > 0 && query === `#${issue}` ? issue : undefined;
  const temporary = receiptNumber !== undefined && !bookmarks.includes(receiptNumber);
  const saved = temporary ? [issue, ...bookmarks] : bookmarks;
  const { resolved, resolving } = useBookmarkedIssues(feed, saved, temporary ? issue : undefined);
  const { lanes, dependencies, linkedPulls, activeCount, missing } = factory(
    feed,
    mine ? "My Tasks" : "Board",
    saved,
    resolved,
    githubAuth.signedIn ? githubAuth.user?.login : undefined,
  );
  const [focus, setFocus] = useState<Stage>();
  const searchRef = useRef<HTMLInputElement>(null);
  const shown: readonly Stage[] = focus ? [focus] : stages;
  const hasQuery = searchTokens(query).length > 0;
  const filteredLanes = filterLanes(lanes, {
    query, hours, linkedPulls, receiptNumber, contributor: person, sampleIssues: feed.sampleIssues, issuesByNumber,
  });
  const filteredMissing = hours ? [] : missing.filter(id => receiptNumber ? id === receiptNumber : matchesMissingIssue(id, query));
  const shownCount = shown.reduce((sum, stage) => sum + filteredLanes[stage].length, 0);
  const shownMissingCount = mine && !focus ? filteredMissing.length : 0;
  const totalVisible = shownCount + shownMissingCount;
  const totalAcrossStages = stages.reduce((sum, stage) => sum + filteredLanes[stage].length, 0)
    + (mine ? filteredMissing.length : 0);
  const matches = showNetwork
    ? networkMatches(network, {
      contributor,
      mine,
      person,
      githubLogin: githubAuth.signedIn ? githubAuth.user?.login : undefined,
      saved,
    })
    : undefined;

  function clearSearch() {
    setQuery("");
    searchRef.current?.focus();
  }

  useEffect(() => {
    if (showMap) return;
    function onKeyDown(event: KeyboardEvent) {
      if (event.key !== "Escape") return;
      const dialog = searchRef.current?.closest('[role="dialog"]');
      const target = event.target;
      if (target instanceof Element && !dialog?.contains(target) && target.tagName !== "BODY" && target !== document.documentElement) return;
      if (event.isComposing && target === searchRef.current) {
        event.stopPropagation();
        return;
      }
      if (!query || !searchRef.current) return;
      event.preventDefault();
      event.stopPropagation();
      setQuery("");
      searchRef.current?.focus();
    }
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [query, showMap]);

  return (
    <MenuSheet title="Devin World Feed" eyebrow={"Software factory · " + feedSource(feed)} onClose={onClose}>
      <div className="factory-nav">
        <MenuTabs label="World feed sections">
          <button type="button" aria-pressed={!showMap} onClick={() => setShowMap(false)}>Activity</button>
          <button type="button" aria-pressed={showMap} onClick={() => setShowMap(true)}>Factory map</button>
        </MenuTabs>
        {!showMap && <>
          <FeedRefreshControl scope={showNetwork ? "network" : "feed"} />
          {openIdeaIntake && <ProposeIdea open={openIdeaIntake} />}
        </>}
      </div>
      <div ref={sizeFeedBacking} hidden={showMap}>
        <FeedToolbar
          tab={tab}
          onSelectTab={next => {
            setUseShortcut(false);
            selectFeedTab(next);
          }}
          contributor={contributor}
          selectionLabel={selection.label}
          onSelectContributor={setSelection}
          activeCount={activeCount}
          person={person}
          personLabel={personLabel}
          people={people}
          showNetwork={showNetwork}
          hours={hours}
          onSelectHours={setHours}
          focus={focus}
          onSelectFocus={setFocus}
          totalAcrossStages={totalAcrossStages}
          filteredLanes={filteredLanes}
          mine={mine}
          temporary={temporary}
          githubAuth={githubAuth}
          searchRef={searchRef}
          query={query}
          onQueryChange={setQuery}
          onClearSearch={clearSearch}
        />
        {showNetwork ? (
          <AgentNetwork key={contributor} network={network} matches={contributor === "all" ? undefined : matches} />
        ) : (
          <FeedTaskBody
            onClearSearch={clearSearch}
            hasQuery={hasQuery}
            focus={focus}
            shown={shown}
            shownCount={shownCount}
            totalVisible={totalVisible}
            totalAcrossStages={totalAcrossStages}
            mine={mine}
            person={person}
            savedCount={saved.length}
            hours={hours}
            resolving={resolving}
            filteredMissing={filteredMissing}
            filteredLanes={filteredLanes}
            tab={tab}
            dependencies={dependencies}
            linkedPulls={linkedPulls}
            feed={feed}
            githubAuth={githubAuth}
          />
        )}
      </div>
      {showMap && <FactoryMap />}
    </MenuSheet>
  );
}
