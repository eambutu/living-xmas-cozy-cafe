import test from "node:test";
import assert from "node:assert/strict";
import { isNonRuntimeOnly, selectSmokeSpecs } from "./select-smoke-specs.mjs";

const AVAILABLE = [
  "basement.spec.ts",
  "beach-volleyball.spec.ts",
  "chat-reactions.spec.ts",
  "floor.spec.ts",
  "intake-api.spec.ts",
  "intake-commands.spec.ts",
  "intake-drop.spec.ts",
  "intake-factory.spec.ts",
  "mobile-controls.spec.ts",
  "notifications.spec.ts",
  "party-dispatch.spec.ts",
  "playwright-summary.spec.ts",
  "rate-limits.spec.ts",
  "room-state.spec.ts",
  "skating.spec.ts",
  "smoke.spec.ts",
  "voice.spec.ts",
  "volleyball.spec.ts",
  "weather.spec.ts",
];

test("isNonRuntimeOnly skips build/smoke for docs, workflows, and factory scripts", () => {
  assert.equal(isNonRuntimeOnly(["README.md", "docs/factory/holdout-scenarios.md"]), true);
  assert.equal(isNonRuntimeOnly([".github/workflows/release-train.yml", "scripts/factory-health.mjs"]), true);
  assert.equal(isNonRuntimeOnly([".agents/skills/factory-doctor/SKILL.md"]), true);
  assert.equal(isNonRuntimeOnly([]), false);
});

test("isNonRuntimeOnly keeps build/smoke for runtime-impacting scripts and ci-guardrails.yml", () => {
  assert.equal(isNonRuntimeOnly(["scripts/generate-content-registry.mjs"]), false);
  assert.equal(isNonRuntimeOnly(["scripts/validate-content.mjs"]), false);
  assert.equal(isNonRuntimeOnly(["scripts/summarize-playwright-results.mjs"]), false);
  assert.equal(isNonRuntimeOnly(["scripts/run-smoke-shard.mjs"]), false);
  assert.equal(isNonRuntimeOnly(["scripts/select-smoke-specs.mjs"]), false);
  assert.equal(isNonRuntimeOnly([".github/workflows/ci-guardrails.yml"]), false);
  assert.equal(isNonRuntimeOnly(["README.md", "src/core/VoiceControl.tsx"]), false);
});

test("selectSmokeSpecs runs only changed specs for focused test-only PRs", () => {
  const res = selectSmokeSpecs({
    changedFiles: ["tests/mobile-controls.spec.ts", "tests/notifications.spec.ts"],
    availableSpecs: AVAILABLE,
  });
  assert.equal(res.reason, "test-only");
  assert.deepEqual(res.specs, ["mobile-controls.spec.ts", "notifications.spec.ts"]);
});

test("selectSmokeSpecs maps party-only edits without requiring WebGL smoke.spec.ts", () => {
  const res = selectSmokeSpecs({
    changedFiles: ["party/volleyball.ts", "tests/volleyball.spec.ts"],
    availableSpecs: AVAILABLE,
  });
  assert.equal(res.reason, "selective");
  assert.deepEqual(res.specs, ["beach-volleyball.spec.ts", "floor.spec.ts", "volleyball.spec.ts"]);

  const weather = selectSmokeSpecs({
    changedFiles: ["party/weather.ts"],
    availableSpecs: AVAILABLE,
  });
  assert.equal(weather.reason, "selective");
  assert.deepEqual(weather.specs, ["room-state.spec.ts", "weather.spec.ts"]);

  const dispatch = selectSmokeSpecs({
    changedFiles: ["party/dispatch.ts"],
    availableSpecs: AVAILABLE,
  });
  assert.equal(dispatch.reason, "selective");
  assert.deepEqual(dispatch.specs, ["party-dispatch.spec.ts", "rate-limits.spec.ts", "room-state.spec.ts"]);
});

test("selectSmokeSpecs includes smoke.spec.ts for focused client edits", () => {
  const res = selectSmokeSpecs({
    changedFiles: ["src/app/api/github/intake/route.ts", "tests/intake-api.spec.ts"],
    availableSpecs: AVAILABLE,
  });
  assert.equal(res.reason, "selective");
  assert.deepEqual(res.specs, [
    "intake-api.spec.ts",
    "intake-commands.spec.ts",
    "intake-drop.spec.ts",
    "intake-factory.spec.ts",
    "smoke.spec.ts",
  ]);

  const combined = selectSmokeSpecs({
    changedFiles: ["src/app/api/github/intake/route.ts", "party/handlers/chat.ts"],
    availableSpecs: AVAILABLE,
  });
  assert.equal(combined.reason, "selective");
  assert.ok(combined.specs.includes("intake-api.spec.ts"));
  assert.ok(combined.specs.includes("chat-reactions.spec.ts"));
});

test("selectSmokeSpecs falls back to fast subset on unmapped or broad runtime files", () => {
  const broad = selectSmokeSpecs({
    changedFiles: ["src/core/WorldProvider.tsx", "tests/voice.spec.ts"],
    availableSpecs: AVAILABLE,
  });
  assert.equal(broad.reason, "fallback-broad-runtime");
  assert.deepEqual(broad.specs, []);

  const unmapped = selectSmokeSpecs({
    changedFiles: ["src/core/Avatar.tsx"],
    availableSpecs: AVAILABLE,
  });
  assert.equal(unmapped.reason, "fallback-unmapped-file");
  assert.deepEqual(unmapped.specs, []);
});
