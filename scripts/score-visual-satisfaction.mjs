#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";

export const RUBRIC_CRITERIA = [
  "framing",
  "meshClipping",
  "lightingContrast",
  "cozyAtmosphere",
  "hudClearance",
];

export const SUMMARY_MARKER = "<!-- visual-satisfaction:summary -->";

const DEFAULT_OPENAI_URL = "https://api.openai.com/v1/chat/completions";
const DEFAULT_OPENAI_MODEL = "gpt-4o-mini";
const DEFAULT_ANTHROPIC_URL = "https://api.anthropic.com/v1/messages";
const DEFAULT_ANTHROPIC_MODEL = "claude-3-5-sonnet-latest";

export function parseArgs(argv, env = process.env, root = process.cwd()) {
  const opts = {
    dir: path.resolve(root, "smoke-screenshots"),
    out: path.resolve(root, "visual-satisfaction.json"),
    summaryOut: null,
    prNumber: env.PR_NUMBER ? Number(env.PR_NUMBER) : null,
    headSha: env.HEAD_SHA ?? env.GITHUB_SHA ?? null,
    ref: env.GITHUB_REF_NAME ?? null,
    maxImages: 12,
    softFail: false,
    postPrComment: false,
    skipReason: null,
  };

  for (const arg of argv) {
    if (arg === "--soft-fail") opts.softFail = true;
    else if (arg === "--post-pr-comment") opts.postPrComment = true;
    else if (arg.startsWith("--skip-reason="))
      opts.skipReason = arg.slice(14).trim() || null;
    else if (arg.startsWith("--dir=")) opts.dir = path.resolve(root, arg.slice(6));
    else if (arg.startsWith("--out=")) opts.out = path.resolve(root, arg.slice(6));
    else if (arg.startsWith("--summary-out="))
      opts.summaryOut = path.resolve(root, arg.slice(14));
    else if (arg.startsWith("--pr=")) {
      const n = Number(arg.slice(5));
      opts.prNumber = Number.isInteger(n) && n > 0 ? n : null;
    } else if (arg.startsWith("--sha=")) opts.headSha = arg.slice(6) || null;
    else if (arg.startsWith("--ref=")) opts.ref = arg.slice(6) || null;
    else if (arg.startsWith("--max-images=")) {
      const n = Number(arg.slice(13));
      if (Number.isInteger(n) && n > 0) opts.maxImages = n;
    }
  }
  return opts;
}

export function resolveProvider(env = process.env) {
  const customKey = env.VISUAL_JUDGE_API_KEY?.trim();
  const openaiKey = env.OPENAI_API_KEY?.trim();
  const anthropicKey = env.ANTHROPIC_API_KEY?.trim();
  const rawPreferred = env.VISUAL_JUDGE_PROVIDER?.trim().toLowerCase() || null;
  const preferred =
    rawPreferred === "openai" || rawPreferred === "anthropic" ? rawPreferred : null;

  if (customKey) {
    const provider = preferred ?? "openai";
    return {
      provider,
      apiKey: customKey,
      apiUrl:
        env.VISUAL_JUDGE_API_URL?.trim() ||
        (provider === "anthropic" ? DEFAULT_ANTHROPIC_URL : DEFAULT_OPENAI_URL),
      model:
        env.VISUAL_JUDGE_MODEL?.trim() ||
        (provider === "anthropic"
          ? DEFAULT_ANTHROPIC_MODEL
          : DEFAULT_OPENAI_MODEL),
    };
  }

  if (preferred === "anthropic") {
    if (!anthropicKey) return null;
    return {
      provider: "anthropic",
      apiKey: anthropicKey,
      apiUrl: env.VISUAL_JUDGE_API_URL?.trim() || DEFAULT_ANTHROPIC_URL,
      model: env.VISUAL_JUDGE_MODEL?.trim() || DEFAULT_ANTHROPIC_MODEL,
    };
  }

  if (preferred === "openai") {
    if (!openaiKey) return null;
    return {
      provider: "openai",
      apiKey: openaiKey,
      apiUrl: env.VISUAL_JUDGE_API_URL?.trim() || DEFAULT_OPENAI_URL,
      model: env.VISUAL_JUDGE_MODEL?.trim() || DEFAULT_OPENAI_MODEL,
    };
  }

  if (openaiKey) {
    return {
      provider: "openai",
      apiKey: openaiKey,
      apiUrl: env.VISUAL_JUDGE_API_URL?.trim() || DEFAULT_OPENAI_URL,
      model: env.VISUAL_JUDGE_MODEL?.trim() || DEFAULT_OPENAI_MODEL,
    };
  }

  if (anthropicKey) {
    return {
      provider: "anthropic",
      apiKey: anthropicKey,
      apiUrl: env.VISUAL_JUDGE_API_URL?.trim() || DEFAULT_ANTHROPIC_URL,
      model: env.VISUAL_JUDGE_MODEL?.trim() || DEFAULT_ANTHROPIC_MODEL,
    };
  }

  return null;
}

export function inferTargetFromFilename(file) {
  const base = path.basename(file, ".png");
  const roomMulti = base.match(/^room-([a-z0-9-]+)-(day|night|default)-(center|left|right)$/);
  if (roomMulti) {
    return {
      kind: "room",
      slug: roomMulti[1],
      theme: roomMulti[2],
      angle: roomMulti[3],
      file: path.basename(file),
    };
  }
  const roomSingle = base.match(/^room-([a-z0-9-]+)$/);
  if (roomSingle) {
    return {
      kind: "room",
      slug: roomSingle[1],
      theme: "default",
      angle: "center",
      file: path.basename(file),
    };
  }
  const intTheme = base.match(/^interactable-([a-z0-9-]+)-(day|night|default)$/);
  if (intTheme) {
    return {
      kind: "interactable",
      slug: intTheme[1],
      theme: intTheme[2],
      angle: "center",
      file: path.basename(file),
    };
  }
  const intSingle = base.match(/^interactable-([a-z0-9-]+)$/);
  if (intSingle) {
    return {
      kind: "interactable",
      slug: intSingle[1],
      theme: "default",
      angle: "center",
      file: path.basename(file),
    };
  }
  return {
    kind: "screenshot",
    slug: base,
    theme: "default",
    angle: "center",
    file: path.basename(file),
  };
}

export function discoverImages(dir) {
  if (!dir || !fs.existsSync(dir)) return [];
  const manifestPath = path.join(dir, "manifest.json");
  if (fs.existsSync(manifestPath)) {
    try {
      const parsed = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
      if (Array.isArray(parsed?.targets)) {
        const results = [];
        for (const entry of parsed.targets) {
          if (typeof entry?.file !== "string") continue;
          const safeFile = path.basename(entry.file);
          if (!safeFile.endsWith(".png")) continue;
          const fullPath = path.join(dir, safeFile);
          if (!fs.existsSync(fullPath)) continue;
          results.push({
            kind: typeof entry.kind === "string" ? entry.kind : "screenshot",
            slug: typeof entry.slug === "string" ? entry.slug : path.basename(safeFile, ".png"),
            theme: typeof entry.theme === "string" ? entry.theme : "default",
            angle: typeof entry.angle === "string" ? entry.angle : "center",
            file: safeFile,
            fullPath,
          });
        }
        return results;
      }
    } catch {
      // Fall through to directory scan if manifest is malformed
    }
  }

  return fs
    .readdirSync(dir, { withFileTypes: true })
    .filter((d) => d.isFile() && d.name.endsWith(".png"))
    .map((d) => d.name)
    .sort()
    .map((file) => ({
      ...inferTargetFromFilename(file),
      fullPath: path.join(dir, file),
    }));
}

function clampScore(value) {
  if (typeof value !== "number" && (typeof value !== "string" || !value.trim())) {
    return null;
  }
  const num = Number(value);
  if (!Number.isFinite(num)) return null;
  return Math.round(Math.max(0, Math.min(100, num)) * 10) / 10;
}

function sanitizeNote(note) {
  return String(note ?? "")
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/https?:\/\/\S+/gi, "[link removed]")
    .replace(/\s+/g, " ")
    .replace(/[[\]<>`]/g, "")
    .replace(/@/g, "")
    .trim()
    .slice(0, 160);
}

export function parseJudgeResponse(rawText) {
  if (typeof rawText !== "string" || !rawText.trim()) {
    throw new Error("Empty response from Vision-LLM judge");
  }
  const trimmed = rawText.trim();
  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fenced ? fenced[1].trim() : trimmed;
  const start = candidate.indexOf("{");
  const end = candidate.lastIndexOf("}");
  if (start === -1 || end === -1 || end <= start) {
    throw new Error("Vision-LLM response did not contain a JSON object");
  }

  const parsed = JSON.parse(candidate.slice(start, end + 1));
  const scores = {};
  for (const key of RUBRIC_CRITERIA) {
    const val = clampScore(parsed[key]);
    if (val === null) {
      throw new Error(`Missing or invalid numeric score for "${key}"`);
    }
    scores[key] = val;
  }

  const overallScore =
    Math.round(
      (RUBRIC_CRITERIA.reduce((sum, key) => sum + scores[key], 0) /
        RUBRIC_CRITERIA.length) *
        10,
    ) / 10;

  const notes = Array.isArray(parsed.notes)
    ? parsed.notes.map(sanitizeNote).filter(Boolean).slice(0, 3)
    : [];

  return { overallScore, scores, notes };
}

export function buildJudgePrompt(target) {
  return [
    "You are evaluating a 3D screenshot from Living Xmas Cozy Cafe against DESIGN.md house style.",
    `Target: ${target.kind}:${target.slug} (theme: ${target.theme}, angle: ${target.angle}).`,
    "Score each criterion from 0 to 100 (higher is better) and give 1-3 concrete visual notes:",
    "- framing: elevated 3rd-person camera framing (fov 27), readable silhouettes, clear walkways and focal composition.",
    "- meshClipping: absence of z-fighting, overlapping/clipping geometry, or floating furniture/props.",
    "- lightingContrast: balanced warm matte surfaces, readable day/night lighting contrast without blown-out or pitch-black areas.",
    "- cozyAtmosphere: warm woods, cream/terracotta plaster, botanical greens, inviting winter kissaten charm.",
    "- hudClearance: calm canvas-first HUD pills/overlays that do not obstruct focal 3D props or collide with controls.",
    'Return ONLY a JSON object: {"framing":number,"meshClipping":number,"lightingContrast":number,"cozyAtmosphere":number,"hudClearance":number,"notes":[string]}',
  ].join("\n");
}

async function callVisionJudge({ providerConfig, target, pngBase64, fetchImpl = fetch }) {
  const prompt = buildJudgePrompt(target);

  if (providerConfig.provider === "anthropic") {
    const res = await fetchImpl(providerConfig.apiUrl, {
      method: "POST",
      signal: AbortSignal.timeout(45_000),
      headers: {
        "Content-Type": "application/json",
        "x-api-key": providerConfig.apiKey,
        "anthropic-version": "2023-06-01",
      },
      body: JSON.stringify({
        model: providerConfig.model,
        max_tokens: 400,
        messages: [
          {
            role: "user",
            content: [
              {
                type: "image",
                source: {
                  type: "base64",
                  media_type: "image/png",
                  data: pngBase64,
                },
              },
              { type: "text", text: prompt },
            ],
          },
        ],
      }),
    });
    if (!res.ok) {
      throw new Error(`Anthropic API HTTP ${res.status}`);
    }
    const data = await res.json();
    const text = (data.content ?? [])
      .filter((block) => block?.type === "text")
      .map((block) => block.text)
      .join("\n");
    return parseJudgeResponse(text);
  }

  const res = await fetchImpl(providerConfig.apiUrl, {
    method: "POST",
    signal: AbortSignal.timeout(45_000),
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${providerConfig.apiKey}`,
    },
    body: JSON.stringify({
      model: providerConfig.model,
      temperature: 0.1,
      max_tokens: 400,
      response_format: { type: "json_object" },
      messages: [
        {
          role: "user",
          content: [
            { type: "text", text: prompt },
            {
              type: "image_url",
              image_url: {
                url: `data:image/png;base64,${pngBase64}`,
                detail: "low",
              },
            },
          ],
        },
      ],
    }),
  });
  if (!res.ok) {
    throw new Error(`OpenAI API HTTP ${res.status}`);
  }
  const data = await res.json();
  const text = data.choices?.[0]?.message?.content ?? "";
  return parseJudgeResponse(text);
}

export function summarizeScores(results) {
  if (!results.length) {
    return { overallScore: null, criteriaAverages: null };
  }
  const criteriaAverages = {};
  for (const key of RUBRIC_CRITERIA) {
    const avg =
      results.reduce((sum, r) => sum + r.scores[key], 0) / results.length;
    criteriaAverages[key] = Math.round(avg * 10) / 10;
  }
  const overallScore =
    Math.round(
      (results.reduce((sum, r) => sum + r.overallScore, 0) / results.length) *
        10,
    ) / 10;
  return { overallScore, criteriaAverages };
}

export function selectImagesBalanced(images, maxImages) {
  if (images.length <= maxImages) return images;
  const buckets = new Map();
  for (const img of images) {
    const key = `${img.kind}:${img.slug}`;
    if (!buckets.has(key)) buckets.set(key, new Map());
    const byTheme = buckets.get(key);
    const themeKey = img.theme ?? "default";
    if (!byTheme.has(themeKey)) byTheme.set(themeKey, []);
    byTheme.get(themeKey).push(img);
  }
  // Interleave themes within each module bucket so day and night views are both represented.
  const queues = [...buckets.values()].map((byTheme) => {
    const themeQueues = [...byTheme.values()];
    const interleaved = [];
    let progressed = true;
    while (progressed) {
      progressed = false;
      for (const tq of themeQueues) {
        if (tq.length > 0) {
          interleaved.push(tq.shift());
          progressed = true;
        }
      }
    }
    return interleaved;
  });
  const selected = [];
  while (selected.length < maxImages) {
    let progressed = false;
    for (const queue of queues) {
      if (selected.length >= maxImages) break;
      if (queue.length > 0) {
        selected.push(queue.shift());
        progressed = true;
      }
    }
    if (!progressed) break;
  }
  return selected;
}

export async function scoreDirectory({
  dir,
  env = process.env,
  fetchImpl = fetch,
  prNumber = null,
  headSha = null,
  ref = null,
  maxImages = 12,
  now = () => new Date().toISOString(),
}) {
  const images = discoverImages(dir);
  const providerConfig = resolveProvider(env);
  const base = {
    schemaVersion: 1,
    generatedAt: now(),
    prNumber,
    headSha,
    ref,
    imagesDiscovered: images.length,
  };

  if (!providerConfig) {
    return {
      ...base,
      status: "skipped",
      reason:
        "No Vision-LLM API key configured (set VISUAL_JUDGE_API_KEY, OPENAI_API_KEY, or ANTHROPIC_API_KEY).",
      provider: null,
      model: null,
      overallScore: null,
      criteriaAverages: null,
      results: [],
    };
  }

  if (images.length === 0) {
    return {
      ...base,
      status: "skipped",
      reason: `No PNG screenshots found in ${path.basename(dir) || dir}.`,
      provider: providerConfig.provider,
      model: providerConfig.model,
      overallScore: null,
      criteriaAverages: null,
      results: [],
    };
  }

  const selected = selectImagesBalanced(images, maxImages);
  const omittedCount = images.length - selected.length;
  const results = [];
  for (const image of selected) {
    const pngBase64 = fs.readFileSync(image.fullPath).toString("base64");
    const verdict = await callVisionJudge({
      providerConfig,
      target: image,
      pngBase64,
      fetchImpl,
    });
    results.push({
      file: image.file,
      kind: image.kind,
      slug: image.slug,
      theme: image.theme,
      angle: image.angle,
      overallScore: verdict.overallScore,
      scores: verdict.scores,
      notes: verdict.notes,
    });
  }

  const { overallScore, criteriaAverages } = summarizeScores(results);
  return {
    ...base,
    status: "scored",
    reason: null,
    provider: providerConfig.provider,
    model: providerConfig.model,
    omittedCount,
    overallScore,
    criteriaAverages,
    results,
  };
}

function escapeCell(value) {
  return String(value ?? "")
    .replace(/\\/g, "\\\\")
    .replace(/\|/g, "\\|")
    .replace(/\r?\n/g, " ")
    .replace(/[<>]/g, "")
    .replace(/@/g, "");
}

function formatScore(value) {
  return typeof value === "number" ? value.toFixed(1) : "—";
}

export function renderSummary(report) {
  const shortSha =
    typeof report.headSha === "string" && report.headSha.trim()
      ? ` (\`${escapeCell(report.headSha.trim().slice(0, 7))}\`)`
      : "";
  const lines = [SUMMARY_MARKER, `### Visual Satisfaction Check${shortSha}`];

  if (report.status === "skipped") {
    lines.push(
      `Skipped — ${escapeCell(report.reason || "No API key configured.")}`,
    );
    lines.push(
      `Captured ${report.imagesDiscovered ?? 0} screenshot(s) in the \`visual-screenshots\` workflow artifact.`,
    );
    return lines.join("\n");
  }

  if (report.status === "error") {
    lines.push(
      `Skipped due to judge error — ${escapeCell(report.reason || "Unknown error")}`,
    );
    lines.push(
      `Captured ${report.imagesDiscovered ?? 0} screenshot(s) in the \`visual-screenshots\` workflow artifact.`,
    );
    return lines.join("\n");
  }

  const omittedNote =
    report.omittedCount > 0
      ? ` of ${report.imagesDiscovered ?? report.results.length + report.omittedCount}; ${report.omittedCount} omitted`
      : "";

  lines.push(
    `Overall score: **${formatScore(report.overallScore)} / 100** (${report.results.length} render(s)${omittedNote} via \`${escapeCell(report.model)}\`)`,
    "",
    "| Target | View | Overall | Framing | Clipping | Lighting | Cozy | HUD | Notes |",
    "|---|---|---:|---:|---:|---:|---:|---:|---|",
  );

  for (const item of report.results) {
    const notes = item.notes?.length
      ? item.notes.map((n) => sanitizeNote(n)).join("; ")
      : "—";
    lines.push(
      `| ${escapeCell(`${item.kind}:${item.slug}`)} | ${escapeCell(`${item.theme} / ${item.angle}`)} | ${formatScore(item.overallScore)} | ${formatScore(item.scores.framing)} | ${formatScore(item.scores.meshClipping)} | ${formatScore(item.scores.lightingContrast)} | ${formatScore(item.scores.cozyAtmosphere)} | ${formatScore(item.scores.hudClearance)} | ${escapeCell(notes)} |`,
    );
  }

  return lines.join("\n");
}

export async function postPrComment({
  repo,
  prNumber,
  token,
  body,
  updateOnly = false,
  fetchImpl = fetch,
}) {
  if (!repo || !prNumber || !token) return { posted: false, reason: "missing-config" };
  const headers = {
    Accept: "application/vnd.github+json",
    "Content-Type": "application/json",
    Authorization: `Bearer ${token}`,
  };

  let existing = null;
  for (let page = 1; page <= 100; page++) {
    const listRes = await fetchImpl(
      `https://api.github.com/repos/${repo}/issues/${prNumber}/comments?per_page=100&page=${page}`,
      { headers, signal: AbortSignal.timeout(15_000) },
    );
    if (!listRes.ok) {
      throw new Error(`List PR comments failed: HTTP ${listRes.status}`);
    }
    const comments = await listRes.json();
    if (!Array.isArray(comments) || comments.length === 0) break;
    existing = comments.find(
      (c) =>
        typeof c?.body === "string" &&
        c.body.includes(SUMMARY_MARKER) &&
        c.user?.login === "github-actions[bot]",
    );
    if (existing || comments.length < 100) break;
  }

  if (existing) {
    const patchRes = await fetchImpl(
      `https://api.github.com/repos/${repo}/issues/comments/${existing.id}`,
      {
        method: "PATCH",
        headers,
        body: JSON.stringify({ body }),
        signal: AbortSignal.timeout(15_000),
      },
    );
    if (!patchRes.ok) {
      throw new Error(`Update PR comment failed: HTTP ${patchRes.status}`);
    }
    return { posted: true, updated: true, commentId: existing.id };
  }

  if (updateOnly) {
    return { posted: false, reason: "no-existing-comment" };
  }

  const createRes = await fetchImpl(
    `https://api.github.com/repos/${repo}/issues/${prNumber}/comments`,
    {
      method: "POST",
      headers,
      body: JSON.stringify({ body }),
      signal: AbortSignal.timeout(15_000),
    },
  );
  if (!createRes.ok) {
    throw new Error(`Create PR comment failed: HTTP ${createRes.status}`);
  }
  const created = await createRes.json();
  return { posted: true, updated: false, commentId: created.id };
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  let report;

  if (opts.skipReason) {
    const images = discoverImages(opts.dir);
    report = {
      schemaVersion: 1,
      generatedAt: new Date().toISOString(),
      status: "skipped",
      reason: opts.skipReason,
      provider: null,
      model: null,
      prNumber: opts.prNumber,
      headSha: opts.headSha,
      ref: opts.ref,
      imagesDiscovered: images.length,
      overallScore: null,
      criteriaAverages: null,
      results: [],
    };
  } else try {
    report = await scoreDirectory({
      dir: opts.dir,
      env: process.env,
      prNumber: opts.prNumber,
      headSha: opts.headSha,
      ref: opts.ref,
      maxImages: opts.maxImages,
    });
  } catch (err) {
    if (!opts.softFail) throw err;
    const images = discoverImages(opts.dir);
    report = {
      schemaVersion: 1,
      generatedAt: new Date().toISOString(),
      status: "error",
      reason: err instanceof Error ? err.message : String(err),
      provider: resolveProvider(process.env)?.provider ?? null,
      model: resolveProvider(process.env)?.model ?? null,
      prNumber: opts.prNumber,
      headSha: opts.headSha,
      ref: opts.ref,
      imagesDiscovered: images.length,
      overallScore: null,
      criteriaAverages: null,
      results: [],
    };
  }

  fs.mkdirSync(path.dirname(opts.out), { recursive: true });
  fs.writeFileSync(opts.out, `${JSON.stringify(report, null, 2)}\n`);

  const summary = renderSummary(report);
  console.log(summary);

  if (opts.summaryOut) {
    fs.mkdirSync(path.dirname(opts.summaryOut), { recursive: true });
    fs.writeFileSync(opts.summaryOut, `${summary}\n`);
  }
  if (process.env.GITHUB_STEP_SUMMARY) {
    fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, `\n${summary}\n`);
  }

  if (opts.postPrComment) {
    try {
      await postPrComment({
        repo: process.env.GITHUB_REPOSITORY,
        prNumber: opts.prNumber,
        token: process.env.GITHUB_TOKEN,
        body: summary,
        updateOnly: report.status !== "scored",
      });
    } catch (err) {
      if (!opts.softFail) throw err;
      console.warn(
        `[score:visual] Unable to post PR comment: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((err) => {
    console.error(`[score:visual] ERROR: ${err.message}`);
    process.exit(1);
  });
}
