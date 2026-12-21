#!/usr/bin/env node
import { execSync, spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { chromium } from "@playwright/test";

const ROOT = process.cwd();
const CONTENT_DIR = path.join(ROOT, "src", "content");

function parseArgs(argv) {
  const opts = {
    rooms: [],
    interactables: [],
    all: false,
    changed: false,
    dev: false,
    outDir: path.join(ROOT, "smoke-screenshots"),
    baseUrl: process.env.SMOKE_BASE_URL ?? process.env.BASE_URL ?? null,
    port: Number(process.env.SMOKE_PORT ?? 3000),
  };

  for (const arg of argv) {
    if (arg === "--all") opts.all = true;
    else if (arg === "--changed") opts.changed = true;
    else if (arg === "--dev") opts.dev = true;
    else if (arg.startsWith("--room=")) opts.rooms.push(arg.slice(7));
    else if (arg.startsWith("--interactable="))
      opts.interactables.push(arg.slice(15));
    else if (arg.startsWith("--out="))
      opts.outDir = path.resolve(ROOT, arg.slice(6));
    else if (arg.startsWith("--url=")) opts.baseUrl = arg.slice(6);
  }
  return opts;
}

function listSlugs(kind) {
  const dir = path.join(CONTENT_DIR, kind);
  if (!fs.existsSync(dir)) return [];
  return fs
    .readdirSync(dir, { withFileTypes: true })
    .filter((d) => d.isDirectory() && !d.name.startsWith("."))
    .map((d) => d.name)
    .sort();
}

function detectChangedContent() {
  const rooms = new Set();
  const interactables = new Set();
  try {
    const out = execSync(
      "git status --porcelain; git diff --name-only origin/main...HEAD 2>/dev/null || true",
      { cwd: ROOT, encoding: "utf8" },
    );
    for (const rawLine of out.split("\n")) {
      const line =
        rawLine
          .trim()
          .replace(/^[A-Z?]{1,2}\s+/, "")
          .split(" -> ")
          .pop() ?? "";
      const mRoom = line.match(/^src\/content\/rooms\/([^/]+)\//);
      if (mRoom) rooms.add(mRoom[1]);
      const mInt = line.match(/^src\/content\/interactables\/([^/]+)\//);
      if (mInt) interactables.add(mInt[1]);
    }
  } catch {
    // Fallback to empty if git isn't available
  }
  return { rooms: [...rooms], interactables: [...interactables] };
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

async function captureTarget(page, baseUrl, query, outPath, label) {
  const pageErrors = [];
  const onPageError = (err) => pageErrors.push(err.message);
  page.on("pageerror", onPageError);

  try {
    await page.goto(`${baseUrl}/${query}&name=Maple`, { waitUntil: "domcontentloaded" });
    await page
      .locator('[data-testid="world-canvas"] canvas')
      .waitFor({ state: "visible", timeout: 15_000 });

    // Let R3F & Drei Html overlays settle and render several frames
    await page.waitForTimeout(500);
    await page.evaluate(
      () =>
        new Promise((resolve) =>
          requestAnimationFrame(() =>
            requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
          ),
        ),
    );

    await page.screenshot({ path: outPath });
    if (pageErrors.length > 0) {
      throw new Error(
        `Uncaught page error(s) while capturing ${label}: ${pageErrors.join("; ")}`,
      );
    }
    console.log(
      `[screenshot:content] Saved ${path.relative(ROOT, outPath)} (${label})`,
    );
  } finally {
    page.off("pageerror", onPageError);
  }
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  const allRooms = listSlugs("rooms");
  const allInteractables = listSlugs("interactables");

  let rooms = opts.rooms;
  let interactables = opts.interactables;

  if (opts.changed) {
    const changed = detectChangedContent();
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
      console.log(
        "[screenshot:content] No changed content modules detected; capturing default tavern room.",
      );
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

    try {
      const page = await browser.newPage({
        viewport: { width: 1280, height: 720 },
      });

      for (const slug of rooms) {
        await captureTarget(
          page,
          baseUrl,
          `?room=${encodeURIComponent(slug)}`,
          path.join(opts.outDir, `room-${slug}.png`),
          `room:${slug}`,
        );
      }

      for (const slug of interactables) {
        await captureTarget(
          page,
          baseUrl,
          `?interactable=${encodeURIComponent(slug)}`,
          path.join(opts.outDir, `interactable-${slug}.png`),
          `interactable:${slug}`,
        );
      }
    } finally {
      await browser.close();
    }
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

main().catch((err) => {
  console.error(`[screenshot:content] ERROR: ${err.message}`);
  process.exit(1);
});
