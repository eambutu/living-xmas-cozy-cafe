import { expect, test } from "@playwright/test";
import { sampleFeed } from "../src/sdk/worldFeed";

for (const mobile of [false, true]) {
  const device = mobile ? "mobile" : "desktop";
  test.describe(device, () => {
    test.use({ hasTouch: mobile, viewport: mobile ? { width: 390, height: 844 } : { width: 1440, height: 900 } });

    test("follow the factory route and return to the filtered feed", async ({ page }) => {
      await page.route("**/api/github/feed", route => route.fulfill({ json: sampleFeed }));
      await page.goto("/?open=world-feed");
      const sheet = page.getByRole("dialog", { name: "Devin World Feed" });
      const activity = sheet.getByRole("button", { name: "Activity", exact: true });
      const map = sheet.getByRole("button", { name: "Factory map" });
      const search = sheet.getByRole("searchbox");
      const view = sheet.getByRole("combobox", { name: "View" });
      await expect(activity).toHaveAttribute("aria-pressed", "true");
      await view.selectOption("Sort by recent activity");
      await search.fill("observatory");
      await expect(sheet.getByRole("article")).toHaveCount(1);
      await (mobile ? map.tap() : map.press("Enter"));
      await expect(map).toHaveAttribute("aria-pressed", "true");
      await expect(search).toBeHidden();
      await expect(view).toBeHidden();
      const figure = sheet.getByRole("figure", { name: "From idea to tavern" });
      await expect(figure.getByRole("heading")).toHaveText([
        "Intake", "Triage", "Builders", "CI + Devin Review", "Merge train", "Release train", "Production",
      ]);
      const stops = await figure.getByRole("listitem").evaluateAll(items => items.map(item => {
        const { x, y } = item.getBoundingClientRect();
        return { x, y, arrow: getComputedStyle(item, "::after").content !== "none" };
      }));
      expect(stops.map(stop => stop.arrow)).toEqual([true, true, true, true, true, true, false]);
      expect(new Set(stops.map(stop => stop.y)).size).toBe(mobile ? 7 : 3);
      expect(new Set(stops.map(stop => stop.x)).size).toBe(mobile ? 1 : 3);
      await expect(figure).toContainText("Both must pass. Builders fix failures.");
      await expect(figure).toContainText("It isn’t live yet.");
      await expect(activity).toBeInViewport({ ratio: 1 });
      await expect(map).toBeInViewport({ ratio: 1 });
      await page.screenshot({ path: "smoke-screenshots/factory-map-" + device + ".png" });

      if (mobile) await page.setViewportSize({ width: 320, height: 720 });
      expect(await sheet.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
      const last = figure.getByRole("heading", { name: "Production" });
      await last.scrollIntoViewIfNeeded();
      await expect(last).toBeInViewport({ ratio: 1 });
      await (mobile ? activity.tap() : activity.click());
      await expect(figure).toBeHidden();
      await expect(view).toHaveValue("Sort by recent activity");
      await expect(search).toHaveValue("observatory");
      await expect(sheet.getByRole("article")).toContainText("Open the rooftop observatory");
    });
  });
}
