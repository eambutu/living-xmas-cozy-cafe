import { expect, test } from "@playwright/test";
import type { InstancedMesh, Mesh, MeshBasicMaterial } from "three";
import { visit } from "./basement-helpers";

test("the disco pop expands in two waves, respects reduced motion and clears before the badge", async ({ page }) => {
  const poppedAt = Date.now();
  await page.clock.setFixedTime(poppedAt + 200);
  await page.routeWebSocket("**/parties/cozy-room-server/**", socket => {
    socket.send(JSON.stringify({
      type: "welcome", selfId: "me", players: {}, recentChat: [],
      roomState: { basement: { discoBall: { clicks: 0, clickedAt: poppedAt, poppedAt } } },
    }));
  });
  await visit(page);
  await page.waitForFunction(() => window.cafeScene.getObjectByName("disco-wave")?.visible);

  const frame = () => page.evaluate(() => {
    const wave = window.cafeScene.getObjectByName("disco-wave") as Mesh;
    const burst = window.cafeScene.getObjectByName("disco-sparkles") as InstancedMesh;
    const matrix = burst.matrix.clone();
    let sparks = 0;
    for (let i = 0; i < burst.count; i++) {
      burst.getMatrixAt(i, matrix);
      if (matrix.getMaxScaleOnAxis() > 0) sparks++;
    }
    return {
      sparks: burst.visible ? sparks : 0, wave: wave.visible, radius: wave.scale.x,
      opacity: (wave.material as MeshBasicMaterial).opacity,
      badge: window.cafeScene.getObjectByName("disco-growth")?.visible,
    };
  });
  const first = await frame();
  expect(first.sparks).toBeGreaterThan(0);
  await page.clock.setFixedTime(poppedAt + 1200);
  await expect.poll(async () => (await frame()).sparks).toBeGreaterThan(first.sparks);
  const late = await frame();
  expect(late.wave).toBe(true);
  expect(late.radius).toBeGreaterThan(first.radius);
  expect(late.opacity).toBeLessThan(first.opacity);

  const quiet = { sparks: 0, wave: false, badge: true };
  await page.emulateMedia({ reducedMotion: "reduce" });
  await expect.poll(frame).toMatchObject(quiet);
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await expect.poll(frame).toMatchObject(late);
  await page.clock.setFixedTime(poppedAt + 1800);
  await expect.poll(frame).toMatchObject(quiet);
});
