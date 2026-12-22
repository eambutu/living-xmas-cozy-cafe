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
import { declineCopy } from "@/sdk/declineReason";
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

function useMenuRowVisible<T>(item: T, onView?: (item: T) => void) {
  const link = useRef<HTMLAnchorElement>(null);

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
  const declined = issue.status === "Declined";
  const note = declined ? issue.triageNote : issue.attentionQuestion;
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
          {shipped ? "Shipped" : declined ? "Declined" : "Needs your input"}
        </span>
        <span className="menu-note ml-2">#{issue.number}</span>
        <span className="line-clamp-2">{cleanIdeaTitle(issue.title)}</span>
        {declined && issue.declineReason && (
          <span className="menu-note block" data-decline-kind={issue.declineReason.kind}>
            {declineCopy[issue.declineReason.kind].title}
            {issue.declineReason.ref && issue.declineReason.ref !== issue.number ? ` · #${issue.declineReason.ref}` : ""}
          </span>
        )}
        {!shipped && note && (
          <span className="menu-note mt-0.5 line-clamp-2 block wrap-anywhere">
            “{note.snippet}” — @{note.author}
          </span>
        )}
        {declined && !note && <span className="menu-note block">Check the issue for details.</span>}
      </span>
      <span aria-hidden="true" className="text-lg text-[var(--cocoa)]">↗</span>
      <span className="sr-only">Open on GitHub in a new tab</span>
    </a>
  );
}

function RegressionUpdateLink({
  notification,
  onView,
}: {
  notification: RegressionFactoryNotification;
  onView?: (notification: FactoryNotification) => void;
}) {
  const link = useMenuRowVisible(notification, onView);
  const { pull, regressionAlert } = notification;

  return (
    <a
      ref={link}
      onClick={() => onView?.(notification)}
      onFocus={() => onView?.(notification)}
      href={repoUrl + "/pull/" + pull.number + "#new_comment_field"}
      target="_blank"
      rel="noopener noreferrer"
      className="menu-row justify-between hover:bg-[#bd8d361c]"
    >
      <span className="min-w-0">
        <span className="font-bold text-[var(--berry)]">Possible regression</span>
        <span className="menu-note ml-2">PR #{pull.number}</span>
        <span className="line-clamp-2">{pull.title}</span>
        <span className="menu-note mt-0.5 line-clamp-2 block">{regressionAlert.summary}</span>
      </span>
      <span aria-hidden="true" className="text-lg text-[var(--cocoa)]">↗</span>
      <span className="sr-only">Comment on GitHub pull request in a new tab</span>
    </a>
  );
}

export function FactoryUpdates({
  notifications: all,
  seen,
  markSeen,
  markNotificationSeen,
}: ReturnType<typeof useFactoryUpdates>) {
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
      <p className="menu-note">Ideas & contributions in this browser · Opens GitHub</p>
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
  const { worldFeed, setActiveInteractableSlug, setActivePortalPrompt } = useInteractions();
  const { setSelectedGuestId } = useDirectoryStore();
  const { recoveringServing } = useServingsStore();
  const { overlayOpen, updateNotice, setParticipantsOpen, bumpOverlayGeneration } = useHudUi();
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

  const openFactory = (section?: string) => {
    void acknowledgeNotification(current);
    if (!worldFeed?.Overlay) return;
    setActivePortalPrompt(null);
    setSelectedGuestId(null);
    setParticipantsOpen(false);
    bumpOverlayGeneration();
    setActiveInteractableSlug(worldFeed.slug, section);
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
              PR #{pull.number} may regress your work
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
          <div className="mt-2 flex flex-wrap items-center gap-1.5">
            <a
              href={commentHref}
              target="_blank"
              rel="noopener noreferrer"
              onClick={() => void acknowledgeNotification(current)}
              className="rounded-full bg-[#325545] px-2.5 py-1 text-xs font-medium text-[#fff4d9] transition hover:bg-[#416b55]"
            >
              Comment on PR #{pull.number} ↗
            </a>
            {worldFeed?.Overlay && (
              <button
                type="button"
                onClick={() => openFactory(undefined)}
                className="cursor-pointer rounded-full border border-[#d4b078] bg-[#fffaf0] px-2.5 py-1 text-xs font-medium text-[#325545] transition hover:bg-[#f6e8cc]"
              >
                Open Factory
              </button>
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

  const { issue, kind, mergedPull } = current;
  const shipped = kind === "completed";
  const declined = kind === "declined";
  const githubHref = shipped || declined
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
              : declined
                ? `Your idea #${issue.number} was declined`
                : `Factory needs your input on #${issue.number}`}
          </p>
          {pendingToasts.length > 1 && (
            <span className="shrink-0 font-mono text-[11px] text-[#755d4d]">
              1/{pendingToasts.length}
            </span>
          )}
        </div>
        {kind === "needs_attention" && issue.attentionQuestion ? (
          <p className="mt-0.5 line-clamp-2 text-[#5c4333]">
            “{issue.attentionQuestion.snippet}”{" "}
            <span className="text-[#755d4d]">— @{issue.attentionQuestion.author}</span>
          </p>
        ) : (
          <p className="mt-0.5 line-clamp-2 text-[#755d4d]">
            {cleanIdeaTitle(issue.title)}
          </p>
        )}
        {declined && (
          <p className="mt-1 wrap-anywhere text-[#5c4333]">
            {issue.triageNote
              ? <>“{issue.triageNote.snippet}” — @{issue.triageNote.author}</>
              : "No closing note available here. Check the issue for details."}
          </p>
        )}
        <div className="mt-2 flex flex-wrap items-center gap-1.5">
          {shipped || declined ? (
            <>
              {worldFeed?.Overlay && (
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
              {worldFeed?.Overlay && (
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
