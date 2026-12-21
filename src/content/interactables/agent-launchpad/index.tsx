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

const starters = [
  {
    title: "A wind-up snow globe",
    task: "A tabletop snow globe in the tavern that guests can wind up for a few seconds of gentle snowfall.",
  },
  {
    title: "A winter reading loft",
    task: "A tiny reading loft with a warm window seat and a clear way back to the tavern.",
  },
  {
    title: "A cat by the hearth",
    task: "A sleeping cat by the hearth that shows a little heart when a guest pets it.",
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
  const prompt = `Inspect ${repoUrl}, especially DESIGN.md and relevant rooms and interactables. Check for duplicates, then file one scoped GitHub Issue for this idea: ${starter.task} Give it a clear title, describe the cozy guest experience and include testable acceptance criteria for desktop and touch. Leave implementation and roadmap decisions to the Tavern Factory.`;

  return (
    <MenuSheet title="Idea Launchpad" eyebrow="Open Agent Factory · B1" onClose={onClose}>
      <MenuRule>Start in café chat</MenuRule>
      <p>Close this menu, then type <code>/</code> in chat to see commands. Try <code>/triage Add a snow globe by the bar</code> to open Idea Drop and review your idea before posting publicly.</p>
      <p className="mt-2">The Tavern Factory screens ideas. Follow selected projects with <code>/factory</code> or check bookmarks from this browser with <code>/factory mine</code>.</p>
      <MenuRule>Using your own agent?</MenuRule>
      <p className="menu-note">Choose a starter and ask your agent to file a GitHub Issue.</p>
      <select className="my-2 min-h-10 font-bold" aria-label="Starter prompt" value={selection}
        onChange={event => setSelection(Number(event.target.value))}>
        {starters.map(({ title }, i) => <option key={title} value={i}>{title}</option>)}
      </select>
      <CopyAction key={starter.title} label="Copy prompt" value={prompt} />
      <details className="mt-2">
        <summary className="cursor-pointer text-sm font-bold text-[#1b483b]">Preview prompt</summary>
        <p className="menu-note mt-1 select-all">{prompt}</p>
      </details>
      <FactoryPulse />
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
  title: "Idea Launchpad",
  promptLabel: "Explore café ideas",
  position: [desks[0].x, 0, desks[0].z],
  interactionRadius: 2.65,
  cue: { anchor: [0, 3.95, 0], radii: [1.44, 0.84] },
  Component: Kiosk,
  Overlay: Launchpad,
});
