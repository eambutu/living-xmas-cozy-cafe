"use client";

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import {
  defineInteractable, MenuAction, MenuRule, MenuSheet, submitIdea, useCozySfx, useEmitRoomEvent, useWorld,
  useSubmittedIssues, type Idea, type InteractableOverlayProps, type Receipt,
} from "@sdk";
import { position, Terminal } from "./Terminal";

const categories = {
  room: "New room", interactable: "Interactive prop", cozy: "Cozy detail", social: "Social activity",
};

function Confirmation({ result }: { result: Receipt }) {
  const saved = useSubmittedIssues();
  const draft = result.mode === "prefill";
  return (
    <div role="status">
      <MenuRule>{draft ? "Draft · not submitted" : result.queued ? "Queued for AI triage" : "Issue created · not queued"}</MenuRule>
      <p>
        {draft && "Posting this draft uses your own GitHub account. "}
        {(draft || !result.queued) && "A maintainer may need to add the intake label. "}
        AI triage turns suitable ideas into roadmap tasks with clear steps for a café builder.
        {!draft && (saved.includes(result.number)
          ? " Check My Tasks with /factory mine in this browser."
          : " This browser couldn’t save the bookmark. Keep the GitHub link below.")}
      </p>
      <a className="menu-action mt-4 block text-center" target="_blank" rel="noopener noreferrer"
        href={draft ? result.fallbackUrl : result.issueUrl}>
        {draft ? "Open prefilled GitHub issue" : "View issue #" + result.number} ↗
      </a>
    </div>
  );
}

const uncertain = "We couldn’t confirm your idea. Check GitHub Issues before trying again.";

function Prompt({ onClose, section }: InteractableOverlayProps) {
  const fromChat = section !== undefined;
  const [prompt, setPrompt] = useState(section ?? "");
  const [category, setCategory] = useState<Idea["category"]>("cozy");
  const [result, setResult] = useState<Receipt>();
  const [error, setError] = useState("");
  const [sending, setSending] = useState(false);
  const emit = useEmitRoomEvent("idea-intake");
  const { roomSlug } = useWorld();
  const inBasement = useRef(false);
  useLayoutEffect(() => {
    inBasement.current = roomSlug === "basement";
    return () => { inBasement.current = false; };
  }, [roomSlug]);
  const { playSoftChime } = useCozySfx();
  const preview = prompt.normalize("NFKC").replace(/\p{Cf}/gu, "").replace(/\s+/g, " ").trim();
  const validLength = prompt.length <= 280 && preview.length >= 12 && preview.length <= 280;
  const [reviewing, setReviewing] = useState(fromChat && validLength);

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
    if (sending || !reviewing || !validLength) return;
    setSending(true);
    setError("");
    try {
      const receipt = await submitIdea({ prompt: prompt.trim(), category });
      setResult(receipt);
      if (!fromChat && inBasement.current && receipt.mode === "created" && receipt.queued) {
        emit("pulse", { pulse: receipt.pulse });
      }
      playSoftChime();
    } catch (reason) {
      const message = reason instanceof Error ? reason.message : "";
      // The SDK forwards the intake's validation and throttle messages, but transport errors are ambiguous.
      setError(/^(Use 12–280|Please submit from|The idea tube is full)/.test(message) ? message : uncertain);
    } finally {
      setSending(false);
    }
  }

  return (
    <MenuSheet title="Prompt a Change" eyebrow="Factory idea drop" onClose={() => { if (!sending) onClose(); }}>
      {result ? <Confirmation result={result} /> : (
        <>
          {reviewing ? (
            <>
              <MenuRule>Public GitHub preview</MenuRule>
              <p>Visitor: Guest · Category: {category}</p>
              <blockquote className="my-3 rounded bg-[#fffaf0] p-3 wrap-anywhere">{preview}</blockquote>
              <p>GitHub shows your full idea without your café name or ID. The title includes a snippet
                that may appear on the Basement World Feed. Leave out personal details.
                Posting a prefilled draft uses your GitHub account.</p>
              {error && <p role="alert" className="mt-2 text-[#912f27]">{error}</p>}
              <MenuAction onClick={submit} disabled={sending} className="mt-3 w-full">
                {sending ? "Sending…" : "Confirm and send"}
              </MenuAction>
            </>
          ) : (
            <>
              <MenuRule>What should we build?</MenuRule>
              <select aria-label="Category" value={category}
                onChange={event => setCategory(event.target.value as Idea["category"])} className="min-h-10 font-bold">
                {Object.entries(categories).map(([id, label]) => <option key={id} value={id}>{label}</option>)}
              </select>
              <textarea aria-label="Your idea" aria-describedby="idea-count" required minLength={12} maxLength={280}
                value={prompt} onChange={event => setPrompt(event.target.value)}
                className="mt-3 block w-full resize-none rounded border border-[#b08a56] bg-[#fffaf0] p-3 text-base"
                rows={4} placeholder="A little bell that rings when the first snow falls…" />
              <p id="idea-count" className="menu-note mt-1">Plain text · 12–280 characters · {prompt.length}/280</p>
              {fromChat && !validLength && <p role="alert">Use /triage followed by 12–280 characters of plain text.</p>}
              <p className="my-3">Review your idea before posting publicly on GitHub as Guest.</p>
              <MenuAction onClick={() => setReviewing(true)} disabled={!validLength} className="w-full">
                Review idea
              </MenuAction>
            </>
          )}
          <div className="mt-2 flex gap-2">
            {reviewing && (
              <MenuAction className="flex-1" onClick={() => { setReviewing(false); setError(""); }} disabled={sending}>
                Edit
              </MenuAction>
            )}
            <MenuAction className="flex-1" onClick={onClose} disabled={sending}>Cancel</MenuAction>
          </div>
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
  cue: { anchor: [0, 2.42, 0], radii: [0.67, 0.67] },
  interactionRadius: 2.15,
  Component: Terminal,
  Overlay: Prompt,
});
