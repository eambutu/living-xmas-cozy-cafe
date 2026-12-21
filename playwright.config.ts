import fs from "node:fs";
import path from "node:path";
import { defineConfig } from "@playwright/test";

const port = Number(process.env.SMOKE_PORT ?? 3000);
const externalBaseUrl = process.env.SMOKE_BASE_URL ?? process.env.BASE_URL;
const baseURL = externalBaseUrl ?? `http://127.0.0.1:${port}`;

const hasProdBuild = fs.existsSync(
  path.join(process.cwd(), ".next", "BUILD_ID"),
);
const requestedMode = (process.env.SMOKE_MODE ?? "auto").toLowerCase();
const useDevServer =
  requestedMode === "dev" ||
  (requestedMode === "auto" && !process.env.CI && !hasProdBuild);

const webServerCommand = useDevServer
  ? `pnpm run generate:content && pnpm exec next dev -p ${port} -H 127.0.0.1`
  : `pnpm exec next start -p ${port} -H 127.0.0.1`;

// SwiftShader software WebGL on 4-vCPU ubuntu-latest starves at workers >= 2;
// scale horizontally via CI shards instead, keeping an env override for experiments.
const ciWorkers = Number(process.env.CI_PLAYWRIGHT_WORKERS ?? 1);
const ciReportDir = process.env.PLAYWRIGHT_REPORT_DIR ?? "playwright-report";
export default defineConfig({
  testDir: "./tests",
  timeout: process.env.CI ? 60_000 : 45_000,
  workers: process.env.CI ? ciWorkers : undefined,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI
    ? [
        ["github"],
        ["list"],
        ["json", { outputFile: path.join(ciReportDir, "results.json") }],
        ["junit", { outputFile: path.join(ciReportDir, "junit.xml") }],
      ]
    : "list",
  use: {
    baseURL,
    // Most specs exercise guests already inside. Seed once per context so
    // renames and subsequent navigations use the real profile persistence.
    storageState: {
      cookies: [],
      origins: [{
        origin: new URL(baseURL).origin,
        localStorage: [{ name: "cozy-cafe:guest-profile:v1", value: JSON.stringify({ name: "Guest-123" }) }],
      }],
    },
    headless: true,
    viewport: { width: 1280, height: 720 },
    launchOptions: {
      args: [
        "--use-gl=angle",
        "--use-angle=swiftshader",
        "--enable-unsafe-swiftshader",
        "--enable-webgl",
        "--ignore-gpu-blocklist",
        "--disable-dev-shm-usage",
        "--mute-audio",
      ],
    },
  },
  webServer: externalBaseUrl
    ? undefined
    : {
        command: webServerCommand,
        url: baseURL,
        reuseExistingServer: !process.env.CI,
        timeout: useDevServer ? 90_000 : 60_000,
      },
});
