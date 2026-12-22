import type { Page } from "@playwright/test";
import { RELOAD_SNAPSHOT_KEY } from "../src/core/features/presence/reloadSnapshot";
import { observeWorld } from "./world";

export async function visit(page: Page, roomSlug = "basement", position?: number[]) {
  await observeWorld(page);
  if (position) {
    await page.addInitScript(({ key, roomSlug, position }) => {
      sessionStorage.setItem(key, JSON.stringify({
        roomSlug, position, rotationY: 0, name: "Maple", color: "#387779", hatColor: "#97435a",
        avatarId: "honey-bear", heldItem: null, savedAt: Date.now(),
      }));
    }, { key: RELOAD_SNAPSHOT_KEY, roomSlug, position });
  }
  await page.goto("/?room=" + roomSlug, { waitUntil: "domcontentloaded" });
  await page.waitForFunction(() => !!window.cafeCamera);
}
