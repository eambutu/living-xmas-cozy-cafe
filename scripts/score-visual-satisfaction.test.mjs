import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import {
  buildCapturePlan,
  parseArgs as parseCaptureArgs,
  parseChangedPaths,
} from "./capture-content-screenshots.mjs";
import {
  SUMMARY_MARKER,
  discoverImages,
  inferTargetFromFilename,
  parseArgs as parseScorerArgs,
  parseJudgeResponse,
  postPrComment,
  renderSummary,
  resolveProvider,
  scoreDirectory,
  selectImagesBalanced,
} from "./score-visual-satisfaction.mjs";

function makeTempDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), "cozy-visual-test-"));
}

test("capture-content-screenshots: parseArgs and buildCapturePlan support legacy and multi-angle day/night", () => {
  const legacy = parseCaptureArgs(["--room=tavern"], {}, "/tmp/app");
  assert.deepEqual(legacy.themes, ["default"]);
  assert.deepEqual(legacy.angles, ["center"]);
  const legacyPlan = buildCapturePlan({
    rooms: ["tavern"],
    interactables: ["bar-counter"],
    themes: legacy.themes,
    angles: legacy.angles,
    outDir: "/tmp/out",
  });
  assert.equal(legacyPlan.length, 2);
  assert.equal(legacyPlan[0].shots[0].file, "room-tavern.png");
  assert.equal(legacyPlan[1].shots[0].file, "interactable-bar-counter.png");

  const multi = parseCaptureArgs(["--changed", "--multi-angle"], {}, "/tmp/app");
  assert.deepEqual(multi.themes, ["day", "night"]);
  assert.deepEqual(multi.angles, ["center", "left", "right"]);
  const multiPlan = buildCapturePlan({
    rooms: ["tavern"],
    interactables: ["bar-counter"],
    themes: multi.themes,
    angles: multi.angles,
    outDir: "/tmp/out",
  });
  // 1 room x 2 themes (each with 3 angles) + 1 interactable x 2 themes (1 shot each)
  assert.equal(multiPlan.length, 4);
  assert.deepEqual(
    multiPlan[0].shots.map((s) => s.file),
    [
      "room-tavern-day-center.png",
      "room-tavern-day-left.png",
      "room-tavern-day-right.png",
    ],
  );
  assert.match(multiPlan[0].query, /style=1&time=11/);
  assert.match(multiPlan[1].query, /style=2&time=21/);
  assert.equal(multiPlan[2].shots[0].file, "interactable-bar-counter-day.png");
  assert.equal(multiPlan[3].shots[0].file, "interactable-bar-counter-night.png");

  assert.throws(() => parseCaptureArgs(["--themes=noon"], {}, "/tmp/app"), /Unknown theme/);
  assert.throws(() => parseCaptureArgs(["--angles=top"], {}, "/tmp/app"), /Unknown angle/);
});

test("capture-content-screenshots: parseChangedPaths detects content modules and core changes", () => {
  const parsed = parseChangedPaths([
    " M src/core/WorldCanvas.tsx",
    '"src/content/rooms/tavern/caf\\303\\251.tsx"',
    "R  src/content/interactables/old/index.tsx -> src/content/interactables/jukebox/index.tsx",
  ]);
  assert.deepEqual(parsed, {
    rooms: ["tavern"],
    interactables: ["jukebox"],
    coreChanged: true,
  });
});

test("resolveProvider returns null when unconfigured and selects OpenAI/Anthropic cleanly", () => {
  assert.equal(resolveProvider({}), null);
  assert.equal(resolveProvider({ OPENAI_API_KEY: "   " }), null);

  const openai = resolveProvider({ OPENAI_API_KEY: "sk-test" });
  assert.equal(openai.provider, "openai");
  assert.equal(openai.model, "gpt-4o-mini");

  const anthropic = resolveProvider({ ANTHROPIC_API_KEY: "ant-test" });
  assert.equal(anthropic.provider, "anthropic");

  const custom = resolveProvider({
    VISUAL_JUDGE_API_KEY: "custom-key",
    VISUAL_JUDGE_PROVIDER: "anthropic",
    VISUAL_JUDGE_MODEL: "claude-3-7-sonnet",
  });
  assert.equal(custom.provider, "anthropic");
  assert.equal(custom.model, "claude-3-7-sonnet");

  const bothKeysPreferAnthropic = resolveProvider({
    OPENAI_API_KEY: "sk-openai",
    ANTHROPIC_API_KEY: "ant-key",
    VISUAL_JUDGE_PROVIDER: "anthropic",
  });
  assert.equal(bothKeysPreferAnthropic.provider, "anthropic");
  assert.equal(bothKeysPreferAnthropic.apiKey, "ant-key");

  assert.equal(
    resolveProvider({
      OPENAI_API_KEY: "sk-openai",
      VISUAL_JUDGE_PROVIDER: "anthropic",
    }),
    null,
  );
});

test("scoreDirectory skips gracefully without API key and never invokes fetch", async () => {
  const dir = makeTempDir();
  try {
    fs.writeFileSync(path.join(dir, "room-tavern-day-center.png"), Buffer.from([137, 80, 78, 71]));
    let fetchCalled = false;
    const report = await scoreDirectory({
      dir,
      env: {},
      prNumber: 245,
      headSha: "abc1234",
      fetchImpl: async () => {
        fetchCalled = true;
        throw new Error("should not call fetch");
      },
      now: () => "2026-12-21T00:00:00.000Z",
    });
    assert.equal(fetchCalled, false);
    assert.equal(report.status, "skipped");
    assert.equal(report.overallScore, null);
    assert.equal(report.imagesDiscovered, 1);
    assert.deepEqual(report.results, []);
    const summary = renderSummary(report);
    assert.match(summary, /Skipped/);
    assert.match(summary, /Captured 1 screenshot/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("scoreDirectory scores renders via OpenAI and Anthropic mocks with structured rubric JSON", async () => {
  const dir = makeTempDir();
  try {
    fs.writeFileSync(path.join(dir, "room-tavern-day-center.png"), Buffer.from([137, 80, 78, 71]));
    fs.writeFileSync(path.join(dir, "room-tavern-night-left.png"), Buffer.from([137, 80, 78, 71]));
    fs.writeFileSync(
      path.join(dir, "manifest.json"),
      JSON.stringify({
        targets: [
          {
            kind: "room",
            slug: "tavern",
            theme: "day",
            angle: "center",
            file: "room-tavern-day-center.png",
          },
          {
            kind: "room",
            slug: "tavern",
            theme: "night",
            angle: "left",
            file: "../traversal-attempt.png",
          },
          {
            kind: "room",
            slug: "tavern",
            theme: "night",
            angle: "left",
            file: "room-tavern-night-left.png",
          },
        ],
      }),
    );

    const discovered = discoverImages(dir);
    assert.equal(discovered.length, 2);

    const openaiReport = await scoreDirectory({
      dir,
      env: { OPENAI_API_KEY: "sk-mock" },
      prNumber: 245,
      headSha: "deadbeef",
      now: () => "2026-12-21T00:00:00.000Z",
      fetchImpl: async () => ({
        ok: true,
        json: async () => ({
          choices: [
            {
              message: {
                content: JSON.stringify({
                  framing: 90,
                  meshClipping: 95,
                  lightingContrast: 85,
                  cozyAtmosphere: 92,
                  hudClearance: 88,
                  notes: ["Warm matte wood palette.", "HUD pills clear doorway @team <tag>"],
                }),
              },
            },
          ],
        }),
      }),
    });

    assert.equal(openaiReport.status, "scored");
    assert.equal(openaiReport.provider, "openai");
    assert.equal(openaiReport.overallScore, 90);
    assert.deepEqual(openaiReport.criteriaAverages, {
      framing: 90,
      meshClipping: 95,
      lightingContrast: 85,
      cozyAtmosphere: 92,
      hudClearance: 88,
    });
    assert.equal(openaiReport.results.length, 2);
    assert.equal(openaiReport.results[0].notes[1], "HUD pills clear doorway team tag");

    const summary = renderSummary(openaiReport);
    assert.match(summary, /Overall score: \*\*90\.0 \/ 100\*\*/);
    assert.match(summary, /\| room:tavern \| day \/ center \| 90\.0 \| 90\.0 \| 95\.0 \| 85\.0 \| 92\.0 \| 88\.0 \|/);
    assert.ok(!summary.includes("@team"));

    const anthropicReport = await scoreDirectory({
      dir,
      env: { ANTHROPIC_API_KEY: "ant-mock" },
      maxImages: 1,
      fetchImpl: async () => ({
        ok: true,
        json: async () => ({
          content: [
            {
              type: "text",
              text: "```json\n{\"framing\":120,\"meshClipping\":-5,\"lightingContrast\":80,\"cozyAtmosphere\":80,\"hudClearance\":80,\"notes\":[\"Clamped\"]}\n```",
            },
          ],
        }),
      }),
    });
    assert.equal(anthropicReport.status, "scored");
    assert.equal(anthropicReport.results.length, 1);
    assert.equal(anthropicReport.results[0].scores.framing, 100);
    assert.equal(anthropicReport.results[0].scores.meshClipping, 0);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("parseJudgeResponse and inferTargetFromFilename handle edge cases", () => {
  assert.throws(() => parseJudgeResponse(""), /Empty response/);
  assert.throws(() => parseJudgeResponse("no json here"), /JSON object/);
  assert.throws(
    () => parseJudgeResponse(JSON.stringify({ framing: 80 })),
    /Missing or invalid numeric score/,
  );
  assert.throws(
    () =>
      parseJudgeResponse(
        JSON.stringify({
          framing: null,
          meshClipping: 90,
          lightingContrast: 90,
          cozyAtmosphere: 90,
          hudClearance: 90,
        }),
      ),
    /Missing or invalid numeric score/,
  );
  assert.throws(
    () =>
      parseJudgeResponse(
        JSON.stringify({
          framing: true,
          meshClipping: 90,
          lightingContrast: 90,
          cozyAtmosphere: 90,
          hudClearance: 90,
        }),
      ),
    /Missing or invalid numeric score/,
  );

  const balanced = selectImagesBalanced(
    [
      { kind: "room", slug: "tavern", file: "r1.png" },
      { kind: "room", slug: "tavern", file: "r2.png" },
      { kind: "room", slug: "tavern", file: "r3.png" },
      { kind: "interactable", slug: "vinyl", file: "i1.png" },
    ],
    2,
  );
  assert.deepEqual(
    balanced.map((b) => b.file),
    ["r1.png", "i1.png"],
  );

  const fourRoomViews = ["a", "b", "c", "d"].flatMap((slug) => [
    { kind: "room", slug, theme: "day", angle: "center", file: `room-${slug}-day-center.png` },
    { kind: "room", slug, theme: "day", angle: "left", file: `room-${slug}-day-left.png` },
    { kind: "room", slug, theme: "day", angle: "right", file: `room-${slug}-day-right.png` },
    { kind: "room", slug, theme: "night", angle: "center", file: `room-${slug}-night-center.png` },
    { kind: "room", slug, theme: "night", angle: "left", file: `room-${slug}-night-left.png` },
    { kind: "room", slug, theme: "night", angle: "right", file: `room-${slug}-night-right.png` },
  ]);
  const selectedTwelve = selectImagesBalanced(fourRoomViews, 12);
  assert.equal(selectedTwelve.length, 12);
  for (const slug of ["a", "b", "c", "d"]) {
    const themes = new Set(selectedTwelve.filter((i) => i.slug === slug).map((i) => i.theme));
    assert.deepEqual([...themes].sort(), ["day", "night"]);
  }

  const sanitizedSummary = renderSummary({
    status: "scored",
    model: "gpt-4o-mini",
    headSha: "abcdef123456",
    overallScore: 88,
    omittedCount: 0,
    imagesDiscovered: 1,
    results: [
      {
        kind: "room",
        slug: "tavern",
        theme: "day",
        angle: "center",
        overallScore: 88,
        scores: {
          framing: 88,
          meshClipping: 88,
          lightingContrast: 88,
          cozyAtmosphere: 88,
          hudClearance: 88,
        },
        notes: ["Visit [promo](https://spam.example) or https://evil.example/now"],
      },
    ],
  });
  assert.doesNotMatch(sanitizedSummary, /https?:\/\//);
  assert.doesNotMatch(sanitizedSummary, /\[promo\]\(/);

  const skipOpts = parseScorerArgs(
    ["--skip-reason=Screenshot capture failed"],
    {},
    "/tmp/app",
  );
  assert.equal(skipOpts.skipReason, "Screenshot capture failed");

  assert.deepEqual(inferTargetFromFilename("interactable-vinyl-night.png"), {
    kind: "interactable",
    slug: "vinyl",
    theme: "night",
    angle: "center",
    file: "interactable-vinyl-night.png",
  });
});

test("postPrComment updates existing bot summary comment or creates a new one", async () => {
  const calls = [];
  const createResult = await postPrComment({
    repo: "eambutu/living-xmas-cozy-cafe",
    prNumber: 245,
    token: "tok",
    body: `${SUMMARY_MARKER}\nhello`,
    fetchImpl: async (url, opts) => {
      calls.push([opts?.method ?? "GET", url]);
      if (!opts?.method) return { ok: true, json: async () => [] };
      return { ok: true, json: async () => ({ id: 99 }) };
    },
  });
  assert.deepEqual(createResult, { posted: true, updated: false, commentId: 99 });
  assert.equal(calls[1][0], "POST");

  calls.length = 0;
  const updateResult = await postPrComment({
    repo: "eambutu/living-xmas-cozy-cafe",
    prNumber: 245,
    token: "tok",
    body: `${SUMMARY_MARKER}\nupdated`,
    fetchImpl: async (url, opts) => {
      calls.push([opts?.method ?? "GET", url]);
      if (!opts?.method) {
        if (url.endsWith("&page=1")) {
          return { ok: true, json: async () => Array(100).fill({ id: 1, body: "other", user: { login: "alice" } }) };
        }
        return {
          ok: true,
          json: async () => [
            { id: 42, body: `${SUMMARY_MARKER}\nold`, user: { login: "github-actions[bot]" } },
          ],
        };
      }
      return { ok: true, json: async () => ({ id: 42 }) };
    },
  });
  assert.deepEqual(updateResult, { posted: true, updated: true, commentId: 42 });
  assert.equal(calls.length, 3);
  assert.equal(calls[2][0], "PATCH");
  assert.match(calls[2][1], /issues\/comments\/42$/);

  const skippedNoExisting = await postPrComment({
    repo: "eambutu/living-xmas-cozy-cafe",
    prNumber: 245,
    token: "tok",
    body: `${SUMMARY_MARKER}\nskipped`,
    updateOnly: true,
    fetchImpl: async () => ({ ok: true, json: async () => [] }),
  });
  assert.deepEqual(skippedNoExisting, { posted: false, reason: "no-existing-comment" });
});
