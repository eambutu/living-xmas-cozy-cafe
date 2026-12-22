"use client";

import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { useFrame } from "@react-three/fiber";
import type { Group } from "three";
import {
  defineInteractable, MenuAction, MenuRule, MenuSheet, useEmitRoomEvent, useRoomEvent, useCozySfx,
  repoUrl, useWorldFeed, isConsoleCommand, type ConsoleCommand, type InteractableOverlayProps,
  paint, Scenery, usePainting, type Model,
} from "@sdk";
import { Workstation, consoleDesk } from "../../rooms/basement/Pods";
import { factory, feedSource, stages, type Feed } from "../world-feed/factory";
import "./terminal.css";

const commands: Record<ConsoleCommand, [string, string]> = {
  status: ["SYSTEM OK", "All paws on deck."],
  agents: ["DEVIN ONLINE", "One agent is tuning the fireplace. One is reviewing snowflakes. The third is looking for the cat."],
  ship: ["PR MERGED", "Confetti deployed to the sandbox. The tavern gets one commit cozier."],
  coffee: ["418 TEAPOT", "Espresso build failed. Found tea in the coffee cache. Try sudo coffee."],
  cozy: ["COZY +1", "Swapped the server fans for purring cats. Try meow."],
  credits: ["BUILT TOGETHER", "Phillip, Devin and every guest who opened a pull request. Try git blame."],
  "sudo coffee": ["BREW COMPLETE", "Root access granted to the espresso machine. Two shots, no flags."],
  meow: ["=^..^=", "The cat has approved your changes and is sleeping on the Enter key."],
  "git blame": ["SANTA", "Co-authored by nine reindeer. Rudolph handled the red status LEDs."],
};

const groups = {
  Factory: ["help", "status", "prs", "roadmap", "factory", "clear"],
  Fun: ["agents", "ship", "coffee", "cozy", "credits"],
};
const pipeline = [
  ["Issue", "The Tavern Factory screens ideas and selects projects."],
  ["Agent PR", "A cloud agent builds the change and opens a PR."],
  ["CI + Devin Review", "Guardrails check the build, content and WebGL. Devin reviews the code."],
  ["Auto-Merge", "Eligible content PRs merge when checks and approvals pass."],
  ["Vercel", "The next deployment brings the update into the café."],
];

function Telemetry({ feed }: { feed: Feed }) {
  const { lanes, hasHolds } = factory(feed);
  return (
    <>
      <p className="mb-2 text-[#abefdf]">Factory health · {feedSource(feed)}</p>
      <dl className="grid grid-cols-3 gap-1 text-center">
        {stages.map(stage => (
          <div key={stage} className="flex flex-col-reverse justify-end gap-1 rounded bg-[#244059] py-2">
            <dt className="text-[11px] leading-tight">{stage}</dt>
            <dd className="text-lg leading-none font-bold text-[#89ffea]">{lanes[stage].length}</dd>
          </div>
        ))}
      </dl>
      <p className="mt-2">{hasHolds ? "Check dependencies with roadmap." : "No dependency holds in this feed."}</p>
    </>
  );
}

function Tickets({ feed, pulls }: { feed: Feed; pulls: boolean }) {
  const { lanes, dependencies } = factory(feed, pulls ? "PRs" : "Roadmap");
  const selected = stages.filter(stage => lanes[stage].length);
  return (
    <>
      <p className="text-[#9dcbeb]">{feedSource(feed)}</p>
      {selected.map(stage => (
        <div className="mt-2" key={stage}>
          <strong className="text-[#89ffea]">{stage} · {lanes[stage].length}</strong>
          {lanes[stage].map(item => (
            <p key={item.number} className="mt-1">
              {!pulls && feed.sampleIssues ? <>#{item.number} {item.title}</> : (
                <a href={item.url} target="_blank" rel="noopener noreferrer" className="hover:underline">
                  <span className="text-[#ffd393]">#{item.number}</span> {item.title} ↗
                </a>
              )}
              {"area" in item && item.dependsOn.map(id => {
                const state = dependencies.get(id);
                if (state === "done") return null;
                const label = (state === "waiting" ? "Waiting on #" : "Verify #") + id;
                return feed.sampleIssues ? <span className="block text-[#ffb8aa]" key={id}>{label}</span> : (
                  <a key={id} className="block text-[#ffb8aa] hover:underline"
                    href={repoUrl + "/issues/" + id} target="_blank" rel="noopener noreferrer">{label} ↗</a>
                );
              })}
            </p>
          ))}
        </div>
      ))}
    </>
  );
}

function reply(command: string, feed: Feed) {
  switch (command) {
    case "help":
      return <>
        <p><b>Factory</b> · status, prs, roadmap, factory</p>
        <p><b>Shell</b> · help, clear, ↑ ↓ history</p>
        <p><b>Fun</b> · {groups.Fun.join(", ")}, sudo coffee, meow, git blame</p>
      </>;
    case "status": return <Telemetry feed={feed} />;
    case "prs": return <Tickets feed={feed} pulls />;
    case "roadmap": return <Tickets feed={feed} pulls={false} />;
    case "factory":
      return pipeline.map(([step, detail], index) => (
        <p key={step} className="mb-1"><b className="text-[#89ffea]">{index + 1}. {step}</b> · {detail}</p>
      ));
    default:
      if (isConsoleCommand(command)) return commands[command][1];
      return "Unknown command. Try help for the list.";
  }
}

type Entry = { id: number; command: string; output: ReactNode };

function Terminal({ onClose }: InteractableOverlayProps) {
  const { playConsoleClick } = useCozySfx();
  const feed = useWorldFeed();
  const emit = useEmitRoomEvent("devin-console");
  const screen = useRef<HTMLDivElement>(null);
  const nextId = useRef(1);
  const [entries, setEntries] = useState<Entry[]>([]);
  const [history, setHistory] = useState<string[]>([]);
  const [cursor, setCursor] = useState(0);
  const [draft, setDraft] = useState("");
  const input = cursor ? history[cursor - 1] : draft;

  useEffect(() => {
    const element = screen.current;
    // Keep the command visible at the start of a long listing.
    if (element && element.lastElementChild instanceof HTMLElement) {
      element.scrollTop = element.lastElementChild.offsetTop;
    }
  }, [entries]);

  function run(text: string) {
    const command = text.trim().toLowerCase();
    if (!command) return;
    playConsoleClick();
    setCursor(0);
    setDraft("");
    setHistory(previous => [command, ...previous].slice(0, 15));
    if (command === "clear") {
      setEntries([]);
      return;
    }
    if (isConsoleCommand(command)) emit("celebrate", command);
    const entry = { id: nextId.current++, command, output: reply(command, feed) };
    setEntries(previous => [...previous.slice(-14), entry]);
  }

  return (
    <MenuSheet title="Devin Command Console" eyebrow="Cloud agents · B1" onClose={onClose}>
      <div className="rounded-md border-2 border-[#513828] bg-[#0d2234] font-mono text-[13px] leading-relaxed text-[#dfedf8] shadow-inner">
        <div className="flex flex-wrap justify-between gap-x-2 border-b border-[#39546b] bg-[#183348] px-3 py-2 text-xs">
          <span className="text-[#89ffea]">● devin@hearth-and-mug</span>
          <span>↑ ↓ history</span>
        </div>
        <div ref={screen} role="status" aria-atomic="false" tabIndex={0}
          className="relative h-[clamp(160px,28dvh,280px)] overflow-y-auto overscroll-contain px-3 pb-3 [scrollbar-width:thin]">
          {!history.length && <div className="pt-3">
            <p className="mb-2 text-[#ffd393]">Welcome to the software factory.</p>
            <Telemetry feed={feed} />
            <p className="mt-2">Type help for commands or coffee for a break.</p>
          </div>}
          {entries.map(entry => (
            <div key={entry.id} className="pt-3">
              <p className="font-bold text-[#ffd393]">~ $ {entry.command}</p>
              {entry.output}
            </div>
          ))}
        </div>
        <form className="flex items-center gap-2 border-t border-[#39546b] p-2 pl-3"
          onSubmit={event => { event.preventDefault(); run(input); }}>
          <span aria-hidden="true" className="text-[#89ffea]">$</span>
          <input aria-label="Devin command" placeholder="Enter command" value={input} maxLength={40}
            className="min-w-0 flex-1 p-1 text-base placeholder:text-[#a7bed0]"
            autoComplete="off" autoCapitalize="off" spellCheck={false}
            onChange={event => { setDraft(event.target.value); setCursor(0); }}
            onKeyDown={event => {
              if (event.nativeEvent.isComposing) return;
              if (event.key !== "ArrowUp" && event.key !== "ArrowDown") return;
              event.preventDefault();
              const step = event.key === "ArrowUp" ? 1 : -1;
              setCursor(previous => Math.max(0, Math.min(history.length, previous + step)));
            }} />
          <MenuAction type="submit">Run</MenuAction>
        </form>
      </div>
      {Object.entries(groups).map(([name, keys]) => (
        <div key={name}>
          <MenuRule>{name}</MenuRule>
          <div className="flex flex-wrap gap-1.5">
            {keys.map(command => (
              <button className="menu-key font-mono" key={command} onClick={() => run(command)}>{command}</button>
            ))}
          </div>
        </div>
      ))}
      <a className="menu-row mt-2 font-bold text-[#1b483b] hover:underline"
        href={repoUrl + "/issues"} target="_blank" rel="noopener noreferrer">Browse GitHub Issues →</a>
      <p className="menu-note">Close this console, then use chat to suggest ideas with /idea and follow projects with /factory.</p>
    </MenuSheet>
  );
}

function companion(m: Model) {
  m.add("ball", "#cfecff", [0, 0, 0], [0.446, 0.411, 0.406]);
  m.add("ball", "#0c1d35", [0, 0, 0.17], [0.401, 0.312, 0.292]);
  m.add("ring", "#50c6e4", [0, 0, 0], [0.47, 0.467, 0.43]);
  for (const side of [-1, 1]) {
    m.add("bulb", "#85fff3", [side * 0.119, 0.018, 0.446], [0.036, 0.081, 0.037]);
    m.add("cushion", "#619bff", [side * 0.438, 0, 0], [0.184, 0.321, 0.289]);
    m.add("ball", "#92efff", [side * 0.34, -0.4, 0.11], [0.104, 0.143, 0.093]);
  }
  m.add("haze", "#55e4ff", [0, 0, -0.21], [2.08, 2.08, 1]);
}

function Reaction({ command }: { command: ConsoleCommand }) {
  const badge = usePainting(useCallback(() => paint(512, 112, c => {
    c.fillStyle = "#103357";
    c.fillRect(0, 0, 512, 112);
    c.strokeStyle = c.fillStyle = command === "ship" ? "#ffda83" : "#6ffff0";
    c.lineWidth = 8;
    c.strokeRect(0, 0, 512, 112);
    c.font = "bold 60px monospace";
    c.textAlign = "center";
    c.fillText(commands[command][0], 256, 77, 474);
  }), [command]));
  return (
    <group name={"reaction:" + command}>
      <mesh position={[0, -0.81, 0.45]}>
        <planeGeometry args={[2.44, 0.53]} />
        <meshBasicMaterial map={badge} />
      </mesh>
      {Array.from({ length: 12 }, (_, i) => (
        <mesh key={i} position={[1.1 * Math.sin(i * Math.PI / 6), 0.66 * Math.cos(i * Math.PI / 6), 0]}>
          <octahedronGeometry args={[i % 2 ? 0.056 : 0.092]} />
          <meshBasicMaterial color={i % 2 ? "#fff6ad" : "#6ef6ff"} />
        </mesh>
      ))}
    </group>
  );
}

function Console() {
  const orb = useRef<Group>(null!);
  const [reaction, setReaction] = useState<{ command: ConsoleCommand }>();
  useRoomEvent("devin-console", "celebrate", value => {
    if (isConsoleCommand(value)) setReaction({ command: value });
  });
  useEffect(() => {
    if (!reaction) return;
    const timer = window.setTimeout(() => setReaction(undefined), 7500);
    return () => window.clearTimeout(timer);
  }, [reaction]);
  useFrame(({ clock }, delta) => {
    const t = clock.elapsedTime;
    const robot = orb.current;
    const ease = 1 - Math.exp(-delta * 5);
    // Float toward the aisle so the command sheet doesn't conceal the reply.
    robot.position.x += ((reaction ? -2.85 : 0) - robot.position.x) * ease;
    robot.position.z += ((reaction ? 1.24 : 0) - robot.position.z) * ease;
    robot.position.y = 3.06 + Math.sin(t * 1.92) * 0.107;
    robot.rotation.y = 0.3 + Math.sin(t * 0.84) * 0.225;
    robot.rotation.z = 0.08 * Math.cos(t * 1.28);
    const target = reaction ? 1.08 + Math.sin(t * 4) * 0.098 : 0.74;
    robot.scale.setScalar(robot.scale.x + (target - robot.scale.x) * ease);
  });
  return (
    <group rotation-y={consoleDesk.rotationY}>
      <Workstation />
      <group ref={orb}>
        <Scenery build={companion} />
        {reaction && <Reaction command={reaction.command} />}
      </group>
    </group>
  );
}

export default defineInteractable({
  slug: "devin-console",
  roomSlug: "basement",
  title: "Devin Command Console",
  promptLabel: "Run command",
  position: [consoleDesk.x, 0, consoleDesk.z],
  interactionRadius: 2.65,
  cue: { anchor: [0, 2.5, 0.25], radii: [1.44, 0.84] },
  Component: Console,
  Overlay: Terminal,
});
