import { expect, test } from "@playwright/test";
import type { Mesh, Scene } from "three";
import type { ClientMessage } from "../party/protocol";
import { sanitizeOutfit, type Outfit } from "../src/core/avatars/outfits";

test.use({ viewport: { width: 768, height: 432 } });

test("outfit patches accept only known slot values and keep other selections", () => {
  expect(sanitizeOutfit(null)).toBeUndefined();
  expect(sanitizeOutfit({ hat: "constructor", top: [], accessory: 1 })).toBeUndefined();
  expect(sanitizeOutfit({ hat: "none", top: "invalid", extra: true }, {
    hat: "earmuffs", top: "capelet", accessory: "bowtie",
  })).toEqual({ hat: "none", top: "capelet", accessory: "bowtie" });
});

test("changing each outfit slot dresses the model live and rejoins in the saved outfit", async ({ page }) => {
  test.setTimeout(90_000);
  const joins: (Outfit | undefined)[] = [];
  const updates: Outfit[] = [];
  await page.route("**/api/state/**", (route) => route.fulfill({ json: { value: null } }));
  await page.routeWebSocket("**/parties/cozy-room-server/**", (socket) => {
    socket.send(JSON.stringify({ type: "welcome", selfId: "me", players: {}, recentChat: [], roomState: {} }));
    socket.onMessage((raw) => {
      const message = JSON.parse(String(raw)) as ClientMessage;
      if (message.type === "join") joins.push(message.outfit);
      if (message.type === "update_profile" && message.outfit) updates.push(message.outfit);
    });
  });

  // Inspect the actual batched meshes in the room, independent of the controls.
  await page.addInitScript(() => {
    localStorage.setItem("cozy-cafe:avatar", "holly-reindeer");
    const observer = new EventTarget();
    Object.assign(window, { __THREE_DEVTOOLS__: observer });
    observer.addEventListener("observe", (event) => {
      const scene = (event as CustomEvent<Scene>).detail;
      if (!scene.isScene) return;
      scene.onAfterRender = () => {
        const torso = scene.getObjectByName("local-player")?.getObjectByName("torso");
        if (!torso) return;
        // Replacing geometry can reorder siblings. Identify each by its pivot.
        const counts: number[] = [];
        torso.traverse((part) => {
          const mesh = part as Mesh;
          if (mesh.morphTargetInfluences?.length) {
            counts[mesh.parent === torso ? 0 : 1] = mesh.geometry.attributes.position.count;
          }
        });
        Object.assign(window, { outfitVertices: counts });
      };
    });
  });
  const vertices = () => page.evaluate(() =>
    (window as Window & { outfitVertices?: number[] }).outfitVertices ?? []);
  const profile = page.getByRole("button", { name: /change character/ });
  const slot = (name: string) => page.getByRole("combobox", { name, exact: true });
  await page.goto("/", { waitUntil: "domcontentloaded" });
  await expect(page.locator('[data-avatar-id="holly-reindeer"]')).toBeVisible({ timeout: 20_000 });
  // Wait for the initial socket join so outfit patches are not sent before open.
  await expect.poll(() => joins.length, { timeout: 15_000 }).toBeGreaterThanOrEqual(1);
  // The HUD can mount before WebGL has finished drawing the local player.
  await expect.poll(vertices, { timeout: 20_000 }).toHaveLength(2);
  const [body, head] = await vertices();
  await profile.click();
  await slot("Hat").selectOption("santa");
  await expect.poll(async () => (await vertices())[1], { timeout: 15_000 }).toBeGreaterThan(head);
  const capped = await vertices();
  await slot("Top").selectOption("apron");
  await expect.poll(async () => (await vertices())[0], { timeout: 15_000 }).toBeGreaterThan(body);
  await slot("Accessory").selectOption("glasses");
  await expect.poll(async () => (await vertices())[1], { timeout: 15_000 }).toBeGreaterThan(capped[1]);
  const dressed = await vertices();
  const outfit = { hat: "santa", top: "apron", accessory: "glasses" };
  await expect.poll(() => updates, { timeout: 15_000 }).toEqual([
    { hat: "santa", top: "sweater", accessory: "scarf" },
    { ...outfit, accessory: "scarf" },
    outfit,
  ]);
  await expect.poll(() => page.evaluate(() =>
    JSON.parse(localStorage.getItem("cozy-cafe:guest-profile:v1")!).outfit), { timeout: 15_000 }).toEqual(outfit);
  await page.reload({ waitUntil: "domcontentloaded" });
  await expect.poll(() => joins[1], { timeout: 15_000 }).toEqual(outfit);
  await expect.poll(vertices, { timeout: 20_000 }).toEqual(dressed);
  await profile.click();
  await page.getByRole("button", { name: "Mochi Bunny" }).click();
  await expect(slot("Hat")).toHaveValue("santa");
  await expect(slot("Top")).toHaveValue("apron");
  await expect(slot("Accessory")).toHaveValue("glasses");

  // Simulate another tab saving a hat while this picker still shows Santa.
  await page.evaluate(() => {
    const key = "cozy-cafe:guest-profile:v1";
    const saved = JSON.parse(localStorage.getItem(key)!);
    saved.outfit.hat = "beret";
    localStorage.setItem(key, JSON.stringify(saved));
  });
  await slot("Top").selectOption("cardigan");
  const combined = { hat: "beret", top: "cardigan", accessory: "glasses" };
  await expect(slot("Hat")).toHaveValue("beret");
  await expect.poll(() => updates.at(-1), { timeout: 15_000 }).toEqual(combined);
  await expect.poll(() => page.evaluate(() =>
    JSON.parse(localStorage.getItem("cozy-cafe:guest-profile:v1")!).outfit), { timeout: 15_000 }).toEqual(combined);
});
