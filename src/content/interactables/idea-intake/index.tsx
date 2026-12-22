"use client";

import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEventHandler } from "react";
import {
  consumeIdeaDraftForSignIn, defineInteractable, publicHandle, ideaValidationMessage, requesterValidationMessage,
  MAX_IDEA_LENGTH, MenuAction, MenuRule, MenuSheet, refreshGitHubSession, saveIdeaDraftForSignIn,
  submitIdea, uploadIntakeScreenshot, useCozySfx, useEmitRoomEvent, useGitHubAuth, useWorld, useSubmittedIssues,
  type InteractableOverlayProps, type Receipt,
} from "@sdk";
import { Screenshot } from "./Screenshot";
import { position, Terminal } from "./Terminal";

const shortcuts = "Meta+Enter Control+Enter";
const actionLayout = "flex w-full flex-wrap items-center justify-center gap-x-2 gap-y-1";

function onShortcut(action: () => void): KeyboardEventHandler {
  return event => {
    if (event.key !== "Enter" || !(event.metaKey || event.ctrlKey) || event.nativeEvent.isComposing) return;
    event.preventDefault();
    if (!event.repeat) action();
  };
}

function ShortcutHint() {
  return (
    <kbd aria-hidden="true" className="whitespace-nowrap rounded border border-current/40 px-1.5 py-0.5 font-mono text-xs font-medium">
      Cmd/Ctrl+Enter
    </kbd>
  );
}

function Confirmation({ result, onAnother, openFactoryIssue }: {
  result: Receipt;
  onAnother: () => void;
  openFactoryIssue: InteractableOverlayProps["openFactoryIssue"];
}) {
  const saved = useSubmittedIssues();
  const draft = result.mode === "prefill";
  return (
    <>
      <p role="status">
        {draft ? "Draft not submitted. Posting uses your own GitHub account." : (
          <>
            {result.queued ? "Queued for AI triage" : "Issue created, not queued"}
            {result.postedAs ? ` as @${result.postedAs}` : ""}
            {saved.includes(result.number)
              ? (openFactoryIssue ? " — track with /factory mine." : " — bookmarked on this browser.")
              : " — bookmark failed, keep the GitHub link."}
          </>
        )}
      </p>
      {draft && result.bodyToCopy && (
        <label className="mt-3 block text-sm">
          This idea is too long for a link. Copy this text into the GitHub issue description.
          <textarea readOnly value={result.bodyToCopy} rows={4} onFocus={event => event.target.select()}
            className="mt-2 block w-full rounded border border-[#b08a56] bg-[#fffaf0] p-3 text-base" />
        </label>
      )}
      <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-2">
        {!draft && openFactoryIssue && (
          <button type="button" className="menu-key" onClick={() => openFactoryIssue(result.number)}>
            View in Factory
          </button>
        )}
        <a className="underline underline-offset-2" target="_blank" rel="noopener noreferrer"
          href={draft ? result.fallbackUrl : result.issueUrl}>
          {draft ? "Open GitHub draft" : "View issue #" + result.number} ↗
        </a>
      </div>
      {!draft && (
        <MenuAction autoFocus className={`mt-4 ${actionLayout}`}
          aria-keyshortcuts={shortcuts} onKeyDown={onShortcut(onAnother)} onClick={onAnother}>
          Submit another <ShortcutHint />
        </MenuAction>
      )}
    </>
  );
}

const privacyNote = "Ideas are public. Don’t include your name, email address or phone number.";
const uncertain = "We couldn’t confirm your idea. Check GitHub Issues before trying again.";

function Prompt({ onClose, section, openFactoryIssue, setEditingIdea }: InteractableOverlayProps) {
  const fromChat = section !== undefined;
  const [restoredDraft] = useState(() => (section === undefined ? consumeIdeaDraftForSignIn() : null));
  const [draft, setDraft] = useState(section ?? (restoredDraft?.prompt || undefined));
  const prompt = draft ?? "";
  const [result, setResult] = useState<Receipt>();
  const [error, setError] = useState("");
  const [sending, setSending] = useState(false);
  const [focused, setFocused] = useState(false);
  const [preparing, setPreparing] = useState(false);
  const [image, setImage] = useState<Blob>();
  const [screenshotUrl, setScreenshotUrl] = useState<string>();
  const emit = useEmitRoomEvent("idea-intake");
  const { roomSlug, selfPlayer } = useWorld();
  const githubAuth = useGitHubAuth();
  const [anonymous, setAnonymous] = useState(restoredDraft?.anonymous ?? false);
  const [handle, setHandle] = useState(restoredDraft?.handle ?? "");
  const display = selfPlayer.name.normalize("NFKC").replace(/[^\p{L}\p{M}\p{N} .’'-]/gu, "").trim().slice(0, 24);
  const authorName = anonymous || !/\p{L}/u.test(display) ? "Guest" : display;
  const validHandle = !handle || publicHandle.test(handle);
  const inBasement = useRef(false);
  useLayoutEffect(() => {
    inBasement.current = roomSlug === "basement";
    return () => { inBasement.current = false; };
  }, [roomSlug]);
  const { playSoftChime } = useCozySfx();
  const normalized = prompt.normalize("NFKC").replace(/\p{Cf}/gu, "").replace(/\s+/g, " ").trim();
  const validLength = prompt.length <= MAX_IDEA_LENGTH && normalized.length >= 12 && normalized.length <= MAX_IDEA_LENGTH;
  const feedback = !validLength && draft !== undefined ? `Use 12–${MAX_IDEA_LENGTH} characters of plain text.` : error;

  const editing = focused && !!normalized && !sending && !result;
  useEffect(() => {
    if (!editing || !setEditingIdea) return;
    setEditingIdea(true);
    return () => setEditingIdea(false);
  }, [editing, setEditingIdea]);

  // Keep the receipt in reach until the bounded submit finishes.
  useEffect(() => {
    if (!sending) return;
    function keepOpen(event: KeyboardEvent) {
      if (event.key === "Escape") event.stopPropagation();
    }
    document.addEventListener("keydown", keepOpen);
    return () => document.removeEventListener("keydown", keepOpen);
  }, [sending]);

  async function submit() {
    if (sending || preparing || !validLength || !validHandle) return;
    setSending(true);
    setError("");
    let url = screenshotUrl;
    try {
      if (image && !url) {
        url = await uploadIntakeScreenshot(image);
        setScreenshotUrl(url);
      }
      const resolvedAuth = anonymous && githubAuth.loading ? await refreshGitHubSession() : githubAuth;
      const receipt = await submitIdea({
        prompt: prompt.trim(),
        screenshotUrl: url,
        authorName,
        roomSlug,
        handle: handle || undefined,
        anonymous: anonymous && resolvedAuth.signedIn ? true : undefined,
      });
      setResult(receipt);
      setHandle("");
      setDraft(undefined);
      setImage(undefined);
      setScreenshotUrl(undefined);
      if (!fromChat && inBasement.current && receipt.mode === "created" && receipt.queued) {
        emit("pulse", { pulse: receipt.pulse });
      }
      playSoftChime();
    } catch (reason) {
      if (image && !url) {
        setError("Screenshot upload failed. Retry later or remove it to send just the idea.");
        return;
      }
      const message = reason instanceof Error ? reason.message : "";
      // The SDK forwards the intake's validation and throttle messages, but transport errors are ambiguous.
      setError(
        message === ideaValidationMessage || message === requesterValidationMessage || /^(Please submit from|The idea tube is full)/.test(message)
          ? message
          : uncertain,
      );
    } finally {
      setSending(false);
    }
  }

  return (
    <MenuSheet title="Prompt a Change" eyebrow="Factory idea drop" busy={sending} onClose={() => { if (!sending) onClose(); }}>
      {result ? <Confirmation result={result} openFactoryIssue={openFactoryIssue} onAnother={() => setResult(undefined)} /> : (
        <>
          <MenuRule>Public on GitHub &amp; World Feed</MenuRule>
          {githubAuth.configured && (
            <div data-testid="idea-github-auth" className="mt-2 flex flex-wrap items-center justify-between gap-2 rounded border border-[#b08a56]/60 bg-[#fffaf0] px-2.5 py-1.5 text-sm">
              {githubAuth.signedIn && githubAuth.user ? (
                <>
                  <span>
                    Signed in as <strong>@{githubAuth.user.login}</strong> ·{" "}
                    {anonymous
                      ? (githubAuth.botIntakeConfigured !== false ? "Posting as cozy-tavern-bot" : "Opens a GitHub issue draft")
                      : `Posting as @${githubAuth.user.login}`}
                  </span>
                  <button
                    type="button"
                    className="menu-key"
                    disabled={sending}
                    onClick={() => void githubAuth.signOut()}
                  >
                    Sign out
                  </button>
                </>
              ) : (
                <>
                  <span className="menu-note">
                    {githubAuth.botIntakeConfigured !== false ? "Posting as cozy-tavern-bot" : "Opens a GitHub issue draft"}
                  </span>
                  <button
                    type="button"
                    className="menu-key"
                    disabled={sending}
                    onClick={() => {
                      saveIdeaDraftForSignIn({ prompt, handle, anonymous });
                      githubAuth.signIn("/?open=idea-intake");
                    }}
                  >
                    Sign in with GitHub
                  </button>
                </>
              )}
            </div>
          )}
          <textarea autoFocus aria-label="Your idea" aria-describedby="idea-count" required minLength={12} maxLength={MAX_IDEA_LENGTH}
            onFocus={() => setFocused(true)} onBlur={() => setFocused(false)}
            onKeyDown={onShortcut(submit)}
            value={prompt} disabled={sending} onChange={event => { setDraft(event.target.value); setError(""); }}
            className="mt-3 block w-full resize-none rounded border border-[#b08a56] bg-[#fffaf0] p-3 text-base"
            rows={4} placeholder="A little bell that rings when the first snow falls…" />
          <div className="mt-1 flex gap-2 text-sm">
            {feedback ? <p role="alert" className="text-[#912f27]">{feedback}</p>
              : <span className="menu-note">{privacyNote}</span>}
            <span id="idea-count" className="menu-note ml-auto shrink-0 whitespace-nowrap tabular-nums">{prompt.length}/{MAX_IDEA_LENGTH}</span>
          </div>
          <label className="mt-2 block text-sm">
            <input type="checkbox" checked={anonymous} disabled={sending} onChange={event => {
              setAnonymous(event.target.checked);
              setHandle("");
            }} /> Use Guest · Posting as {authorName} from {roomSlug}
          </label>
          {!anonymous && <label className="mt-2 block text-sm">
            Public GitHub handle (optional)
            <input value={handle} disabled={sending} autoComplete="off" aria-invalid={!validHandle}
              onChange={event => setHandle(event.target.value.trim().replace(/^@/, ""))}
              className="block w-full rounded border border-[#b08a56] bg-[#fffaf0] px-2 py-1 text-base" />
            {!validHandle && <span role="alert">Use letters, numbers and single hyphens between them.</span>}
          </label>}
          <Screenshot image={image} uploaded={!!screenshotUrl} sending={sending} preparing={preparing} setPreparing={setPreparing}
            onChange={blob => { setImage(blob); setScreenshotUrl(undefined); setError(""); }} />
          <MenuAction onClick={submit} disabled={sending || preparing || !validLength || !validHandle}
            className={`mt-3 ${actionLayout}`}
            aria-keyshortcuts={shortcuts} onKeyDown={onShortcut(submit)}
            aria-describedby={image ? "image-notice" : undefined}
            title={privacyNote}>
            {sending ? "Sending…" : <>Send request to factory <ShortcutHint /></>}
          </MenuAction>
        </>
      )}
    </MenuSheet>
  );
}

export default defineInteractable({
  slug: "idea-intake",
  roomSlug: "basement",
  title: "Factory Idea Drop",
  hint: "Suggest a change at the Factory Idea Drop.",
  promptLabel: "Prompt a Change",
  position,
  colliders: [{ x: 0, z: 0, radius: 0.58 }],
  cue: { anchor: [0, 3.11, 0], radii: [0.67, 0.67] },
  interactionRadius: 2.15,
  Component: Terminal,
  Overlay: Prompt,
});
