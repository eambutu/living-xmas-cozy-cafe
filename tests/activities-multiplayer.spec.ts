import { expect, test, type Page } from "@playwright/test";
import { unstable_dev } from "wrangler";
import { sampleFeed } from "../src/sdk/worldFeed";
import { connectToParty } from "./world";
import { expectSeatedPose, expectSlide, visit, waitForProp, watchSlide } from "./activities-helpers";

test.describe("landscape chat with player actions", () => {
  test.use({ viewport: { width: 390, height: 320 }, hasTouch: true, isMobile: true });

  test("a single sip action leaves the history in view", async ({ page }) => {
    await page.setViewportSize({ width: 480, height: 220 });
    await page.routeWebSocket("**/parties/**", socket => socket.close());
    await visit(page, false, undefined, "Hot Cocoa");
    const chat = page.getByRole("textbox", { name: "Spatial chat" });
    await chat.fill("Cheers!");
    await chat.press("Enter");
    await chat.tap();
    await page.getByRole("button", { name: "Expand chat" }).tap();
    await expect(page.getByRole("log", { name: "Nearby spatial chat" })).toBeInViewport({ ratio: 1 });
    const sip = page.getByRole("button", { name: /Sip Hot Cocoa/ });
    await sip.click();
    await expect(sip).toHaveAccessibleName(/2 sips left/);
  });

  test("expanded history leaves both seated actions tappable", async ({ page }) => {
    await page.routeWebSocket("**/parties/**", socket => socket.close());
    await visit(page, true);
    await page.getByRole("textbox", { name: "Spatial chat" }).tap();
    await page.getByRole("button", { name: "Expand chat" }).tap();
    await page.getByRole("button", { name: "Stand up" }).tap({ trial: true });
    await page.getByRole("button", { name: "Choose seated activity" }).tap({ trial: true });
    await page.getByRole("button", { name: "Collapse chat" }).tap();
  });
});

for (const viewport of [{ width: 470, height: 270 }, { width: 390, height: 420 }, { width: 700, height: 361 }]) {
  test(`short phones keep recent chat above the open emote picker at ${viewport.width}×${viewport.height}`, async ({ page }) => {
    await page.setViewportSize(viewport);
    await page.routeWebSocket("**/parties/**", (socket) => socket.close());
    await visit(page, true);
    const chat = page.getByLabel("Spatial chat", { exact: true });
    if (viewport.height > 360) {
      await chat.fill("Hi!");
      await chat.press("Enter");
    }
    await chat.fill("Welcome!");
    await chat.press("Enter");
    await page.getByRole("button", { name: "Emotes" }).click();
    const picker = page.getByRole("group", { name: "Choose an emote" });
    const log = page.getByRole("log");
    if (viewport.height > 360) await expect(log.locator("[data-chat-kind]")).toHaveCount(2);
    await expect(log).toBeInViewport({ ratio: 1 });
    await expect(picker).toBeInViewport({ ratio: 1 });
    const messages = (await log.boundingBox())!;
    expect(messages.y + messages.height).toBeLessThan((await picker.boundingBox())!.y);
    await page.keyboard.press("Escape");
    await expect(page.getByRole("group", { name: "Seated activity" })).toBeVisible();
  });
}

async function checkHud(page: Page) {
  const switcher = page.getByRole("group", { name: "Seated activity" });
  await expect(switcher.getByRole("button")).toHaveCount(2);
  const controls = [
    ...await switcher.getByRole("button").all(),
    page.getByRole("button", { name: "Stand up" }),
    page.locator("form").filter({ has: page.getByLabel("Spatial chat") }),
    ...await page.getByRole("group", { name: "Drag to walk" }).all(),
    ...await page.getByRole("group", { name: "Choose an emote" }).all(),
    ...await page.getByRole("region", { name: "Your character" }).all(),
  ];
  const boxes = [];
  for (const control of controls) {
    await expect(control).toBeInViewport({ ratio: 1 });
    const box = (await control.boundingBox())!;
    expect(box.width).toBeGreaterThanOrEqual(44);
    expect(box.height).toBeGreaterThanOrEqual(44);
    for (const other of boxes) {
      expect(box.x >= other.x + other.width || other.x >= box.x + box.width ||
        box.y >= other.y + other.height || other.y >= box.y + box.height,
      `Overlapping controls ${JSON.stringify({ box, other })}`).toBe(true);
    }
    boxes.push(box);
  }
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBe(0);
}

for (const viewport of [{ width: 1280, height: 720 }, { width: 390, height: 844 }, { width: 320, height: 568 }]) {
  test.describe(`seated HUD at ${viewport.width}×${viewport.height}`, () => {
    const mobile = viewport.width < 640;
    test.use({ viewport, isMobile: mobile, hasTouch: mobile, deviceScaleFactor: mobile ? 2 : 1 });

    test("switch in place, clear the journal space and remember the choice", async ({ page }) => {
      test.setTimeout(120_000);
      await page.routeWebSocket("**/parties/**", (socket) => socket.close());
      await visit(page, true);
      const choices = page.getByRole("group", { name: "Seated activity" });
      await expect(choices).toBeVisible();
      const profile = page.getByRole("button", { name: /change character/ });
      for (const control of [profile, choices, page.getByRole("button", { name: "Stand up" })]) {
        await expect(control).toHaveCSS("background-image", /linear-gradient.*54, 98, 77.*25, 62, 52/);
        await expect(control).toHaveCSS("border-top-color", "rgb(229, 189, 121)");
      }
      await profile.click();
      const character = page.getByRole("region", { name: "Your character" });
      await expect(character).toBeVisible();
      await expect(character.getByRole("group", { name: "Seated activity" })).toHaveCount(0);
      await checkHud(page);
      await page.keyboard.press("Escape");

      const trigger = choices.getByRole("button", { name: "Choose seated activity" });
      const panel = choices.getByRole("region", { name: "Activity choices" });
      await trigger.click();
      await expect(panel).toBeInViewport({ ratio: 1 });
      await expect(panel).toHaveCSS("background-color", "rgb(255, 246, 228)");
      await expect(panel.getByRole("button")).toHaveCount(4);
      await expect(panel.getByRole("button", { name: "Laptop", pressed: true })).toBeFocused();
      const book = panel.getByRole("button", { name: "Book" });
      if (mobile) await book.tap();
      else {
        await page.keyboard.press("ArrowUp");
        await page.keyboard.press("ArrowUp");
        await expect(book).toBeFocused();
        await page.keyboard.press("Space");
      }
      await expect(panel).toBeHidden();
      await waitForProp(page, "book");
      const slide = await watchSlide(page, "journal");
      await trigger.click();
      await expect(book).toHaveAttribute("aria-pressed", "true");
      const journal = panel.getByRole("button", { name: "Journal" });
      if (mobile) await journal.tap();
      else await journal.click();
      await waitForProp(page, "journal");
      expectSlide(await slide.jsonValue());
      await expect(panel).toBeHidden();
      await trigger.click();
      await expect(journal).toBeInViewport({ ratio: 1 });
      await expect(journal).toHaveAttribute("aria-pressed", "true");
      await page.screenshot({ path: `smoke-screenshots/seated-${viewport.width}.png` });
      await page.getByRole("button", { name: "Emotes" }).click();
      await expect(panel).toBeHidden();
      await expect(page.getByRole("group", { name: "Choose an emote" })).toBeVisible();
      await checkHud(page);
      await page.keyboard.press("Escape");
      await page.getByRole("button", { name: "Put Away" }).click();
      await expect(page.getByRole("button", { name: "Write in Journal" })).toBeEnabled();
      if (!mobile) {
        await page.reload({ waitUntil: "domcontentloaded" });
        await expect(page.getByRole("button", { name: "Write in Journal" })).toBeEnabled();
        await page.keyboard.press("r");
        await waitForProp(page, "journal");
      }
    });
  });
}

test("Factory presence and chat share the guest's prop and nametag, not drafts", async ({ page, context }) => {
  test.setTimeout(120_000);
  const worker = await unstable_dev("party/room.ts", {
    port: 0, persist: false, logLevel: "error",
    experimental: { disableExperimentalWarning: true, disableDevRegistry: true },
  });
  try {
    const peer = await context.newPage();
    const frames: string[] = [];
    page.on("websocket", socket => {
      if (socket.url().includes("/parties/cozy-room-server/")) {
        socket.on("framesent", ({ payload }) => frames.push(String(payload)));
      }
    });
    await context.route("**/api/github/feed", route => route.fulfill({ json: sampleFeed }));
    await page.setViewportSize({ width: 800, height: 500 });
    await peer.setViewportSize({ width: 480, height: 270 });
    await connectToParty(page, worker.port);
    await connectToParty(peer, worker.port);
    await visit(peer, true);
    await visit(page, false);
    await expect(page.getByTestId("guest-count")).toHaveText("2 guests", { timeout: 30_000 });

    const selfTag = page.locator('[data-avatar-id="snow-fox"]');
    const peerTag = peer.locator("[data-guest-nametag]").filter({ hasText: "Jun" });
    const chat = page.getByRole("textbox", { name: "Spatial chat" });
    await chat.click();
    await expect(chat).toHaveValue("");
    await expect(selfTag).toContainText("Typing in chat…");
    await expect(peerTag).toContainText("Typing in chat…");
    await chat.fill("/change");
    await expect(selfTag).toContainText("Typing an idea");
    await expect(peerTag).toContainText("Typing an idea", { timeout: 15_000 });
    await chat.fill("/change paper cranes");
    await chat.fill("/change paper cranes by the window");
    await waitForProp(peer, "phone");
    await waitForProp(page, "phone");
    await page.screenshot({ path: "smoke-screenshots/typing-idea.png" });
    expect(frames.map(raw => JSON.parse(raw)).filter(msg => msg.type === "nametag_status"))
      .toEqual([
        { type: "nametag_status", status: "typing_chat" },
        { type: "nametag_status", status: "typing_idea" },
      ]);
    await chat.press("Enter");
    const idea = page.getByLabel("Your idea");
    await expect(idea).toBeFocused();
    await idea.clear();
    await expect(peerTag).not.toContainText("Typing an idea");
    await idea.blur();
    await idea.focus();
    await expect(idea).toHaveValue("");
    await expect(peerTag).toContainText("Typing an idea");
    await waitForProp(peer, "phone");
    await idea.fill("More paper cranes");
    await expect(peerTag).toContainText("Typing an idea");
    await waitForProp(page, "phone");
    await idea.blur();
    await expect(peerTag).not.toContainText("Typing an idea");
    await chat.fill("/factory");
    await chat.press("Enter");
    await expect(selfTag).toContainText("Viewing the Factory");
    await expect(peerTag).toContainText("Viewing the Factory");
    await waitForProp(peer, "book");
    await waitForProp(page, "book");
    await page.screenshot({ path: "smoke-screenshots/viewing-factory.png" });
    await page.keyboard.press("Escape");
    await expect(peerTag).toHaveText("Jun");
    await peer.waitForFunction(() => !window.cafeScene.getObjectByName("activity:book"));
    expect(frames.join("")).not.toContain("paper cranes");

    await test.step("Chat typing clears on idle, blur, deletion and send", async () => {
      const typing = "Typing in chat…";
      await chat.fill("unsent message");
      await expect(peerTag).toContainText(typing);
      await expect(selfTag).toContainText(typing);
      await page.screenshot({ path: "smoke-screenshots/typing-chat.png" });
      await expect(peerTag).toHaveText("Jun", { timeout: 12_000 });
      await chat.fill("unsent message!");
      await expect(peerTag).toContainText(typing);
      await chat.blur();
      await expect(peerTag).toHaveText("Jun");
      await chat.fill("unsent message!!");
      await expect(peerTag).toContainText(typing);
      await chat.clear();
      await expect(peerTag).toHaveText("Jun");
      expect(frames.join("")).not.toContain("unsent message");
      await chat.fill("Hello there");
      await expect(peerTag).toContainText(typing);
      await chat.press("Enter");
      await expect(peerTag).toHaveText("Jun");
      await expect(selfTag).not.toContainText(typing);
    });
  } finally {
    await worker.stop();
  }
});

test("seated laptop stays open for self and peer after a socket reconnect", async ({ page, context }) => {
  test.setTimeout(180_000);
  await page.setViewportSize({ width: 640, height: 360 });
  const worker = await unstable_dev("party/room.ts", {
    port: 0, persist: false, logLevel: "error",
    experimental: { disableExperimentalWarning: true, disableDevRegistry: true },
  });
  const errors: string[] = [];
  try {
    const peer = await context.newPage();
    for (const guest of [peer, page]) guest.on("pageerror", (error) => errors.push(error.message));
    await peer.setViewportSize({ width: 480, height: 270 });

    await page.addInitScript(() => {
      const sockets: WebSocket[] = [];
      Object.assign(window, { __roomSockets: sockets });
      const NativeWebSocket = window.WebSocket;
      window.WebSocket = class extends NativeWebSocket {
        constructor(url: string | URL, protocols?: string | string[]) {
          super(url, protocols);
          if (new URL(url).pathname.includes("/parties/cozy-room-server/")) {
            sockets.push(this);
          }
        }
      };
    });

    await connectToParty(peer, worker.port);
    await connectToParty(page, worker.port);
    await visit(peer, false);
    await visit(page, true);
    await expect(page.getByTestId("guest-count")).toHaveText("2 guests", { timeout: 30_000 });
    await page.waitForFunction(() => !!window.cafeScene.getObjectByName("setting:east-left")?.getObjectByName("saucer"));

    const openLaptop = page.getByRole("button", { name: "Open Laptop" });
    await expect(openLaptop).toBeEnabled();
    await openLaptop.click();

    for (const guest of [page, peer]) {
      await guest.waitForFunction(() => {
        const prop = window.cafeScene.getObjectByName("activity:laptop");
        return prop?.visible && prop.scale.x === 1;
      });
    }

    const beforeReconnect = await page.evaluate(() => {
      const sockets = (window as unknown as { __roomSockets: WebSocket[] }).__roomSockets;
      const active = sockets.at(-1);
      if (!active) throw new Error("Expected an active room WebSocket");
      active.close(4000, "test-reconnect");
      return sockets.length;
    });

    await page.waitForFunction((previousCount) => {
      const sockets = (window as unknown as { __roomSockets: WebSocket[] }).__roomSockets;
      const latest = sockets.at(-1);
      return sockets.length > previousCount && latest?.readyState === WebSocket.OPEN;
    }, beforeReconnect, { timeout: 30_000 });

    await expect(page.getByTestId("guest-count")).toHaveText("2 guests", { timeout: 30_000 });
    await expect(page.getByRole("button", { name: "Put Away" })).toBeVisible({ timeout: 15_000 });

    for (const guest of [page, peer]) {
      await guest.waitForFunction(() => {
        const prop = window.cafeScene.getObjectByName("activity:laptop");
        return prop?.visible && prop.scale.x === 1;
      }, undefined, { timeout: 15_000 });
    }
    expect(errors).toEqual([]);
  } finally {
    await worker.stop();
  }
});

test("background reconnect preserves explicit activity while keeping automatic away pose separate", async ({ page, context }) => {
  test.setTimeout(180_000);
  await page.setViewportSize({ width: 640, height: 360 });
  const worker = await unstable_dev("party/room.ts", {
    port: 0, persist: false, logLevel: "error",
    experimental: { disableExperimentalWarning: true, disableDevRegistry: true },
  });
  const errors: string[] = [];
  const setHidden = (target: Page, hidden: boolean) => target.evaluate((value) => {
    Object.defineProperties(document, {
      hidden: { configurable: true, value },
      visibilityState: { configurable: true, value: value ? "hidden" : "visible" },
    });
    document.dispatchEvent(new Event("visibilitychange"));
  }, hidden);
  const reconnectSocket = async (target: Page) => {
    const previousCount = await target.evaluate(() => {
      const sockets = (window as unknown as { __roomSockets: WebSocket[] }).__roomSockets;
      const active = sockets.at(-1);
      if (!active) throw new Error("Expected an active room WebSocket");
      active.close(4000, "test-background-reconnect");
      return sockets.length;
    });
    await target.waitForFunction((count) => {
      const sockets = (window as unknown as { __roomSockets: WebSocket[] }).__roomSockets;
      const latest = sockets.at(-1);
      return sockets.length > count && latest?.readyState === WebSocket.OPEN;
    }, previousCount, { timeout: 30_000 });
  };
  try {
    const peer = await context.newPage();
    for (const guest of [peer, page]) guest.on("pageerror", (error) => errors.push(error.message));
    await peer.setViewportSize({ width: 480, height: 270 });

    await page.addInitScript(() => {
      const sockets: WebSocket[] = [];
      Object.assign(window, { __roomSockets: sockets });
      const NativeWebSocket = window.WebSocket;
      window.WebSocket = class extends NativeWebSocket {
        constructor(url: string | URL, protocols?: string | string[]) {
          super(url, protocols);
          if (new URL(url).pathname.includes("/parties/cozy-room-server/")) {
            sockets.push(this);
          }
        }
      };
      // Accelerate the 20s visibility away timer so the test exercises real away activation.
      const nativeSetTimeout = window.setTimeout.bind(window);
      window.setTimeout = ((handler: TimerHandler, timeout?: number, ...args: unknown[]) =>
        nativeSetTimeout(handler, timeout === 20_000 ? 50 : timeout, ...args)) as typeof window.setTimeout;
    });

    await connectToParty(peer, worker.port);
    await connectToParty(page, worker.port);
    await visit(peer, false);
    await visit(page, true);
    await expect(page.getByTestId("guest-count")).toHaveText("2 guests", { timeout: 30_000 });
    await page.waitForFunction(() => !!window.cafeScene.getObjectByName("setting:east-left")?.getObjectByName("saucer"));

    // 1. With no explicit activity, backgrounding activates the away state, persists it across
    //    reconnect while hidden, and clears it on return without leaking an explicit laptop.
    await setHidden(page, true);
    await expect(peer.getByText("Away from tab")).toBeVisible({ timeout: 15_000 });
    await reconnectSocket(page);
    await expect(page.getByTestId("guest-count")).toHaveText("2 guests", { timeout: 30_000 });
    await expect(peer.getByText("Away from tab")).toBeVisible({ timeout: 15_000 });
    await setHidden(page, false);
    await expect(peer.getByText("Away from tab")).toBeHidden({ timeout: 15_000 });
    await expect(page.getByRole("button", { name: "Open Laptop" })).toBeVisible({ timeout: 15_000 });
    await page.waitForFunction(() => {
      const prop = window.cafeScene.getObjectByName("activity:laptop");
      return !prop || !prop.visible;
    });

    // 2. With an explicit activity, backgrounding + away activation + reconnect + returning
    //    keeps the explicit laptop open for self and peer while clearing away on return.
    await page.getByRole("button", { name: "Open Laptop" }).click();
    for (const guest of [page, peer]) {
      await guest.waitForFunction(() => {
        const prop = window.cafeScene.getObjectByName("activity:laptop");
        return prop?.visible && prop.scale.x === 1;
      });
    }
    await setHidden(page, true);
    await expect(peer.getByText("Away from tab")).toBeVisible({ timeout: 15_000 });
    await reconnectSocket(page);
    await expect(page.getByTestId("guest-count")).toHaveText("2 guests", { timeout: 30_000 });
    await expect(peer.getByText("Away from tab")).toBeVisible({ timeout: 15_000 });
    await setHidden(page, false);
    await expect(peer.getByText("Away from tab")).toBeHidden({ timeout: 15_000 });
    await expect(page.getByRole("button", { name: "Put Away" })).toBeVisible({ timeout: 15_000 });
    for (const guest of [page, peer]) {
      await guest.waitForFunction(() => {
        const prop = window.cafeScene.getObjectByName("activity:laptop");
        return prop?.visible && prop.scale.x === 1;
      }, undefined, { timeout: 15_000 });
    }
    expect(errors).toEqual([]);
  } finally {
    await worker.stop();
  }
});
