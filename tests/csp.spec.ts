import { expect, test } from "@playwright/test";

test("pages send a nonce-based script-src CSP that blocks injected scripts", async ({ page }) => {
  const violations: string[] = [];
  page.on("console", (message) => {
    if (/Content Security Policy/i.test(message.text())) violations.push(message.text());
  });

  const response = await page.goto("/");
  const policy = response!.headers()["content-security-policy"] ?? "";
  const nonce = /'nonce-([^']+)'/.exec(policy)?.[1];
  expect(nonce).toBeTruthy();
  expect(policy).not.toContain("'strict-dynamic'");
  expect(policy).toContain("script-src-attr 'none'");
  expect(policy).toContain("object-src 'none'");
  expect(policy).toContain("base-uri 'none'");
  expect(policy).toContain("frame-src 'none'");

  const second = await page.request.get("/");
  expect(second.headers()["content-security-policy"]).not.toContain(nonce!);

  await page.waitForLoadState("load");
  const ran = await page.evaluate(() => {
    const flag = "__cspInjectedScriptRan";
    const script = document.createElement("script");
    script.textContent = `window.${flag} = true;`;
    document.body.append(script);
    const external = document.createElement("script");
    external.src = `data:text/javascript,window.${flag}=true`;
    document.body.append(external);
    const img = document.createElement("img");
    img.setAttribute("onerror", `window.${flag} = true;`);
    img.src = "data:,";
    document.body.append(img);
    return new Promise((resolve) => setTimeout(() => resolve(Boolean((window as never)[flag])), 100));
  });
  expect(ran).toBe(false);
  expect(violations.filter((v) => !/__cspInjectedScriptRan|onerror|inline/i.test(v))).toEqual([]);
});
