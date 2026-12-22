"use client";

import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEventHandler } from "react";
import {
  consumeIdeaDraftForSignIn, defineInteractable, ideaValidationMessage, requesterValidationMessage,
  MAX_IDEA_LENGTH, MenuAction, MenuRule, MenuSheet, saveIdeaDraftForSignIn,
  submitIdea, useCozySfx, useEmitRoomEvent, useGitHubAuth, useWorld, useSubmittedIssues,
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
              ? (openFactoryIssue ? "." : " — bookmarked on this browser.")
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

const uncertain = "We couldn’t confirm your idea. Check GitHub Issues before trying again.";

function normalizeIdea(text: string) {
  return text.normalize("NFKC").replace(/\p{Cf}/gu, "").replace(/\s+/g, " ").trim();
}

function Prompt({ onClose, section, openFactoryIssue, setEditingIdea }: InteractableOverlayProps) {
  const fromChat = section !== undefined;
  const [restoredDraft] = useState(() => (section === undefined ? consumeIdeaDraftForSignIn() : null));
  const [draft, setDraft] = useState(section ?? (restoredDraft?.prompt || undefined));
  const prompt = draft ?? "";
  const [result, setResult] = useState<Receipt>();
  const [error, setError] = useState("");
  const [sending, setSending] = useState(false);
  const [typing, setTyping] = useState(false);
  const [preparing, setPreparing] = useState(false);
  const [image, setImage] = useState<Blob>();
  const [screenshotUrl, setScreenshotUrl] = useState<string>();
  const emit = useEmitRoomEvent("idea-intake");
  const { roomSlug } = useWorld();
  const githubAuth = useGitHubAuth();
  const { signedIn, signingOut } = githubAuth;
  const privacyNote = `Ideas are public${signedIn ? " under your GitHub account" : ""}. Don’t include your name, email address or phone number.`;
  const currentRoom = useRef<string | null>(null);
  useLayoutEffect(() => {
    currentRoom.current = roomSlug;
    return () => { currentRoom.current = null; };
  }, [roomSlug]);
  const { playSoftChime } = useCozySfx();
  const normalized = normalizeIdea(prompt);
  const validLength = prompt.length <= MAX_IDEA_LENGTH && normalized.length >= 12 && normalized.length <= MAX_IDEA_LENGTH;
  const canSubmit = validLength && !sending && !preparing && !signingOut;
  const showLengthError = !validLength && draft !== undefined;

  const editing = typing && !sending && !result;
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
    if (!canSubmit) return;
    setSending(true);
    setError("");
    let url = screenshotUrl;
    try {
      const receipt = await submitIdea({
        prompt: prompt.trim(),
        screenshotUrl,
        anonymous: !signedIn,
      }, image && {
        image,
        onUploaded: value => { url = value; setScreenshotUrl(value); },
      });
      setResult(receipt);
      setDraft(undefined);
      setImage(undefined);
      setScreenshotUrl(undefined);
      if (receipt.mode === "created" && currentRoom.current === roomSlug) {
        // Give the queue pulse priority under the shared room event limit.
        if (!fromChat && roomSlug === "basement" && receipt.queued) {
          emit("pulse", { pulse: receipt.pulse });
        }
        emit("wisp", null);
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
          <textarea autoFocus aria-label="Your idea" aria-describedby="idea-count" required minLength={12} maxLength={MAX_IDEA_LENGTH}
            aria-invalid={showLengthError}
            onFocus={() => setTyping(true)} onBlur={() => setTyping(false)}
            onKeyDown={onShortcut(submit)}
            value={prompt} disabled={sending} onChange={event => {
              setDraft(event.target.value);
              setTyping(!!normalizeIdea(event.target.value));
              setError("");
            }}
            className="mt-3 block w-full resize-none rounded border border-[#b08a56] bg-[#fffaf0] p-3 text-base"
            rows={4} placeholder="A little bell that rings when the first snow falls…" />
          <div className="menu-note mt-1 flex items-start justify-between gap-2">
            <span key={showLengthError ? "alert" : "hint"} role={showLengthError ? "alert" : undefined}
              className={showLengthError ? "text-[#912f27]" : undefined}>
              {error && signedIn ? "Public via your GitHub account" : `12–${MAX_IDEA_LENGTH} characters · Plain text`}
            </span>
            <span id="idea-count" className="w-[9ch] shrink-0 whitespace-nowrap text-right font-mono">{prompt.length}/{MAX_IDEA_LENGTH}</span>
          </div>
          <div className="menu-note grid">
            {/* Size the shared note slot for the longest intake error at the current width. */}
            <span aria-hidden="true" className="invisible col-start-1 row-start-1">{ideaValidationMessage}</span>
            <p className={`col-start-1 row-start-1 ${error ? "invisible" : ""}`}>{privacyNote}</p>
            {error && <p role="alert" className="col-start-1 row-start-1 text-[#912f27]">{error}</p>}
          </div>
          <Screenshot image={image} uploaded={!!screenshotUrl} sending={sending} preparing={preparing} setPreparing={setPreparing}
            onChange={blob => { setImage(blob); setScreenshotUrl(undefined); setError(""); }} />
          {githubAuth.configured && !signedIn && (
            <div data-testid="idea-github-auth" className="menu-note mt-2 flex flex-wrap items-center justify-center gap-x-2">
              <button type="button" className="min-h-10 underline underline-offset-2" disabled={sending || preparing}
                onClick={() => {
                  saveIdeaDraftForSignIn({ prompt });
                  githubAuth.signIn("/?open=idea-intake");
                }}>Sign in with GitHub</button>
              <span>(optional)</span>
            </div>
          )}
          <MenuAction onClick={submit} disabled={!canSubmit}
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
