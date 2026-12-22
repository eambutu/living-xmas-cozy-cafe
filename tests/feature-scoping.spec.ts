import fs from "node:fs";
import path from "node:path";
import * as THREE from "three";
import { expect, test } from "@playwright/test";
import { readWalkDirection, DIRECTION_KEYS } from "../src/core/features/movement/useKeyboardWalk";
import { collectOccupiedSeats, collectOtherPlayerPositions } from "../src/core/features/follow/useFollowStep";
import { isSolidHit } from "../src/core/features/movement/useTapToWalk";
import type { PlayerState } from "../party/protocol";
import type { Vec3 } from "../src/sdk/types";

const ROOT = process.cwd();
const read = (relPath: string) => fs.readFileSync(path.join(ROOT, relPath), "utf8");

function makePlayer(id: string, position: Vec3, seatId?: string): PlayerState {
  return {
    id,
    name: id,
    avatar: "bear",
    color: "#ffffff",
    position,
    rotationY: 0,
    seatId,
    gait: "walk",
  };
}

test("readWalkDirection composes WASD, arrow keys, and stick input into a reused scratch object", () => {
  expect(DIRECTION_KEYS.has("w")).toBe(true);
  expect(DIRECTION_KEYS.has("arrowright")).toBe(true);

  const keys = new Map<string, number>([
    ["w", 100],
    ["d", 200],
  ]);
  const out = { x: 0, z: 0 };

  // Full input includes both held keys
  const full = readWalkDirection(keys, { x: 0, z: 0 }, out);
  expect(full).toBe(out);
  expect(full).toEqual({ x: 1, z: -1 });

  // Before timestamp filters out keys pressed at or after `before`
  const beforeSecondKey = readWalkDirection(keys, { x: 0.25, z: 0 }, out, 150);
  expect(beforeSecondKey).toBe(out);
  expect(beforeSecondKey).toEqual({ x: 0.25, z: -1 });

  // Opposing keys cancel cleanly
  keys.set("arrowdown", 50);
  readWalkDirection(keys, { x: 0, z: 0 }, out);
  expect(out).toEqual({ x: 1, z: 0 });
});

test("collectOtherPlayerPositions and collectOccupiedSeats reuse scratch buffers without reallocating", () => {
  const players: Record<string, PlayerState> = {
    self: makePlayer("self", [0, 0, 0], "seat-a"),
    alice: makePlayer("alice", [2, 0, -1], "seat-b"),
    bob: makePlayer("bob", [-3, 0, 4]),
  };

  const positions: Vec3[] = [[99, 99, 99]];
  const returnedPositions = collectOtherPlayerPositions(players, "self", positions);
  expect(returnedPositions).toBe(positions);
  expect(positions).toEqual([[2, 0, -1], [-3, 0, 4]]);

  const occupied = new Set<string>(["stale-seat"]);
  const returnedSeats = collectOccupiedSeats(players, occupied);
  expect(returnedSeats).toBe(occupied);
  expect([...occupied].sort()).toEqual(["seat-a", "seat-b"]);
});

test("isSolidHit accepts visible opaque meshes and rejects hidden ancestors or nearly transparent meshes", () => {
  const solidMesh = new THREE.Mesh(
    new THREE.BoxGeometry(1, 1, 1),
    new THREE.MeshBasicMaterial({ opacity: 1, transparent: false }),
  );
  expect(isSolidHit(solidMesh)).toBe(true);

  const hiddenParent = new THREE.Group();
  hiddenParent.visible = false;
  hiddenParent.add(solidMesh);
  expect(isSolidHit(solidMesh)).toBe(false);

  const ghostMesh = new THREE.Mesh(
    new THREE.BoxGeometry(1, 1, 1),
    new THREE.MeshBasicMaterial({ opacity: 0.1, transparent: true }),
  );
  expect(isSolidHit(ghostMesh)).toBe(false);

  expect(isSolidHit(new THREE.Group())).toBe(false);
});

test("LocalPlayerController delegates movement, tap-to-walk, destination marker, and follow stepping", () => {
  const source = read("src/core/LocalPlayerController.tsx");
  expect(source).toContain('from "./features/movement/WalkDestinationMarker"');
  expect(source).toContain('from "./features/movement/useTapToWalk"');
  expect(source).toContain('from "./features/movement/useKeyboardWalk"');
  expect(source).toContain('from "./features/follow/useFollowStep"');
  expect(source).toContain('from "./features/presence/useLookAround"');
  expect(source).not.toContain("paintDestinationMarker");
  expect(source).not.toContain("window.addEventListener");
});

test("PlayerAvatar delegates held items, activity poses, and court poses to dedicated modules", () => {
  const source = read("src/core/PlayerAvatar.tsx");
  expect(source).toContain('from "./avatars/useHeldItems"');
  expect(source).toContain('from "./avatars/useAvatarActivityPose"');
  expect(source).toContain('from "./avatars/useAvatarCourtPose"');
  expect(source).not.toContain("new ActivityPose");
  expect(source).not.toContain("new CourtPose");
  expect(source).not.toContain("PlainCup");
});

test("tests/spec-map.json provides valid 1:1 coverage for all core feature folders and party handlers/protocols", () => {
  const specMap = JSON.parse(read("tests/spec-map.json")) as {
    always: string[];
    fallback: string[];
    features: Record<string, { paths: string[]; specs: string[] }>;
  };

  // Every referenced spec file exists in tests/
  const allSpecs = new Set([
    ...specMap.always,
    ...Object.values(specMap.features).flatMap((entry) => entry.specs),
  ]);
  for (const spec of allSpecs) {
    expect(fs.existsSync(path.join(ROOT, "tests", spec)), `Missing spec: tests/${spec}`).toBe(true);
  }

  // Every feature path pattern matches an existing file or directory on disk
  for (const [feature, entry] of Object.entries(specMap.features)) {
    for (const pattern of entry.paths) {
      const target = pattern.endsWith("/**") ? pattern.slice(0, -3) : pattern;
      if (target.includes("*")) continue;
      expect(
        fs.existsSync(path.join(ROOT, target)),
        `Feature "${feature}" maps missing path: ${pattern}`,
      ).toBe(true);
    }
  }

  // Every non-glob fallback path exists on disk
  for (const pattern of specMap.fallback) {
    if (pattern.includes("*")) continue;
    expect(fs.existsSync(path.join(ROOT, pattern)), `Missing fallback path: ${pattern}`).toBe(true);
  }

  const allMappedPaths = new Set([
    ...specMap.fallback,
    ...Object.values(specMap.features).flatMap((entry) => entry.paths),
  ]);

  // Every src/core/features/<feature>/ directory has a 1:1 mapping
  const featureDirs = fs
    .readdirSync(path.join(ROOT, "src/core/features"), { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .sort();
  for (const feature of featureDirs) {
    expect(
      allMappedPaths.has(`src/core/features/${feature}/**`),
      `src/core/features/${feature}/** must be mapped in tests/spec-map.json`,
    ).toBe(true);
  }

  // Every party/handlers/*.ts, party/handlers/world/*.ts, and party/protocol/*.ts file is mapped
  const walkTs = (relDir: string): string[] => {
    const out: string[] = [];
    for (const entry of fs.readdirSync(path.join(ROOT, relDir), { withFileTypes: true })) {
      const rel = path.posix.join(relDir, entry.name);
      if (entry.isDirectory()) out.push(...walkTs(rel));
      else if (entry.isFile() && entry.name.endsWith(".ts")) out.push(rel);
    }
    return out;
  };

  for (const file of [...walkTs("party/handlers"), ...walkTs("party/protocol")]) {
    expect(
      allMappedPaths.has(file),
      `${file} must be mapped in tests/spec-map.json (feature or fallback)`,
    ).toBe(true);
  }
});
