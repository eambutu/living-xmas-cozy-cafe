import { expect, test } from "@playwright/test";
import { ALL_INTERACTABLES, ALL_ROOMS } from "../src/generated-content";
import { observeWorld } from "./world";

// Full shards exercise all modules. The content job selects only changed folders.
const targets = process.env.CONTENT_TARGETS?.split(",").filter(Boolean) ?? [
  ...ALL_ROOMS.map(room => "rooms/" + room.slug),
  ...ALL_INTERACTABLES.map(item => "interactables/" + item.slug),
];

for (const target of targets) {
  if (!/^(rooms|interactables)\/[a-z0-9-]{2,48}$/.test(target)) throw new Error("Invalid target " + target);
  const [kind, slug] = target.split("/");
  test("deep link renders " + target, async ({ page }) => {
    const item = kind === "interactables" ? ALL_INTERACTABLES.find(item => item.slug === slug) : undefined;
    if (kind === "interactables") expect(item).toBeDefined();
    const room = item?.roomSlug ?? slug;
    const errors: string[] = [];
    page.on("pageerror", error => errors.push(error.message));
    page.on("console", msg => {
      if (msg.type() === "error") errors.push(msg.text());
    });
    // Standalone Next.js has no room server. Intercept only the local Party sockets.
    await page.routeWebSocket("**:1999/parties/**", () => {});
    await observeWorld(page);
    await page.goto(item ? "/?open=" + slug : "/?room=" + slug);
    const canvas = page.getByTestId("world-canvas").locator("canvas");
    await expect(canvas).toBeVisible();
    const names = ["room:" + room];
    if (item?.stations?.length) {
      for (const station of item.stations) names.push("station:" + slug + "." + station.id);
    } else if (item) {
      names.push("interactable:" + slug);
    }
    await page.waitForFunction(expected => expected.every(name => {
      const model = window.cafeScene?.getObjectByName(name);
      return model && model.children.length > 0;
    }), names, { timeout: 20_000 });
    if (item?.Overlay) {
      await expect(page.locator(`[data-overlay="${slug}"] > :visible`).first()).toBeVisible();
    }
    const healthy = await canvas.evaluate(async (element: HTMLCanvasElement) => {
      await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      const gl = element.getContext("webgl2");
      return gl && gl.drawingBufferWidth > 0 && gl.drawingBufferHeight > 0 && !gl.isContextLost()
        && !window.cafeScene.getObjectByName("content-fallback");
    });
    expect(healthy).toBe(true);
    await expect(page.locator("[data-content-fallback]")).toHaveCount(0);
    expect(errors).toEqual([]);
  });
}
