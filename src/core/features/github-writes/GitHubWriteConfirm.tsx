"use client";

import { useEffect, useRef, useState, type MouseEvent } from "react";
import { createPortal } from "react-dom";
import { useGitHubAuth } from "@/sdk/githubAuth";
import { HouseMark, MenuAction } from "@/sdk/Menu";
import { repoUrl } from "@/sdk/worldFeed";
import { registerGitHubWriteHost, settlePendingGitHubWrite, usePendingGitHubWrite, type GitHubWriteDetails } from "./confirm";

// Ignore a click that was already in flight when the sheet appeared.
const ARM_DELAY_MS = 400;
const repo = repoUrl.replace("https://github.com/", "");

function postedAs(details: GitHubWriteDetails, login?: string) {
  if (details.kind === "idea" && details.anonymous) return "Posts anonymously through the café bot.";
  if (!login) return "Posts publicly on GitHub.";
  if (details.kind === "comment") return `Posts publicly under your GitHub account @${login}.`;
  return `Posts publicly under your GitHub account @${login}, or through the café bot if GitHub rejects your session.`;
}

function ideaCredits(details: Extract<GitHubWriteDetails, { kind: "idea" }>) {
  return [
    `Category: ${details.category ?? "general"}`,
    `Visitor name: ${details.authorName ?? "Guest"}`,
    `Room: ${details.roomSlug ?? "unknown"}`,
    details.handle && `Credited to GitHub @${details.handle}`,
  ].filter((line): line is string => !!line);
}

// Only preview local images: a content-supplied URL must not load before the visitor approves.
function useScreenshotSrc(screenshot?: Blob | string) {
  const [src, setSrc] = useState<string>();
  useEffect(() => {
    if (!(screenshot instanceof Blob)) return setSrc(undefined);
    const url = URL.createObjectURL(screenshot);
    setSrc(url);
    return () => URL.revokeObjectURL(url);
  }, [screenshot]);
  return src;
}

const TOUCH_TARGET = { minHeight: 44 };

export function GitHubWriteConfirm() {
  const request = usePendingGitHubWrite();
  const { user } = useGitHubAuth();
  const [armedId, setArmedId] = useState(0);
  const sheet = useRef<HTMLElement>(null);
  const id = request?.id ?? 0;
  const screenshotSrc = useScreenshotSrc(request?.details.kind === "idea" ? request.details.screenshot : undefined);

  useEffect(() => registerGitHubWriteHost(), []);

  useEffect(() => {
    if (!id) return;
    const timer = setTimeout(() => setArmedId(id), ARM_DELAY_MS);
    function keydown(event: KeyboardEvent) {
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopImmediatePropagation();
        settlePendingGitHubWrite(id, false);
        return;
      }
      if (event.key !== "Tab" || !sheet.current) return;
      // Keep focus inside the sheet so nothing behind it can change the pending post.
      const stops = [...sheet.current.querySelectorAll<HTMLElement>('a[href], button:not(:disabled), [tabindex="0"]')];
      const index = stops.indexOf(document.activeElement as HTMLElement);
      const next = index < 0
        ? stops[0]
        : stops[(index + (event.shiftKey ? -1 : 1) + stops.length) % stops.length];
      event.preventDefault();
      event.stopImmediatePropagation();
      next?.focus();
    }
    window.addEventListener("keydown", keydown, true);
    return () => {
      clearTimeout(timer);
      window.removeEventListener("keydown", keydown, true);
    };
  }, [id]);

  if (!request) return null;
  const { details } = request;
  const armed = armedId === id;
  const target = details.kind === "comment"
    ? `Comment on #${details.number}`
    : "New public issue";
  const link = details.kind === "comment" ? `${repoUrl}/issues/${details.number}` : repoUrl + "/issues";

  function confirm(event: MouseEvent<HTMLButtonElement>) {
    // Only a real visitor gesture approves a post; scripted clicks are ignored.
    if (!armed || !event.nativeEvent.isTrusted) return;
    settlePendingGitHubWrite(id, true);
  }

  return createPortal(
    <div className="fixed inset-0 z-[1000] flex items-end justify-center bg-[#1b120c]/45 p-3 sm:items-center">
      <section
        ref={sheet}
        role="alertdialog"
        aria-modal="true"
        aria-label="Confirm GitHub post"
        aria-describedby="github-write-text"
        data-testid="github-write-confirm"
        className="menu-sheet pointer-events-auto max-h-full w-[min(420px,calc(100vw-24px))] overflow-y-auto"
      >
        <header className="menu-masthead">
          <HouseMark />
          <div>
            <div className="menu-caption">Confirm GitHub post</div>
            <h2>{target}</h2>
          </div>
        </header>
        <div className="menu-paper">
          <p className="menu-note">
            {"In "}
            <a href={link} target="_blank" rel="noopener noreferrer" className="underline underline-offset-2">{repo}</a>
            {". "}{postedAs(details, user?.login)}
          </p>
          <blockquote id="github-write-text" data-testid="github-write-text" tabIndex={0}
            className="mt-2 max-h-48 overflow-y-auto whitespace-pre-wrap break-words rounded border border-[#b08a56] bg-[#fffaf0] p-3 text-base">
            {details.text}
          </blockquote>
          {details.kind === "idea" && (
            <ul className="menu-note mt-1" data-testid="github-write-credits">
              {ideaCredits(details).map(line => <li key={line}>{line}</li>)}
            </ul>
          )}
          {details.kind === "idea" && typeof details.screenshot === "string" && (
            <p className="menu-note mt-1 break-all" data-testid="github-write-screenshot-url">
              Attaches uploaded screenshot: {details.screenshot}
            </p>
          )}
          {screenshotSrc && (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={screenshotSrc} alt="Screenshot that will be attached" data-testid="github-write-screenshot"
              className="mt-2 max-h-40 w-full rounded border border-[#b08a56] object-contain" />
          )}
          <div className="mt-3 flex flex-wrap items-center justify-end gap-2">
            <button type="button" autoFocus className="menu-key px-3" style={TOUCH_TARGET} onClick={() => settlePendingGitHubWrite(id, false)}>
              Cancel
            </button>
            <MenuAction style={TOUCH_TARGET} disabled={!armed} onClick={confirm}>
              Post to GitHub
            </MenuAction>
          </div>
        </div>
      </section>
    </div>,
    document.body,
  );
}
