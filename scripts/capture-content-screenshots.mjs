#!/usr/bin/env node
import { execFileSync, execSync, spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { chromium } from "@playwright/test";

const ROOT = process.cwd();
const CONTENT_DIR = path.join(ROOT, "src", "content");
const SHA_RE = /^[0-9a-f]{7,40}$/i;

export const LIGHTING_PRESETS = {
  default: { id: "default", label: "Default", query: "" },
  day: { id: "day", label: "Day", query: "style=1&time=11" },
  night: { id: "night", label: "Night", query: "style=2&time=21" },
};

export const CAMERA_ANGLES = {
  center: { id: "center", label: "Center", dragX: 0, dragY: 0 },
  left: { id: "left", label: "Left", dragX: 260, dragY: 0 },
  right: { id: "right", label: "Right", dragX: -260, dragY: 0 },
};

export function parseArgs(argv, env = process.env, root = ROOT) {
  const opts = {
    rooms: [],
    interactables: [],
    all: false,
    changed: false,
    dev: false,
    multiAngle: false,
    themes: null,
    angles: null,
    baseSha: env.BASE_SHA ?? null,
    headSha: env.HEAD_SHA ?? null,
    outDir: path.join(root, "smoke-screenshots"),
    baseUrl: env.SMOKE_BASE_URL ?? env.BASE_URL ?? null,
    port: Number(env.SMOKE_PORT ?? 3000),
  };

  for (const arg of argv) {
    if (arg === "--all") opts.all = true;
    else if (arg === "--changed") opts.changed = true;
    else if (arg === "--dev") opts.dev = true;
    else if (arg === "--multi-angle") opts.multiAngle = true;
    else if (arg.startsWith("--room=")) opts.rooms.push(arg.slice(7));
    else if (arg.startsWith("--interactable="))
      opts.interactables.push(arg.slice(15));
    else if (arg.startsWith("--themes=")) {
      opts.themes = arg
        .slice(9)
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean);
    } else if (arg.startsWith("--angles=")) {
      opts.angles = arg
        .slice(9)
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean);
    } else if (arg.startsWith("--base-sha=")) opts.baseSha = arg.slice(11);
    else if (arg.startsWith("--head-sha=")) opts.headSha = arg.slice(11);
    else if (arg.startsWith("--out="))
      opts.outDir = path.resolve(root, arg.slice(6));
    else if (arg.startsWith("--url=")) opts.baseUrl = arg.slice(6);
  }

  const themes = opts.themes ?? (opts.multiAngle ? ["day", "night"] : ["default"]);
  const angles =
    opts.angles ?? (opts.multiAngle ? ["center", "left", "right"] : ["center"]);

  for (const theme of themes) {
    if (!LIGHTING_PRESETS[theme]) {
      throw new Error(
        `Unknown theme "${theme}". Expected one of: ${Object.keys(LIGHTING_PRESETS).join(", ")}.`,
      );
    }
  }
  for (const angle of angles) {
    if (!CAMERA_ANGLES[angle]) {
      throw new Error(
        `Unknown angle "${angle}". Expected one of: ${Object.keys(CAMERA_ANGLES).join(", ")}.`,
      );
    }
  }

  opts.themes = themes;
  opts.angles = angles;
  return opts;
}

export function listSlugs(kind, contentDir = CONTENT_DIR) {
  const dir = path.join(contentDir, kind);
  if (!fs.existsSync(dir)) return [];
  return fs
    .readdirSync(dir, { withFileTypes: true })
    .filter((d) => d.isDirectory() && !d.name.startsWith("."))
    .map((d) => d.name)
    .sort();
}

export function parseChangedPaths(lines) {
  const rooms = new Set();
  const interactables = new Set();
  let coreChanged = false;

  for (const rawLine of lines) {
    let line =
      rawLine
        .trim()
        .replace(/^[A-Z?]{1,2}\s+/, "")
        .split(" -> ")
        .pop() ?? "";
    if (line.startsWith('"') && line.endsWith('"') && line.length >= 2) {
      line = line.slice(1, -1);
    }
    if (!line) continue;
    if (line.startsWith("src/core/")) coreChanged = true;
    const mRoom = line.match(/^src\/content\/rooms\/([^/]+)\//);
    if (mRoom) rooms.add(mRoom[1]);
    const mInt = line.match(/^src\/content\/interactables\/([^/]+)\//);
    if (mInt) interactables.add(mInt[1]);
  }
  return {
    rooms: [...rooms].sort(),
    interactables: [...interactables].sort(),
    coreChanged,
  };
}

function detectChangedContent({ root = ROOT, baseSha = null, headSha = null } = {}) {
  const lines = [];
  try {
    if (baseSha && headSha && SHA_RE.test(baseSha) && SHA_RE.test(headSha)) {
      const diffOut = execFileSync(
        "git",
        ["-c", "core.quotepath=false", "diff", "--no-renames", "--name-only", `${baseSha}...${headSha}`],
        { cwd: root, encoding: "utf8" },
      );
      lines.push(...diffOut.split("\n"));
    } else {
      const statusOut = execFileSync("git", ["-c", "core.quotepath=false", "status", "--porcelain"], {
        cwd: root,
        encoding: "utf8",
      });
      lines.push(...statusOut.split("\n"));
      try {
        const diffOut = execFileSync(
          "git",
          ["-c", "core.quotepath=false", "diff", "--name-only", "origin/main...HEAD"],
          { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] },
        );
        lines.push(...diffOut.split("\n"));
      } catch {
        // Ignore if origin/main is unavailable
      }
    }
  } catch {
    // Fallback to empty if git isn't available
  }
  return parseChangedPaths(lines);
}

export function buildCapturePlan({ rooms, interactables, themes, angles, outDir }) {
  const legacySingle =
    themes.length === 1 &&
    themes[0] === "default" &&
    angles.length === 1 &&
    angles[0] === "center";

  const sessions = [];

  for (const slug of rooms) {
    for (const themeId of themes) {
      const preset = LIGHTING_PRESETS[themeId];
      const queryParts = [`room=${encodeURIComponent(slug)}`];
      if (preset.query) queryParts.push(preset.query);
      queryParts.push("name=Maple");

      const shots = angles.map((angleId) => {
        const file = legacySingle
          ? `room-${slug}.png`
          : `room-${slug}-${themeId}-${angleId}.png`;
        return {
          kind: "room",
          slug,
          theme: themeId,
          angle: angleId,
          file,
          outPath: path.join(outDir, file),
          label: legacySingle
            ? `room:${slug}`
            : `room:${slug} (${themeId}, ${angleId})`,
        };
      });

      sessions.push({
        kind: "room",
        slug,
        theme: themeId,
        query: `?${queryParts.join("&")}`,
        shots,
      });
    }
  }

  for (const slug of interactables) {
    for (const themeId of themes) {
      const preset = LIGHTING_PRESETS[themeId];
      const queryParts = [`interactable=${encodeURIComponent(slug)}`];
      if (preset.query) queryParts.push(preset.query);
      queryParts.push("name=Maple");

      const file = legacySingle
        ? `interactable-${slug}.png`
        : `interactable-${slug}-${themeId}.png`;

      sessions.push({
        kind: "interactable",
        slug,
        theme: themeId,
        query: `?${queryParts.join("&")}`,
        shots: [
          {
            kind: "interactable",
            slug,
            theme: themeId,
            angle: "center",
            file,
            outPath: path.join(outDir, file),
            label: legacySingle
              ? `interactable:${slug}`
              : `interactable:${slug} (${themeId})`,
          },
        ],
      });
    }
  }

  return sessions;
}

async function isReachable(url) {
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(1500) });
    return res.ok;
  } catch {
    return false;
  }
}

async function waitForServer(url, timeoutMs) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await isReachable(url)) return;
    await new Promise((r) => setTimeout(r, 300));
  }
  throw new Error(`Timed out waiting for server at ${url}`);
}

function startLocalServer(port, forceDev) {
  const hasProdBuild = fs.existsSync(path.join(ROOT, ".next", "BUILD_ID"));
  const useDev = forceDev || !hasProdBuild;
  if (useDev) {
    const gen = spawnSync(
      process.execPath,
      ["scripts/generate-content-registry.mjs"],
      { cwd: ROOT, stdio: "inherit" },
    );
    if (gen.status !== 0) {
      throw new Error("Failed to generate content registry before next dev.");
    }
  }
  const pnpmBin = process.platform === "win32" ? "pnpm.cmd" : "pnpm";
  const args = useDev
    ? ["exec", "next", "dev", "-p", String(port), "-H", "127.0.0.1"]
    : ["exec", "next", "start", "-p", String(port), "-H", "127.0.0.1"];

  console.log(
    `[screenshot:content] Starting ${useDev ? "next dev" : "next start"} on 127.0.0.1:${port}...`,
  );
  const child = spawn(pnpmBin, args, {
    cwd: ROOT,
    stdio: ["ignore", "pipe", "pipe"],
    shell: process.platform === "win32",
    env: process.env,
  });
  return { child, useDev };
}

async function waitForFrames(page, settleMs = 500) {
  await page.waitForTimeout(settleMs);
  await page.evaluate(
    () =>
      new Promise((resolve) =>
        requestAnimationFrame(() =>
          requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
        ),
      ),
  );
}

async function dragCamera(page, deltaX, deltaY) {
  if (deltaX === 0 && deltaY === 0) return;
  const canvas = page.locator('[data-testid="world-canvas"] canvas');
  const box = await canvas.boundingBox();
  if (!box) return;
  // Start in the upper-center clear band so drags always hit the canvas rather than HUD pills.
  const startX = box.x + box.width * 0.5;
  const startY = box.y + box.height * 0.22;
  const endX = Math.max(box.x + 24, Math.min(box.x + box.width - 24, startX + deltaX));
  const endY = Math.max(box.y + 24, Math.min(box.y + box.height - 24, startY + deltaY));
  await page.mouse.move(startX, startY);
  await page.mouse.down({ button: "left" });
  await page.mouse.move(endX, endY, { steps: 10 });
  await page.mouse.up({ button: "left" });
  await waitForFrames(page, 450);
}

async function captureSession(page, baseUrl, session) {
  const pageErrors = [];
  const onPageError = (err) => pageErrors.push(err.message);
  const onConsole = (msg) => {
    if (msg.type() === "error" && /^\[content:[^\]]+\] crashed:/.test(msg.text())) {
      pageErrors.push(msg.text());
    }
  };
  page.on("pageerror", onPageError);
  page.on("console", onConsole);

  try {
    await page.goto(`${baseUrl}/${session.query}`, {
      waitUntil: "domcontentloaded",
    });
    await page
      .locator('[data-testid="world-canvas"] canvas')
      .waitFor({ state: "visible", timeout: 15_000 });

    await waitForFrames(page, 550);

    let currentDragX = 0;
    let currentDragY = 0;

    for (const shot of session.shots) {
      const angle = CAMERA_ANGLES[shot.angle] ?? CAMERA_ANGLES.center;
      const stepX = angle.dragX - currentDragX;
      const stepY = angle.dragY - currentDragY;
      if (stepX !== 0 || stepY !== 0) {
        await dragCamera(page, stepX, stepY);
        currentDragX = angle.dragX;
        currentDragY = angle.dragY;
      }

      const fallbackCount = await page.locator("[data-content-fallback]").count();
      if (fallbackCount > 0) {
        pageErrors.push("ModuleErrorBoundary fallback rendered");
      }
      if (pageErrors.length > 0) {
        throw new Error(
          `Uncaught page error(s) while capturing ${shot.label}: ${pageErrors.join("; ")}`,
        );
      }
      await page.screenshot({ path: shot.outPath });
      if (pageErrors.length > 0) {
        fs.rmSync(shot.outPath, { force: true });
        throw new Error(
          `Uncaught page error(s) while capturing ${shot.label}: ${pageErrors.join("; ")}`,
        );
      }
      console.log(
        `[screenshot:content] Saved ${path.relative(ROOT, shot.outPath)} (${shot.label})`,
      );
    }
  } finally {
    page.off("pageerror", onPageError);
    page.off("console", onConsole);
  }
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  const allRooms = listSlugs("rooms");
  const allInteractables = listSlugs("interactables");

  let rooms = opts.rooms;
  let interactables = opts.interactables;

  if (opts.changed) {
    const changed = detectChangedContent({
      root: ROOT,
      baseSha: opts.baseSha,
      headSha: opts.headSha,
    });
    rooms = [
      ...new Set([
        ...rooms,
        ...changed.rooms.filter((slug) => allRooms.includes(slug)),
      ]),
    ];
    interactables = [
      ...new Set([
        ...interactables,
        ...changed.interactables.filter((slug) =>
          allInteractables.includes(slug),
        ),
      ]),
    ];
    if (rooms.length === 0 && interactables.length === 0) {
      const reason = changed.coreChanged
        ? "Core changes detected with no content module changes; capturing default tavern room."
        : "No changed content modules detected; capturing default tavern room.";
      console.log(`[screenshot:content] ${reason}`);
      rooms = allRooms.includes("tavern") ? ["tavern"] : allRooms.slice(0, 1);
    }
  } else if (opts.all || (rooms.length === 0 && interactables.length === 0)) {
    rooms = allRooms;
    interactables = allInteractables;
  }

  if (!opts.baseUrl) {
    const missingRooms = rooms.filter((slug) => !allRooms.includes(slug));
    if (missingRooms.length > 0) {
      throw new Error(
        `Unknown room slug(s): ${missingRooms.join(", ")}. Available rooms: ${allRooms.join(", ") || "(none)"}.`,
      );
    }
    const missingInteractables = interactables.filter(
      (slug) => !allInteractables.includes(slug),
    );
    if (missingInteractables.length > 0) {
      throw new Error(
        `Unknown interactable slug(s): ${missingInteractables.join(", ")}. Available interactables: ${allInteractables.join(", ") || "(none)"}.`,
      );
    }
  }

  const sessions = buildCapturePlan({
    rooms,
    interactables,
    themes: opts.themes,
    angles: opts.angles,
    outDir: opts.outDir,
  });

  const baseUrl = opts.baseUrl ?? `http://127.0.0.1:${opts.port}`;
  let serverChild = null;

  try {
    if (!(await isReachable(baseUrl))) {
      if (opts.baseUrl) {
        throw new Error(`Server at ${baseUrl} is not reachable.`);
      }
      const started = startLocalServer(opts.port, opts.dev);
      serverChild = started.child;
      await waitForServer(baseUrl, started.useDev ? 90_000 : 30_000);
    } else {
      console.log(`[screenshot:content] Reusing running server at ${baseUrl}`);
    }

    fs.mkdirSync(opts.outDir, { recursive: true });

    const browser = await chromium.launch({
      headless: true,
      args: [
        "--use-gl=angle",
        "--use-angle=swiftshader",
        "--enable-unsafe-swiftshader",
        "--enable-webgl",
        "--ignore-gpu-blocklist",
      ],
    });

    const manifestTargets = [];
    try {
      const page = await browser.newPage({
        viewport: { width: 1280, height: 720 },
      });

      for (const session of sessions) {
        await captureSession(page, baseUrl, session);
        for (const shot of session.shots) {
          manifestTargets.push({
            kind: shot.kind,
            slug: shot.slug,
            theme: shot.theme,
            angle: shot.angle,
            file: shot.file,
            label: shot.label,
          });
        }
      }
    } finally {
      await browser.close();
    }

    const manifest = {
      capturedAt: new Date().toISOString(),
      targets: manifestTargets,
    };
    fs.writeFileSync(
      path.join(opts.outDir, "manifest.json"),
      `${JSON.stringify(manifest, null, 2)}\n`,
    );
  } finally {
    if (serverChild) {
      if (process.platform === "win32" && serverChild.pid) {
        try {
          execSync(`taskkill /pid ${serverChild.pid} /T /F`, {
            stdio: "ignore",
          });
        } catch {
          // Process already exited
        }
      } else {
        serverChild.kill("SIGTERM");
      }
    }
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((err) => {
    console.error(`[screenshot:content] ERROR: ${err.message}`);
    process.exit(1);
  });
}
