import { expect, test, type WebSocketRoute } from "@playwright/test";
import { weatherCondition } from "../src/core/features/chat/localWeather";
import { weatherCooldown } from "../party/weather";
import { observeWorld } from "./world";

test.use({ hasTouch: true, viewport: { width: 375, height: 720 } });

test("weather groups WMO readings without mistaking invalid responses for clear skies", () => {
  expect([0, 1, 2, 3, 45, 48].map(weatherCondition)).toEqual(["clear", "clear", "cloudy", "cloudy", "cloudy", "cloudy"]);
  for (const code of [51, 56, 61, 67, 82, 95, 97, 99]) expect(weatherCondition(code)).toBe("rain");
  for (const code of [71, 73, 75, 77, 85, 86]) expect(weatherCondition(code)).toBe("snow");
  for (const code of [null, "71", undefined, 4, 66.5, 100]) expect(weatherCondition(code)).toBeUndefined();
  const snapshot = { condition: "snow", changedAt: 1000 };
  expect(weatherCooldown(snapshot, 30_999)).toBe(1);
  expect(weatherCooldown(snapshot, 31_000)).toBe(0);
});

test("weather stays private, changes the window only on room confirmation and cools down before another lookup", async ({ page }) => {
  test.setTimeout(90_000);
  await page.clock.install();
  await observeWorld(page);
  await page.addInitScript(() => {
    let calls = 0;
    Object.defineProperty(navigator, "geolocation", { value: {
      getCurrentPosition(success: PositionCallback, denied: PositionErrorCallback, options: PositionOptions) {
        calls++;
        if (calls === 1) {
          Object.assign(window, { locationTimeout: options.timeout });
          return;
        }
        if (calls === 2) denied({ code: 1 } as GeolocationPositionError);
        else success({ coords: { latitude: 41.91732, longitude: -87.67238 } } as GeolocationPosition);
      },
    } });
    Object.assign(window, { locationCalls: () => calls });
  });
  const calls = () => page.evaluate(() => (window as Window & { locationCalls: () => number }).locationCalls());
  const queries: string[] = [];
  await page.route("https://api.open-meteo.com/**", route => {
    queries.push(route.request().url());
    expect(route.request().headers().referer).toBeUndefined();
    return route.fulfill({ status: queries.length === 1 ? 503 : 200, json: { current: { weather_code: 61 } } });
  });
  const sent: unknown[] = [];
  let room: WebSocketRoute;
  await page.routeWebSocket("**/parties/cozy-room-server/**", socket => {
    room = socket;
    socket.onMessage(raw => {
      const msg = JSON.parse(String(raw));
      if (msg.type === "chat" || msg.key === "roomWeather") sent.push(msg);
    });
    socket.send(JSON.stringify({ type: "welcome", selfId: "me", players: {}, recentChat: [], roomState: {} }));
  });
  const update = async (condition: string) => room.send(JSON.stringify({
    type: "ns_state_updated", namespace: "tavern", key: "roomWeather", senderId: "server",
    value: { condition, changedAt: await page.evaluate(() => Date.now()) },
  }));
  const precipitation = () => page.evaluate(() =>
    ["weather-snow", "weather-rain"].filter(name => window.cafeScene.getObjectByName(name)));
  await page.goto("/", { waitUntil: "domcontentloaded" });
  await page.waitForFunction(() => !!window.cafeScene?.getObjectByName("weather-snow"));
  const chat = page.getByRole("textbox", { name: "Spatial chat" });
  const run = async (text = "/weather") => {
    await chat.fill(text);
    await chat.press("Enter");
  };
  const status = page.getByRole("status");
  await run("/weather my town");
  await expect(status.filter({ hasText: "on its own" })).toBeVisible();
  await chat.fill("/we");
  await chat.press("Tab");
  await expect(chat).toHaveValue("/weather");
  expect(await calls()).toBe(0);
  await chat.press("Enter");
  await expect(status.filter({ hasText: "Waiting for location" })).toBeVisible();
  expect(await page.evaluate(() => (window as Window & { locationTimeout: number }).locationTimeout)).toBeGreaterThan(25_000);
  await page.clock.fastForward(25_000);
  await expect(status.filter({ hasText: "Waiting for location" })).toBeVisible();
  await page.clock.fastForward(35_000);
  await expect(status.filter({ hasText: "request timed out" })).toBeVisible();
  await run();
  await expect(status.filter({ hasText: "Location unavailable" })).toBeVisible();
  expect(queries).toEqual([]);
  await run();
  await expect(status.filter({ hasText: "Try again later" })).toBeVisible();
  expect(sent).toEqual([]);
  await run(" /WEATHER ");
  await expect.poll(() => sent).toEqual([{ type: "ns_state_set", namespace: "tavern", key: "roomWeather", value: "rain" }]);
  expect(queries).toEqual(Array(2).fill("https://api.open-meteo.com/v1/forecast?latitude=42&longitude=-87.75&current=weather_code"));
  expect(await precipitation()).toEqual(["weather-snow"]);
  await update("rain");
  await expect.poll(precipitation).toEqual(["weather-rain"]);
  const directLight = () => page.evaluate(() => window.cafeScene.getObjectByName("window-rays")?.visible);
  await expect.poll(directLight).toBe(false);
  await chat.fill("/");
  await page.getByRole("option", { name: /\/weather/ }).tap();
  await expect(status.filter({ hasText: "Try /weather again" })).toBeVisible();
  expect(await calls()).toBe(4);
  await update("clear");
  await expect(status.filter({ hasText: "Room weather" })).toHaveText("Room weather: clear");
  await expect.poll(precipitation).toEqual([]);
  await expect.poll(directLight).toBe(true);
});
