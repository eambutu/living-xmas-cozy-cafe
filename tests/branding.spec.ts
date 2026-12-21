import { expect, test } from "@playwright/test";

// Link crawlers read the initial document without booting the 3D world.
test.use({ javaScriptEnabled: false });

test("Cozy Tavern advertises the same large card to Open Graph and X", async ({ page, request }) => {
  await page.goto("/");
  await expect(page).toHaveTitle("Cozy Tavern");
  await expect(page.locator('meta[name="twitter:card"]')).toHaveAttribute("content", "summary_large_image");
  await expect(page.locator('meta[property="og:image:width"]')).toHaveAttribute("content", "1200");
  await expect(page.locator('meta[property="og:image:height"]')).toHaveAttribute("content", "630");

  for (const [attribute, prefix] of [["property", "og"], ["name", "twitter"]]) {
    const meta = (field: string) => page.locator(`meta[${attribute}="${prefix}:${field}"]`);
    await expect(meta("title")).toHaveAttribute("content", "Cozy Tavern");
    await expect(meta("image:alt")).toHaveAttribute("content", /Honey Bear/);
    const image = new URL((await meta("image").getAttribute("content"))!);
    const response = await request.get(image.pathname);
    expect(response.ok()).toBeTruthy();
    expect(response.headers()["content-type"]).toContain("image/png");
    const png = await response.body();
    expect([png.readUInt32BE(16), png.readUInt32BE(20)]).toEqual([1200, 630]);
  }
});

test("Snowed Inn icons are discoverable on tabs and home screens", async ({ page, request }) => {
  await page.goto("/");
  await expect(page.locator('link[rel="icon"][type="image/svg+xml"]')).toBeAttached();
  await expect(page.locator('link[href="/favicon.ico"]')).toBeAttached();
  await expect(page.locator('link[rel="apple-touch-icon"]')).toHaveAttribute("sizes", "180x180");
  const href = await page.locator('link[rel="manifest"]').getAttribute("href");
  const manifest = await (await request.get(href!)).json();
  expect(manifest.name).toBe("Cozy Tavern");
  await expect(page.locator('meta[name="theme-color"]')).toHaveAttribute("content", manifest.theme_color);
  for (const size of [192, 512]) {
    expect(manifest.icons).toContainEqual(expect.objectContaining({
      sizes: `${size}x${size}`, purpose: "maskable",
    }));
  }
});
