"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useFrame } from "@react-three/fiber";
import type { Group } from "three";
import {
  defineInteractable, MenuAction, MenuRule, MenuSheet, useEmitRoomEvent, useRoomEvent, useCozySfx,
  repoUrl, useWorldFeed, isConsoleCommand, type ConsoleCommand, type InteractableOverlayProps,
} from "@sdk";
import { Workstation, desks } from "../../rooms/basement/Pods";
import { paint, Scenery, usePainting, type Model } from "../../rooms/tavern/model";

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

function Terminal({ onClose }: InteractableOverlayProps) {
  const { playConsoleClick } = useCozySfx();
  const feed = useWorldFeed();
  const emit = useEmitRoomEvent("devin-console");
  const [input, setInput] = useState("");
  const [reply, setReply] = useState("Devin online. Pick a command or type one below.");
  function run(text: string) {
    const command = text.trim().toLowerCase();
    setInput("");
    playConsoleClick();
    if (!isConsoleCommand(command)) {
      setReply("Command unknown. Try coffee for a hint.");
      return;
    }
    emit("celebrate", command);
    const pulls = feed.pulls.length + (feed.samplePulls ? " archived PRs" : " recent PRs");
    const issues = feed.issues.length + (feed.sampleIssues ? " sample roadmap items" : " roadmap items");
    const extra = command === "status" ? " " + pulls + " · " + issues + "." : "";
    setReply(commands[command][1] + extra);
  }
  return (
    <MenuSheet title="Devin Command Console" eyebrow="Cloud agents · B1" onClose={onClose}>
      <div className="rounded bg-[#102438] p-4 font-mono text-sm text-[#aaffea] shadow-inner">
        <div className="mb-2 text-xs text-[#ffc477]">devin@hearth-and-mug ~ $</div>
        <p role="status">{reply}</p>
      </div>
      <MenuRule>Quick commands</MenuRule>
      <div className="grid grid-cols-3 gap-2">
        {["status", "agents", "ship", "coffee", "cozy", "credits"].map(command => (
          <button className="menu-key font-mono" key={command} onClick={() => run(command)}>{command}</button>
        ))}
      </div>
      <form className="menu-bar mt-4" onSubmit={e => { e.preventDefault(); run(input); }}>
        <input aria-label="Devin command" placeholder="Enter command" value={input} maxLength={40}
          autoComplete="off" spellCheck={false} onChange={e => setInput(e.target.value)} />
        <MenuAction type="submit">Run</MenuAction>
      </form>
      <a className="menu-row mt-2 font-bold text-[#1b483b] hover:underline"
        href={repoUrl} target="_blank" rel="noopener noreferrer">Point your agent at the repo →</a>
      <p className="menu-note">Pick up a starter prompt at the left workstation.</p>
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
    robot.position.x += ((reaction ? -1.96 : 0) - robot.position.x) * ease;
    robot.position.z += ((reaction ? 1.24 : 0) - robot.position.z) * ease;
    robot.position.y = 3.06 + Math.sin(t * 1.92) * 0.107;
    robot.rotation.y = 0.3 + Math.sin(t * 0.84) * 0.225;
    robot.rotation.z = 0.08 * Math.cos(t * 1.28);
    const target = reaction ? 1.08 + Math.sin(t * 4) * 0.098 : 0.74;
    robot.scale.setScalar(robot.scale.x + (target - robot.scale.x) * ease);
  });
  return (
    <group rotation-y={desks[1].rotationY}>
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
  position: [4.43, 0, -0.66],
  interactionRadius: 2.65,
  cue: { anchor: [0, 2.5, 0.25], radii: [1.44, 0.84] },
  Component: Console,
  Overlay: Terminal,
});
