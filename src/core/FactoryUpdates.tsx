"use client";

import { useEffect, useRef, useState } from "react";
import { MenuRule } from "@/sdk/Menu";
import {
  cleanIdeaTitle,
  detectFactoryNotifications,
  isNotificationViewed,
  useFactoryNotifications,
  type FactoryNotification,
  type RegressionFactoryNotification,
} from "@/sdk/factoryNotifications";
import { repoUrl, type RoadmapItem, type WorldFeed } from "@/sdk/worldFeed";
import { useDirectoryStore } from "./features/directory/DirectoryProvider";
import { useInteractions } from "./features/interactions/InteractionsProvider";
import { useNotifications } from "./features/notifications/NotificationsProvider";
import { useServingsStore } from "./features/servings/ServingsProvider";
import { useHudUi } from "./hud/HudUiContext";

// Only an explicit request for information needs the guest, not a blocked build or a failed check.
export function ideaUpdates(feed: WorldFeed, saved: number[]) {
  return detectFactoryNotifications(feed, saved)
    .filter((item): item is Extract<FactoryNotification, { issue: RoadmapItem }> => item.kind !== "pr_regression")
    .map(item => item.issue);
}

export function useFactoryUpdates() {
  const { notifications, updates, seen, markSeen, markNotificationSeen, unreadCount } = useFactoryNotifications();
  return { notifications, updates, seen, markSeen, markNotificationSeen, unreadCount };
}

function useOpenFactory() {
  const { worldFeed, setActiveInteractableSlug, setActivePortalPrompt } = useInteractions();
  const { setSelectedGuestId } = useDirectoryStore();
  const { setParticipantsOpen, bumpOverlayGeneration } = useHudUi();
  if (!worldFeed?.Overlay) return;
  return (section: string) => {
    setActivePortalPrompt(null);
    setSelectedGuestId(null);
    setParticipantsOpen(false);
    bumpOverlayGeneration();
    setActiveInteractableSlug(worldFeed.slug, section);
  };
}

function useMenuRowVisible<T, E extends HTMLElement = HTMLAnchorElement>(item: T, onView?: (item: T) => void) {
  const link = useRef<E>(null);

  useEffect(() => {
    const node = link.current;
    if (!node || !onView || !window.IntersectionObserver) return;
    const root = node.closest(".menu-sheet");
    const header = root?.querySelector(".menu-masthead");
    // Use the viewport so the HUD can clip the menu on short, stacked screens.
    const observer = new IntersectionObserver(entries => {
      const entry = entries[entries.length - 1];
      if (document.hidden || !entry.isIntersecting) return;
      const { intersectionRect: visible, boundingClientRect: row } = entry;
      const top = Math.max(visible.top, header?.getBoundingClientRect().bottom ?? 0);
      if (row.height && (visible.bottom - top) * visible.width >= row.height * row.width / 2) onView(item);
    }, { threshold: 0.5 });

    // Scrolling behind the sticky masthead need not change the intersection ratio.
    const watch = (event?: Event) => {
      if (event?.target instanceof Element && !event.target.contains(node)) return;
      observer.disconnect();
      if (!document.hidden) observer.observe(node);
    };
    const resize = new ResizeObserver(() => watch());
    if (header) resize.observe(header);
    watch();
    document.addEventListener("scroll", watch, true);
    document.addEventListener("visibilitychange", watch);
    return () => {
      resize.disconnect();
      observer.disconnect();
      document.removeEventListener("scroll", watch, true);
      document.removeEventListener("visibilitychange", watch);
    };
  }, [item, onView]);

  return link;
}

function UpdateLink({ issue, onView }: { issue: RoadmapItem; onView?: (issue: RoadmapItem) => void }) {
  const shipped = issue.status === "Shipped";
  const link = useMenuRowVisible(issue, onView);

  return (
    <a
      ref={link}
      onClick={() => onView?.(issue)}
      onFocus={() => onView?.(issue)}
      href={repoUrl + "/issues/" + issue.number}
      target="_blank"
      rel="noopener noreferrer"
      className="menu-row justify-between hover:bg-[#bd8d361c]"
    >
      <span className="min-w-0">
        <span className={shipped ? "font-bold text-[var(--pine)]" : "font-bold text-[var(--berry)]"}>
          {shipped ? "Shipped" : "Needs your input"}
        </span>
        <span className="menu-note ml-2">#{issue.number}</span>
        <span className="line-clamp-2">{cleanIdeaTitle(issue.title)}</span>
        {!shipped && issue.attentionQuestion && (
          <span className="menu-note mt-0.5 line-clamp-2 block">
            “{issue.attentionQuestion.snippet}” — @{issue.attentionQuestion.author}
          </span>
        )}
      </span>
      <span aria-hidden="true" className="text-lg text-[var(--cocoa)]">↗</span>
      <span className="sr-only">Open on GitHub in a new tab</span>
    </a>
  );
}

function RegressionUpdateLink({
  notification,
  onView,
  onClose,
}: {
  notification: RegressionFactoryNotification;
  onView?: (notification: FactoryNotification) => void;
  onClose: () => void;
}) {
  const row = useMenuRowVisible<FactoryNotification, HTMLDivElement>(notification, onView);
  const openFactory = useOpenFactory();
  const { pull, regressionAlert } = notification;

  return (
    <div
      ref={row}
      onClick={() => onView?.(notification)}
      onFocus={() => onView?.(notification)}
      className="menu-row"
    >
      <span className="min-w-0">
        <span className="font-bold text-[var(--berry)]">Merge paused · PR #{pull.number}</span>
        <span className="line-clamp-2">{pull.title}</span>
        <span className="menu-note mt-0.5 line-clamp-2 block">{regressionAlert.summary}</span>
        {openFactory ? (
          <button type="button" className="menu-key mt-2" onClick={() => {
            onClose();
            openFactory("review-" + pull.number);
          }}>Review &amp; approve or object</button>
        ) : (
          <a href={repoUrl + "/pull/" + pull.number + "#new_comment_field"} target="_blank" rel="noopener noreferrer" className="underline">
            Comment “safe to merge” or “do not merge” on GitHub ↗
          </a>
        )}
      </span>
    </div>
  );
}

export function FactoryUpdates({
  notifications: all,
  seen,
  markSeen,
  markNotificationSeen,
  onClose,
}: ReturnType<typeof useFactoryUpdates> & { onClose: () => void }) {
  // Keep links in place until the menu closes, including the one being read.
  const [seenOnOpen] = useState(seen);
  const pending = all.filter(item => !isNotificationViewed(seenOnOpen, item));
  if (!pending.length) return null;
  const renderRow = (item: FactoryNotification) => {
    const viewed = isNotificationViewed(seen, item);
    if (item.kind === "pr_regression") {
      return (
        <RegressionUpdateLink
          key={item.transitionKey}
          notification={item}
          onClose={onClose}
          onView={viewed ? undefined : markNotificationSeen}
        />
      );
    }
    return (
      <UpdateLink
        key={item.transitionKey}
        issue={item.issue}
        onView={viewed ? undefined : markSeen}
      />
    );
  };
  return (
    <section aria-label="Factory updates" className="mb-2 border-b border-[var(--hairline)] pb-1">
      <MenuRule>Factory updates</MenuRule>
      <p className="menu-note">Ideas & contributions in this browser</p>
      {pending.slice(0, 2).map(renderRow)}
      {pending.length > 2 && (
        <details>
          <summary className="cursor-pointer py-3 font-semibold text-[var(--pine)]">
            {pending.length - 2} more
          </summary>
          {pending.slice(2).map(renderRow)}
        </details>
      )}
    </section>
  );
}

export function FactoryToastBanner() {
  const { pendingToasts, dismissToast, acknowledgeNotification } = useFactoryNotifications();
  const { playSfx } = useNotifications();
  const showFactory = useOpenFactory();
  const { recoveringServing } = useServingsStore();
  const { overlayOpen, updateNotice } = useHudUi();
  const chimedRef = useRef<Set<string>>(new Set());

  const current: FactoryNotification | undefined = pendingToasts[0];
  const visible = Boolean(current && !recoveringServing && !updateNotice && !overlayOpen);

  useEffect(() => {
    if (!visible || !current) return;
    const key = `${current.transitionKey}@${current.version}`;
    if (chimedRef.current.has(key)) return;
    chimedRef.current.add(key);
    playSfx("brass");
  }, [visible, current, playSfx]);

  if (!visible || !current) return null;

  const openFactory = (section: string) => {
    void acknowledgeNotification(current);
    showFactory?.(section);
  };

  if (current.kind === "pr_regression") {
    const { pull, regressionAlert } = current;
    const commentHref = repoUrl + "/pull/" + pull.number + "#new_comment_field";
    return (
      <div
        role="status"
        aria-live="polite"
        data-testid="factory-toast"
        data-notification-kind="pr_regression"
        className="pointer-events-auto row-start-2 z-10 mt-2 flex max-w-[min(360px,calc(100vw-1.5rem))] items-start gap-2.5 justify-self-center rounded-2xl border border-[#e5bd79] bg-[#fff6e4]/95 px-3.5 py-2.5 text-xs text-[#452d21] shadow-lg backdrop-blur sm:justify-self-end"
      >
        <span aria-hidden="true" className="mt-1 size-2 shrink-0 rounded-full bg-[#912f27]" />
        <div className="min-w-0 flex-1">
          <div className="flex items-baseline justify-between gap-2">
            <p className="font-serif text-[13px] leading-snug font-bold text-[#452d21]">
              PR #{pull.number} may undo your changes
            </p>
            {pendingToasts.length > 1 && (
              <span className="shrink-0 font-mono text-[11px] text-[#755d4d]">
                1/{pendingToasts.length}
              </span>
            )}
          </div>
          <p className="mt-0.5 line-clamp-2 text-[#5c4333]">
            {regressionAlert.summary}
          </p>
          <p className="mt-1 font-medium">
            Merge paused. {showFactory ? "Approve if intentional, or object and explain what to keep." : "Comment “safe to merge” or “do not merge” with a reason."}
          </p>
          <div className="mt-2 flex flex-wrap items-center gap-1.5">
            {showFactory && (
              <button
                type="button"
                onClick={() => openFactory("review-" + pull.number)}
                className="cursor-pointer rounded-full bg-[#325545] px-2.5 py-1 text-xs font-medium text-[#fff4d9] transition hover:bg-[#416b55]"
              >
                Review &amp; respond
              </button>
            )}
            <a
              href={commentHref}
              target="_blank"
              rel="noopener noreferrer"
              onClick={() => void acknowledgeNotification(current)}
              className="px-1 py-1 text-xs font-medium text-[#325545] underline"
            >
              GitHub ↗
            </a>
          </div>
        </div>
        <button
          type="button"
          onClick={() => void dismissToast(current)}
          aria-label="Dismiss factory notification"
          title="Dismiss"
          className="grid size-6 shrink-0 cursor-pointer place-items-center rounded-full text-[#755d4d] transition hover:bg-[#ebdcc4] hover:text-[#452d21]"
        >
          <svg
            aria-hidden="true"
            width="12"
            height="12"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2.2"
            strokeLinecap="round"
          >
            <path d="M6 6l12 12M18 6L6 18" />
          </svg>
        </button>
      </div>
    );
  }

  const { issue, kind, mergedPull } = current;
  const shipped = kind === "completed";
  const githubHref = shipped
    ? (mergedPull?.url ?? repoUrl + "/issues/" + issue.number)
    : repoUrl + "/issues/" + issue.number + "#new_comment_field";

  return (
    <div
      role="status"
      aria-live="polite"
      data-testid="factory-toast"
      data-notification-kind={kind}
      className="pointer-events-auto row-start-2 z-10 mt-2 flex max-w-[min(360px,calc(100vw-1.5rem))] items-start gap-2.5 justify-self-center rounded-2xl border border-[#e5bd79] bg-[#fff6e4]/95 px-3.5 py-2.5 text-xs text-[#452d21] shadow-lg backdrop-blur sm:justify-self-end"
    >
      <span
        aria-hidden="true"
        className={`mt-1 size-2 shrink-0 rounded-full ${shipped ? "bg-[#305944]" : "bg-[#912f27]"}`}
      />
      <div className="min-w-0 flex-1">
        <div className="flex items-baseline justify-between gap-2">
          <p className="font-serif text-[13px] leading-snug font-bold text-[#452d21]">
            {shipped
              ? `Your idea #${issue.number} shipped!`
              : `Factory needs your input on #${issue.number}`}
          </p>
          {pendingToasts.length > 1 && (
            <span className="shrink-0 font-mono text-[11px] text-[#755d4d]">
              1/{pendingToasts.length}
            </span>
          )}
        </div>
        {!shipped && issue.attentionQuestion ? (
          <p className="mt-0.5 line-clamp-2 text-[#5c4333]">
            “{issue.attentionQuestion.snippet}”{" "}
            <span className="text-[#755d4d]">— @{issue.attentionQuestion.author}</span>
          </p>
        ) : (
          <p className="mt-0.5 line-clamp-2 text-[#755d4d]">
            {cleanIdeaTitle(issue.title)}
          </p>
        )}
        <div className="mt-2 flex flex-wrap items-center gap-1.5">
          {shipped ? (
            <>
              {showFactory && (
                <button
                  type="button"
                  onClick={() => openFactory("mine")}
                  className="cursor-pointer rounded-full bg-[#325545] px-2.5 py-1 text-xs font-medium text-[#fff4d9] transition hover:bg-[#416b55]"
                >
                  Open My Tasks
                </button>
              )}
              <a
                href={githubHref}
                target="_blank"
                rel="noopener noreferrer"
                onClick={() => void acknowledgeNotification(current)}
                className="rounded-full border border-[#d4b078] bg-[#fffaf0] px-2.5 py-1 text-xs font-medium text-[#325545] transition hover:bg-[#f6e8cc]"
              >
                {mergedPull ? `View PR #${mergedPull.number} ↗` : `View #${issue.number} ↗`}
              </a>
            </>
          ) : (
            <>
              <a
                href={githubHref}
                target="_blank"
                rel="noopener noreferrer"
                onClick={() => void acknowledgeNotification(current)}
                className="rounded-full bg-[#325545] px-2.5 py-1 text-xs font-medium text-[#fff4d9] transition hover:bg-[#416b55]"
              >
                Reply on GitHub ↗
              </a>
              {showFactory && (
                <button
                  type="button"
                  onClick={() => openFactory("mine")}
                  className="cursor-pointer rounded-full border border-[#d4b078] bg-[#fffaf0] px-2.5 py-1 text-xs font-medium text-[#325545] transition hover:bg-[#f6e8cc]"
                >
                  My Tasks
                </button>
              )}
            </>
          )}
        </div>
      </div>
      <button
        type="button"
        onClick={() => void dismissToast(current)}
        aria-label="Dismiss factory notification"
        title="Dismiss"
        className="grid size-6 shrink-0 cursor-pointer place-items-center rounded-full text-[#755d4d] transition hover:bg-[#ebdcc4] hover:text-[#452d21]"
      >
        <svg
          aria-hidden="true"
          width="12"
          height="12"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2.2"
          strokeLinecap="round"
        >
          <path d="M6 6l12 12M18 6L6 18" />
        </svg>
      </button>
    </div>
  );
}
