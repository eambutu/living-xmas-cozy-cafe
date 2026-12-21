"use client";

import { useEffect, useState } from "react";
import {
  defineInteractable, MenuAction, MenuRule, MenuSheet, repoUrl, useWorldFeed, type InteractableOverlayProps,
} from "@sdk";
import { desks } from "../../rooms/basement/Pods";
import { Kiosk } from "./Kiosk";

const roadmap = repoUrl + "/issues?q=is%3Aissue+is%3Aopen+label%3Aroadmap+-label%3Astatus%3Atriage+-label%3Aintake";
const links = [
  ["GitHub Repository", repoUrl],
  ["AGENTS.md Guide", repoUrl + "/blob/main/AGENTS.md"],
  ["Open Roadmap Issues", roadmap],
  ["Propose a Feature Issue", repoUrl + "/issues/new/choose"],
];

const steps = [
  "Claim or open a roadmap issue",
  "Point your coding agent at your fork",
  "Edit src/content/** & open a PR",
  "Devin triages, reviews & runs CI",
  "Auto-merge / Devin lands & deploys live",
];

const starters = [
  {
    title: "Add a Cozy Interactable",
    task: "Build a wind-up snow globe for a free tabletop in the tavern. Use defineInteractable in src/content/interactables/snow-globe/index.tsx. Animate a gentle snowfall on interaction and use MenuSheet to let guests choose the snow color. Check clicks, E and mobile taps.",
  },
  {
    title: "Build a New 3D Room",
    task: "Build a tiny winter reading loft with defineRoom in src/content/rooms/reading-loft/index.tsx. Add a window seat, warm lamps with a shared switch, colliders, a clear spawn and a return portal to the tavern. Test sitting and walking through both doorways. Coordinate the tavern entrance if needed.",
  },
  {
    title: "Tackle a Roadmap Issue",
    task: `Choose an unclaimed content issue from ${roadmap}. Check dependencies and acceptance criteria first. If none is ready, suggest a small issue and wait for my choice. Implement the change and test its acceptance criteria.`,
  },
];

function CopyAction({ label, value }: { label: string; value: string }) {
  const [status, setStatus] = useState<"idle" | "copied" | "manual">("idle");
  useEffect(() => {
    if (status !== "copied") return;
    const timer = window.setTimeout(() => setStatus("idle"), 2500);
    return () => window.clearTimeout(timer);
  }, [status]);

  async function copy() {
    try {
      await navigator.clipboard.writeText(value);
      setStatus("copied");
    } catch {
      setStatus("manual");
    }
  }

  return (
    <>
      <MenuAction className="w-full" aria-label={label} onClick={copy}>
        <span aria-live="polite">{status === "copied" ? "Copied!" : label}</span>
      </MenuAction>
      {status === "manual" && (
        <p role="status" className="menu-note mt-2">
          Clipboard unavailable. Select and copy this text.
          <span className="block select-all">{value}</span>
        </p>
      )}
    </>
  );
}

function FactoryPulse() {
  const { pulls, issues, samplePulls, sampleIssues, health } = useWorldFeed();
  const metrics = [
    { label: "In progress", count: issues.filter(issue => issue.state === "open" && issue.status === "In Progress").length, sample: sampleIssues },
    { label: "Open PRs", count: pulls.filter(pr => pr.state === "open").length, sample: samplePulls },
    { label: "Open roadmap", count: issues.filter(issue => issue.state === "open" && issue.status !== "intake").length, sample: sampleIssues },
    { label: "Merged PRs", count: pulls.filter(pr => pr.merged).length, sample: samplePulls },
  ];
  return (
    <>
      <MenuRule>{samplePulls && sampleIssues ? "Factory pulse · Archive" : "Live factory pulse"}</MenuRule>
      <dl className="grid grid-cols-2 gap-y-2 rounded bg-[#102438] py-2 text-center text-xs text-[#ffedcf] sm:grid-cols-4 sm:divide-x sm:divide-[#b99056]">
        {metrics.map(({ label, count, sample }) => (
          <div key={label} className="flex flex-col-reverse justify-end">
            <dt>{label}{sample && " (sample)"}</dt>
            <dd className="font-mono text-xl font-bold text-[#86ffed]">{count}</dd>
          </div>
        ))}
      </dl>
      <p className="menu-note mt-1">Counts from the most recent World Feed entries.</p>
      {health && (
        <p className="menu-note mt-1">
          Last 2h · {health.mergesPerHour.toFixed(1)} merges/h
          {health.queueMinutes !== null && ` · Median queue ${health.queueMinutes.toFixed(1)} min`}
          {health.redMinutes !== null && (health.redMinutes > 0 ? ` · Main red ${Math.ceil(health.redMinutes)} min` : " · Main green")}
        </p>
      )}
    </>
  );
}

function Launchpad({ onClose }: InteractableOverlayProps) {
  const [selection, setSelection] = useState(0);
  const starter = starters[selection];
  const prompt = `Work on a new branch from main in a fork of ${repoUrl}. Read AGENTS.md and DESIGN.md first. Before writing code, claim an open roadmap issue (move status:queued to status:in-progress) or open a new one with a title, one-paragraph goal, and labels roadmap + one area:* + status:in-progress. ${starter.task} Edit only src/content/** using @sdk and procedural assets. Run pnpm verify and pnpm build, then open a content-only PR with screenshots and Closes #N (or Part of #N) in the PR description — Devin handles triage, review, CI, merge, and deploy from there. Do not merge/rebase main into your branch unless GitHub reports CONFLICTING or a failing check is fixed on main. Batch review fixes into one push. Don't push while CI is running unless the push fixes a failure.`;

  return (
    <MenuSheet title="Point Your Agent Here" eyebrow="Open Agent Factory · B1" onClose={onClose}>
      <FactoryPulse />
      <MenuRule>Point your agent at this repo</MenuRule>
      <p className="mb-2 select-all font-mono text-[13px]">{repoUrl.slice("https://github.com/".length)}</p>
      <CopyAction label="Copy repo URL" value={repoUrl} />
      <p className="menu-note mt-3">Paste a starter prompt into Devin, Claude Code, Codex, Cursor or your coding agent of choice.</p>
      <select className="my-2 min-h-10 font-bold" aria-label="Starter prompt" value={selection}
        onChange={event => setSelection(Number(event.target.value))}>
        {starters.map(({ title }, i) => <option key={title} value={i}>{title}</option>)}
      </select>
      <CopyAction key={starter.title} label="Copy prompt" value={prompt} />
      <details className="mt-2">
        <summary className="cursor-pointer text-sm font-bold text-[#1b483b]">Preview prompt</summary>
        <p className="menu-note mt-1 select-all">{prompt}</p>
      </details>
      <MenuRule>5-step factory loop</MenuRule>
      <ol className="ml-2 border-l border-[#bb945f]">
        {steps.map((step, i) => (
          <li key={step} className="-ml-2.5 flex items-center gap-2 py-0.5">
            <span className="grid size-5 shrink-0 place-items-center rounded-full bg-[#1b483b] font-mono text-xs text-[#fff3d7]">
              {i + 1}
            </span>
            {step}
          </li>
        ))}
      </ol>
      <MenuRule>On GitHub</MenuRule>
      <div className="grid grid-cols-2 gap-x-2">
        {links.map(([label, url]) => (
          <a key={url} href={url} target="_blank" rel="noopener noreferrer"
            className="flex min-h-10 items-center text-[13px] font-bold text-[#1b483b] hover:underline">
            {label} ↗
          </a>
        ))}
      </div>
    </MenuSheet>
  );
}

export default defineInteractable({
  slug: "agent-launchpad",
  roomSlug: "basement",
  title: "Point Your Agent Here",
  promptLabel: "Point your agent here",
  position: [desks[0].x, 0, desks[0].z],
  interactionRadius: 2.65,
  cue: { anchor: [0, 3.95, 0], radii: [1.44, 0.84] },
  Component: Kiosk,
  Overlay: Launchpad,
});
