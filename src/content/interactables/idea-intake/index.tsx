"use client";

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import {
  defineInteractable, MenuAction, MenuRule, MenuSheet, submitIdea, useCozySfx, useEmitRoomEvent, useWorld,
  uploadIntakeScreenshot, useSubmittedIssues, type Idea, type InteractableOverlayProps, type Receipt,
} from "@sdk";
import { Screenshot } from "./Screenshot";
import { position, Terminal } from "./Terminal";

const categories = {
  room: "New room", interactable: "Interactive prop", cozy: "Cozy detail", social: "Social activity",
};

function Confirmation({ result }: { result: Receipt }) {
  const saved = useSubmittedIssues();
  const draft = result.mode === "prefill";
  return (
    <div role="status">
      <p>
        {draft ? "Draft not submitted. Posting uses your own GitHub account." : (
          <>
            {result.queued ? "Queued for AI triage" : "Issue created, not queued"}
            {saved.includes(result.number) ? " — track with /factory mine." : " — bookmark failed, keep this link."}
          </>
        )}
      </p>
      <a className="menu-action mt-4 block text-center" target="_blank" rel="noopener noreferrer"
        href={draft ? result.fallbackUrl : result.issueUrl}>
        {draft ? "Open GitHub draft" : "View issue #" + result.number} ↗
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
  const [preparing, setPreparing] = useState(false);
  const [image, setImage] = useState<Blob>();
  const [screenshotUrl, setScreenshotUrl] = useState<string>();
  const emit = useEmitRoomEvent("idea-intake");
  const { roomSlug } = useWorld();
  const inBasement = useRef(false);
  useLayoutEffect(() => {
    inBasement.current = roomSlug === "basement";
    return () => { inBasement.current = false; };
  }, [roomSlug]);
  const { playSoftChime } = useCozySfx();
  const normalized = prompt.normalize("NFKC").replace(/\p{Cf}/gu, "").replace(/\s+/g, " ").trim();
  const validLength = prompt.length <= 280 && normalized.length >= 12 && normalized.length <= 280;
  const feedback = !validLength && (fromChat || prompt.length > 0) ? "Use 12–280 characters of plain text." : error;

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
    if (sending || preparing || !validLength) return;
    setSending(true);
    setError("");
    let url = screenshotUrl;
    try {
      if (image && !url) {
        url = await uploadIntakeScreenshot(image);
        setScreenshotUrl(url);
      }
      const receipt = await submitIdea({ prompt: prompt.trim(), category, screenshotUrl: url });
      setResult(receipt);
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
      setError(/^(Use 12–280|Please submit from|The idea tube is full)/.test(message) ? message : uncertain);
    } finally {
      setSending(false);
    }
  }

  return (
    <MenuSheet title="Prompt a Change" eyebrow="Factory idea drop" onClose={() => { if (!sending) onClose(); }}>
      {result ? <Confirmation result={result} /> : (
        <>
          <MenuRule>What should we build?</MenuRule>
          <select aria-label="Category" value={category} disabled={sending}
            onChange={event => setCategory(event.target.value as Idea["category"])} className="min-h-10 font-bold">
            {Object.entries(categories).map(([id, label]) => <option key={id} value={id}>{label}</option>)}
          </select>
          <textarea aria-label="Your idea" aria-describedby="idea-count" required minLength={12} maxLength={280}
            value={prompt} disabled={sending} onChange={event => { setPrompt(event.target.value); setError(""); }}
            className="mt-3 block w-full resize-none rounded border border-[#b08a56] bg-[#fffaf0] p-3 text-base"
            rows={4} placeholder="A little bell that rings when the first snow falls…" />
          <div className="mt-1 flex gap-2 text-sm">
            {feedback && <p role="alert" className="text-[#912f27]">{feedback}</p>}
            <span id="idea-count" className="menu-note ml-auto shrink-0 whitespace-nowrap tabular-nums">{prompt.length}/280</span>
          </div>
          <Screenshot image={image} uploaded={!!screenshotUrl} sending={sending} preparing={preparing} setPreparing={setPreparing}
            onChange={blob => { setImage(blob); setScreenshotUrl(undefined); setError(""); }} />
          <p id="idea-notice" className="my-3 text-sm">
            Posts publicly on GitHub or gives you a draft to post from your account.
            No café name or ID. Snippets may appear on the Basement World Feed. Omit personal details.
          </p>
          <MenuAction onClick={submit} disabled={sending || preparing || !validLength} className="w-full"
            aria-describedby={image ? "idea-notice image-notice" : "idea-notice"}>
            {sending ? "Sending…" : "Send idea"}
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
  cue: { anchor: [0, 2.42, 0], radii: [0.67, 0.67] },
  interactionRadius: 2.15,
  Component: Terminal,
  Overlay: Prompt,
});
