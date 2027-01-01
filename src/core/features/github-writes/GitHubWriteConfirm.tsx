"use client";

import { useEffect, useState, type MouseEvent } from "react";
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
  return login ? `Posts publicly under your GitHub account @${login}.` : "Posts publicly on GitHub.";
}

const TOUCH_TARGET = { minHeight: 44 };

export function GitHubWriteConfirm() {
  const request = usePendingGitHubWrite();
  const { user } = useGitHubAuth();
  const [armedId, setArmedId] = useState(0);
  const id = request?.id ?? 0;

  useEffect(() => registerGitHubWriteHost(), []);

  useEffect(() => {
    if (!id) return;
    const timer = setTimeout(() => setArmedId(id), ARM_DELAY_MS);
    function escape(event: KeyboardEvent) {
      if (event.key !== "Escape") return;
      event.preventDefault();
      event.stopImmediatePropagation();
      settlePendingGitHubWrite(id, false);
    }
    window.addEventListener("keydown", escape, true);
    return () => {
      clearTimeout(timer);
      window.removeEventListener("keydown", escape, true);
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
          <blockquote id="github-write-text" data-testid="github-write-text"
            className="mt-2 max-h-48 overflow-y-auto whitespace-pre-wrap break-words rounded border border-[#b08a56] bg-[#fffaf0] p-3 text-base">
            {details.text}
          </blockquote>
          {details.kind === "idea" && (details.handle || details.screenshot) && (
            <p className="menu-note mt-1">
              {[details.handle && `Credited to @${details.handle}.`, details.screenshot && "Includes your screenshot."].filter(Boolean).join(" ")}
            </p>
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
