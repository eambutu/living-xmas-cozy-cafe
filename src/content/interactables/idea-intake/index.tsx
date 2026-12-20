"use client";

import { useState, type FormEvent } from "react";
import {
  defineInteractable, MenuAction, MenuRule, MenuSheet, submitIdea, useCozySfx, useEmitRoomEvent,
  type Idea, type InteractableOverlayProps, type Receipt,
} from "@sdk";
import { position, Terminal } from "./Terminal";

const categories = {
  room: "New room", interactable: "Interactive prop", cozy: "Cozy detail", social: "Social activity",
};

function Confirmation({ result }: { result: Receipt }) {
  const draft = result.mode === "prefill";
  return (
    <div role="status">
      <MenuRule>{draft ? "Draft ready" : result.queued ? "Queued for AI triage" : "Issue created"}</MenuRule>
      <p>
        {draft && "Finish posting your idea on GitHub. "}
        {(draft || !result.queued) && "A maintainer may need to add the intake label. "}
        AI triage turns suitable ideas into roadmap tasks with clear steps for a café builder.
      </p>
      <a className="menu-action mt-4 block text-center" target="_blank" rel="noopener noreferrer"
        href={draft ? result.fallbackUrl : result.issueUrl}>
        {draft ? "Open prefilled GitHub issue" : "View issue #" + result.number} ↗
      </a>
    </div>
  );
}

function Prompt({ onClose }: InteractableOverlayProps) {
  const [prompt, setPrompt] = useState("");
  const [category, setCategory] = useState<Idea["category"]>("cozy");
  const [result, setResult] = useState<Receipt>();
  const [error, setError] = useState("");
  const [sending, setSending] = useState(false);
  const emit = useEmitRoomEvent("idea-intake");
  const { playSoftChime } = useCozySfx();

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (sending || prompt.trim().length < 12) return;
    setSending(true);
    setError("");
    try {
      const receipt = await submitIdea({ prompt: prompt.trim(), category });
      setResult(receipt);
      if (receipt.mode === "created" && receipt.queued) {
        emit("pulse", { number: receipt.number, author: receipt.author, snippet: receipt.snippet });
      }
      playSoftChime();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "We couldn’t confirm your idea. Check GitHub before trying again.");
    } finally {
      setSending(false);
    }
  }

  return (
    <MenuSheet title="Prompt a Change" eyebrow="Factory idea drop" onClose={onClose}>
      {result ? <Confirmation result={result} /> : (
        <form onSubmit={submit}>
          <MenuRule>What should we build?</MenuRule>
          <select aria-label="Category" disabled={sending} value={category}
            onChange={event => setCategory(event.target.value as Idea["category"])} className="min-h-10 font-bold">
            {Object.entries(categories).map(([id, label]) => <option key={id} value={id}>{label}</option>)}
          </select>
          <textarea aria-label="Your idea" aria-describedby="idea-count" required minLength={12} maxLength={280}
            value={prompt} disabled={sending} onChange={event => setPrompt(event.target.value)}
            className="mt-3 block w-full resize-none rounded border border-[#b08a56] bg-[#fffaf0] p-3 text-base"
            rows={4} placeholder="A little bell that rings when the first snow falls…" />
          <p id="idea-count" className="menu-note mt-1 flex justify-between">
            <span>Plain text · 12 characters minimum</span>
            <span>{prompt.length}/280</span>
          </p>
          <p className="my-3">Your idea goes to a public GitHub issue. AI triage turns suitable ideas into roadmap tasks.</p>
          {error && <p role="alert" className="mb-2 text-[#912f27]">{error}</p>}
          <MenuAction type="submit" disabled={sending || prompt.trim().length < 12} className="w-full">
            {sending ? "Sending…" : "Send to the factory"}
          </MenuAction>
        </form>
      )}
    </MenuSheet>
  );
}

export default defineInteractable({
  slug: "idea-intake",
  roomSlug: "basement",
  title: "Factory Idea Drop",
  promptLabel: "Prompt a Change",
  position,
  colliders: [{ x: 0, z: 0, radius: 0.58 }],
  cue: { anchor: [0, 2.42, 0], radii: [0.67, 0.67] },
  interactionRadius: 2.15,
  Component: Terminal,
  Overlay: Prompt,
});
