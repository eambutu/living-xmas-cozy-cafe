"use client";

import { useCallback, useEffect, useState, useSyncExternalStore } from "react";
import { BackSide } from "three";
import {
  areas, defineInteractable, MenuRule, MenuSheet, MenuTabs, repoUrl, useWorldFeed, useCozySfx,
  type Change, type InteractableOverlayProps, type RoadmapItem,
} from "@sdk";
import { paint, usePainting } from "../../rooms/tavern/model";

// One local selection across the DOM and Fiber roots. Each guest browses independently.
const tabs = ["PRs", "Roadmap"] as const;
let selected: typeof tabs[number] = "PRs";
const listeners = new Set<() => void>();
function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}
function select(tab: typeof selected) {
  selected = tab;
  listeners.forEach(update => update());
}
function useTab() {
  return useSyncExternalStore(subscribe, () => selected, () => "PRs" as const);
}

function status(item: Change | RoadmapItem) {
  if ("status" in item) return item.status;
  return item.merged ? "Merged" : "Open";
}

function FeedOverlay({ onClose }: InteractableOverlayProps) {
  const feed = useWorldFeed();
  const tab = useTab();
  const roadmap = tab === "Roadmap";
  const sample = roadmap ? feed.sampleIssues : feed.samplePulls;
  function row(item: Change | RoadmapItem) {
    const issue = "dependsOn" in item;
    const done = item.state === "closed";
    return (
      <div className="menu-row" key={item.number}>
        <div className="min-w-0 flex-1">
          <div className="mb-1 flex flex-wrap items-center gap-2 font-mono text-xs">
            <span className={"rounded px-1.5 py-0.5 font-bold " + (done ? "bg-[#e8daef] text-[#612971]" : "bg-[#d2ebd7] text-[#125447]")}>
              {status(item)}
            </span>
            <span className="text-[#865123]">#{item.number}</span>
            {(!issue || !sample) && <span className="menu-note">@{item.author}</span>}
          </div>
          {issue && sample ? <strong>{item.title}</strong> : (
            <a href={item.url} target="_blank" rel="noopener noreferrer" className="hover:underline">
              <strong className="text-base">{item.title} ↗</strong>
            </a>
          )}
          {issue && !!item.dependsOn.length && (
            <div className="mt-1 flex flex-wrap gap-1 border-l-2 border-[#ba8c58] pl-2 font-mono text-xs">
              {item.dependsOn.map(id => sample ? <span key={id}>← #{id}</span> : (
                <a key={id} href={repoUrl + "/issues/" + id} target="_blank" rel="noopener noreferrer"
                  className="rounded bg-[#e9d2ae] px-2 py-1 hover:underline" aria-label={"Depends on #" + id}>← #{id}</a>
              ))}
            </div>
          )}
        </div>
      </div>
    );
  }
  return (
    <MenuSheet title="Devin World Feed" eyebrow={sample ? "GitHub · Sample archive" : "GitHub · Live"} onClose={onClose}>
      <MenuTabs label="World feed">
        {tabs.map(name => <button key={name} aria-pressed={name === tab} onClick={() => select(name)}>{name}</button>)}
      </MenuTabs>
      {roadmap ? (
        <>
          <a className="menu-action mt-3 block text-center" href={repoUrl + "/issues/new"} target="_blank" rel="noopener noreferrer">
            Propose an Idea ↗
          </a>
          {!feed.issues.length && <p className="menu-aside mt-4">No recent issues. What should we build next?</p>}
          {areas.map(area => {
            const items = feed.issues.filter(item => item.area === area);
            return items.length ? <section key={area}><MenuRule>{area}</MenuRule>{items.map(row)}</section> : null;
          })}
        </>
      ) : (
        <>
          <MenuRule>Recent pull requests</MenuRule>
          {feed.pulls.map(row)}
        </>
      )}
    </MenuSheet>
  );
}

const radius = 9;
const arc = 0.96;
const width = 1728;
const height = 600;
const tabX = 1080;
const tabWidth = 296;

function display(feed: ReturnType<typeof useWorldFeed>, tab: typeof selected, page: number) {
  const roadmap = tab === "Roadmap";
  const sample = roadmap ? feed.sampleIssues : feed.samplePulls;
  const items: (Change | RoadmapItem)[] = roadmap ? areas.flatMap(area => feed.issues.filter(item => item.area === area)) : feed.pulls;
  const start = page * 3 % Math.max(1, items.length);
  const texture = paint(width, height, c => {
    const bg = c.createLinearGradient(0, 0, width, height);
    bg.addColorStop(0, "#10395b");
    bg.addColorStop(0.55, "#07192d");
    bg.addColorStop(1, "#262457");
    c.fillStyle = bg;
    c.fillRect(0, 0, width, height);
    c.fillStyle = "#84d9fe12";
    for (let x = 0; x < width; x += 36) c.fillRect(x, 0, 2, height);
    for (let y = 0; y < height; y += 36) c.fillRect(0, y, width, 2);
    c.fillStyle = "#89ffea";
    c.font = "bold 75px sans-serif";
    c.fillText("Devin", 58, 105);
    c.fillStyle = "#e2faff";
    c.font = "56px sans-serif";
    c.fillText("World Feed", 300, 103);
    c.fillStyle = sample ? "#ffce86" : "#69ffe4";
    c.font = "bold 38px monospace";
    c.fillText(sample ? "ARCHIVE" : "● LIVE", 743, 98);
    tabs.forEach((name, i) => {
      const x = tabX + i * tabWidth;
      c.fillStyle = tab === name ? "#7af7ec" : "#38486d";
      c.beginPath();
      c.roundRect(x, 31, tabWidth - 12, 94, 19);
      c.fill();
      c.fillStyle = tab === name ? "#0c2240" : "#e6f6ff";
      c.font = "bold 49px sans-serif";
      c.textAlign = "center";
      c.fillText(name, x + tabWidth / 2 - 6, 96);
    });
    c.textAlign = "left";
    if (!items.length) c.fillText("Propose an Idea on GitHub ↗", 65, 300);
    for (let i = 0; i < Math.min(3, items.length); i++) {
      const item = items[(start + i) % items.length];
      const y = 155 + i * 141;
      const accent = item.state === "closed" ? "#c6acff" : "#79ffe5";
      c.fillStyle = "#90c2ff44";
      c.fillRect(52, y, width - 104, 3);
      c.fillStyle = accent;
      c.fillRect(55, y + 25, 9, 91);
      c.font = "bold 47px monospace";
      c.fillText("#" + item.number, 95, y + 65);
      c.font = "bold 33px monospace";
      c.fillText(status(item).toUpperCase(), 95, y + 110, 226);
      c.font = "bold 52px sans-serif";
      c.fillStyle = "#ecfaff";
      let title = item.title;
      while (c.measureText(title).width > 1260) title = title.slice(0, -1);
      c.fillText(title + (title.length < item.title.length ? "…" : ""), 350, y + 65);
      c.font = "36px monospace";
      c.fillStyle = "#9dddf7";
      const detail = "area" in item
        ? item.area + item.dependsOn.map(id => "   ← #" + id).join("")
        : "@" + item.author;
      c.fillText(detail, 350, y + 111, 1290);
    }
  });
  // View the inside of a cylinder, reading left to right.
  texture.repeat.x = -1;
  texture.offset.x = 1;
  return texture;
}

function Wall() {
  const feed = useWorldFeed();
  const { playConsoleClick } = useCozySfx();
  const tab = useTab();
  const [page, setPage] = useState(0);
  useEffect(() => {
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const timer = window.setInterval(() => setPage(previous => previous + 1), 7200);
    return () => window.clearInterval(timer);
  }, []);
  const screen = usePainting(useCallback(() => display(feed, tab, page), [feed, tab, page]));
  return (
    <group position={[0, 2.57, radius]}>
      <mesh name="world-feed-display" onClick={event => {
        if (!event.uv || !(event.nativeEvent.target instanceof HTMLCanvasElement)) return;
        const x = (1 - event.uv.x) * width - tabX;
        const y = (1 - event.uv.y) * height;
        if (y < 145 && x >= 0 && x < 2 * tabWidth) {
          event.stopPropagation();
          playConsoleClick();
          select(tabs[Math.floor(x / tabWidth)]);
        }
      }}>
        <cylinderGeometry args={[radius, radius, 3, 48, 1, true, Math.PI - arc / 2, arc]} />
        <meshBasicMaterial side={BackSide} map={screen} />
      </mesh>
      {[-1, 1].map(side => (
        <group key={side} position-y={side * 1.6}>
          <mesh>
            <cylinderGeometry args={[radius - 0.08, radius - 0.08, 0.2, 48, 1, true, Math.PI - arc / 2, arc]} />
            <meshStandardMaterial color="#45536f" side={BackSide} />
          </mesh>
          <mesh>
            <cylinderGeometry args={[radius - 0.09, radius - 0.09, 0.039, 48, 1, true, Math.PI - arc / 2, arc]} />
            <meshBasicMaterial color="#82f9ff" side={BackSide} />
          </mesh>
        </group>
      ))}
    </group>
  );
}

export default defineInteractable({
  slug: "world-feed",
  roomSlug: "basement",
  title: "Devin World Feed",
  promptLabel: "Open world feed",
  position: [0, 0, -5.15],
  interactionRadius: 4.4,
  cue: { anchor: [0, 1.12, 0.45], radii: [3.6, 0.8] },
  obstacles: Array.from({ length: 9 }, (_, i) => {
    const x = (i - 4) * 0.94;
    return { x, z: radius - Math.sqrt(radius ** 2 - x ** 2) - 0.18, width: 0.95, depth: 0.98 };
  }),
  Component: Wall,
  Overlay: FeedOverlay,
});
