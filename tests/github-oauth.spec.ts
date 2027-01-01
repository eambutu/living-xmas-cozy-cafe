import { generateKeyPairSync } from "node:crypto";
import { expect, test } from "@playwright/test";
import { clearOAuthAvailabilityCache } from "../src/app/api/auth/github/availability";
import { GET as loginGet } from "../src/app/api/auth/github/login/route";
import { GET as callbackGet } from "../src/app/api/auth/github/callback/route";
import { GET as sessionGet } from "../src/app/api/auth/github/session/route";
import { POST as logoutPost } from "../src/app/api/auth/github/logout/route";
import {
  SESSION_COOKIE,
  SESSION_TTL_SECONDS,
  STATE_COOKIE,
  STATE_TTL_SECONDS,
  decryptOAuthState,
  decryptSession,
  encryptOAuthState,
  encryptSession,
  sanitizeReturnTo,
  type GitHubSession,
} from "../src/app/api/auth/github/session";
import { POST as intakePost } from "../src/app/api/github/intake/route";
import { clearInstallationTokenCache } from "../src/app/api/github/intake/auth";
import { MAX_PER_IP_WINDOW } from "../src/app/api/github/intake/guard";
import { POST as commentPost } from "../src/app/api/github/comment/route";
import { feedCache } from "../src/app/api/github/feed/cache";
import { repoUrl, sampleFeed } from "../src/sdk/worldFeed";
import { signOutOfGitHub } from "../src/sdk/githubAuth";
import { submitIdea } from "../src/sdk/submitIdea";
import { confirmGitHubPost } from "./github-write";

const TEST_SECRET = "test-session-secret-0123456789abcdef";
const TEST_ENV = {
  GITHUB_APP_CLIENT_ID: "Iv1.testclientid",
  GITHUB_APP_CLIENT_SECRET: "test-client-secret-value",
  SESSION_SECRET: TEST_SECRET,
};

function saveOAuthEnv() {
  return {
    GITHUB_APP_CLIENT_ID: process.env.GITHUB_APP_CLIENT_ID,
    GITHUB_APP_CLIENT_SECRET: process.env.GITHUB_APP_CLIENT_SECRET,
    SESSION_SECRET: process.env.SESSION_SECRET,
    GITHUB_TOKEN: process.env.GITHUB_TOKEN,
    GITHUB_APP_ID: process.env.GITHUB_APP_ID,
    GITHUB_APP_INSTALLATION_ID: process.env.GITHUB_APP_INSTALLATION_ID,
    GITHUB_APP_PRIVATE_KEY: process.env.GITHUB_APP_PRIVATE_KEY,
    INTAKE_PULSE_SECRET: process.env.INTAKE_PULSE_SECRET,
  };
}

function restoreEnv(saved: Record<string, string | undefined>) {
  for (const [key, value] of Object.entries(saved)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
}

function extractCookieValue(headers: Headers, name: string): string | null {
  const cookies = typeof headers.getSetCookie === "function"
    ? headers.getSetCookie()
    : [headers.get("set-cookie") ?? ""];
  for (const cookie of cookies) {
    if (cookie.startsWith(name + "=")) {
      return cookie.slice(name.length + 1).split(";")[0];
    }
  }
  return null;
}

function allSetCookies(headers: Headers): string[] {
  return typeof headers.getSetCookie === "function"
    ? headers.getSetCookie()
    : headers.get("set-cookie") ? [headers.get("set-cookie") as string] : [];
}

test("encrypted session and OAuth state cookies round-trip and reject tampering, wrong keys, and expiry", () => {
  const now = Date.now();
  const session: GitHubSession = {
    accessToken: "ghu_super_secret_access_token",
    accessTokenExpiresAt: now + 3_600_000,
    refreshToken: "ghr_super_secret_refresh_token",
    refreshTokenExpiresAt: now + 86_400_000,
    user: { login: "maple-dev", avatarUrl: "https://avatars.githubusercontent.com/u/42" },
    issuedAt: now,
  };

  const encrypted = encryptSession(session, TEST_SECRET);
  expect(encrypted).not.toContain(session.accessToken);
  expect(encrypted).not.toContain(session.refreshToken!);
  expect(encrypted).not.toContain("maple-dev");

  expect(decryptSession(encrypted, TEST_SECRET, now + 1000)).toEqual(session);
  expect(decryptSession(encrypted, "different-session-secret", now + 1000)).toBeNull();
  expect(decryptSession(encrypted, TEST_SECRET, now + (SESSION_TTL_SECONDS + 1) * 1000)).toBeNull();

  const parts = encrypted.split(".");
  expect(parts).toHaveLength(4);
  const tamperedCiphertext = [parts[0], parts[1], parts[2], parts[3].slice(0, -2) + "AA"].join(".");
  expect(decryptSession(tamperedCiphertext, TEST_SECRET, now + 1000)).toBeNull();
  const tamperedTag = [parts[0], parts[1], "A".repeat(parts[2].length), parts[3]].join(".");
  expect(decryptSession(tamperedTag, TEST_SECRET, now + 1000)).toBeNull();

  const stateToken = encryptOAuthState(
    { state: "a".repeat(32), returnTo: "/?open=world-feed", issuedAt: now },
    TEST_SECRET,
  );
  expect(decryptOAuthState(stateToken, TEST_SECRET, now + 1000)).toEqual({
    state: "a".repeat(32),
    returnTo: "/?open=world-feed",
    issuedAt: now,
  });
  expect(decryptOAuthState(stateToken, TEST_SECRET, now + (STATE_TTL_SECONDS + 1) * 1000)).toBeNull();
  // Cross-AAD decryption must fail.
  expect(decryptSession(stateToken, TEST_SECRET, now + 1000)).toBeNull();
  expect(decryptOAuthState(encrypted, TEST_SECRET, now + 1000)).toBeNull();

  // Open-redirect protection on returnTo.
  expect(sanitizeReturnTo("/?open=idea-intake")).toBe("/?open=idea-intake");
  expect(sanitizeReturnTo("https://evil.test/steal")).toBe("/");
  expect(sanitizeReturnTo("//evil.test/steal")).toBe("/");
  expect(sanitizeReturnTo("/\\evil.test")).toBe("/");
  expect(sanitizeReturnTo("/ok\r\nSet-Cookie: bad=1")).toBe("/");
});

test("OAuth endpoints return graceful disabled state when unconfigured and enforce state, cookie flags, refresh, and logout CSRF when configured", async () => {
  const saved = saveOAuthEnv();
  const originalFetch = globalThis.fetch;
  try {
    delete process.env.GITHUB_APP_CLIENT_ID;
    delete process.env.GITHUB_APP_CLIENT_SECRET;
    delete process.env.SESSION_SECRET;

    expect((await loginGet(new Request("https://cafe.test/api/auth/github/login"))).status).toBe(503);
    expect((await callbackGet(new Request("https://cafe.test/api/auth/github/callback?code=abc&state=xyz"))).status).toBe(503);
    const unconfiguredSession = await sessionGet(new Request("https://cafe.test/api/auth/github/session"));
    expect(unconfiguredSession.status).toBe(200);
    expect(await unconfiguredSession.json()).toEqual({ configured: false, signedIn: false });

    Object.assign(process.env, TEST_ENV);

    // Login sets HttpOnly, SameSite=Lax, Secure state cookie and redirects to GitHub authorize.
    const loginRes = await loginGet(new Request("https://cafe.test/api/auth/github/login?returnTo=/?open=world-feed"));
    expect(loginRes.status).toBe(302);
    const authorize = new URL(loginRes.headers.get("location") ?? "");
    expect(authorize.origin + authorize.pathname).toBe("https://github.com/login/oauth/authorize");
    expect(authorize.searchParams.get("client_id")).toBe(TEST_ENV.GITHUB_APP_CLIENT_ID);
    expect(authorize.searchParams.get("redirect_uri")).toBe("https://cafe.test/api/auth/github/callback");
    const stateParam = authorize.searchParams.get("state") ?? "";
    expect(stateParam.length).toBeGreaterThanOrEqual(32);

    const stateSetCookie = allSetCookies(loginRes.headers).find(c => c.startsWith(STATE_COOKIE + "=")) ?? "";
    expect(stateSetCookie).toContain("HttpOnly");
    expect(stateSetCookie).toContain("SameSite=Lax");
    expect(stateSetCookie).toContain("Secure");
    const stateCookieValue = extractCookieValue(loginRes.headers, STATE_COOKIE)!;

    // Callback rejects missing or mismatched state and clears state cookie.
    const missingStateRes = await callbackGet(
      new Request(`https://cafe.test/api/auth/github/callback?code=test-code&state=${stateParam}`),
    );
    expect(missingStateRes.status).toBe(400);

    const wrongStateRes = await callbackGet(
      new Request("https://cafe.test/api/auth/github/callback?code=test-code&state=wrong-state", {
        headers: { cookie: `${STATE_COOKIE}=${stateCookieValue}` },
      }),
    );
    expect(wrongStateRes.status).toBe(400);
    expect(allSetCookies(wrongStateRes.headers).some(c => c.startsWith(STATE_COOKIE + "=") && c.includes("Max-Age=0"))).toBe(true);

    // Valid callback exchanges code, fetches /user, sets encrypted session cookie, and never leaks tokens.
    globalThis.fetch = async (input, init) => {
      const url = String(input);
      if (url === "https://github.com/login/oauth/access_token") {
        const body = JSON.parse(String(init?.body));
        if (body.grant_type === "refresh_token") {
          expect(body.refresh_token).toBe("ghr_initial_refresh");
          return Response.json({
            access_token: "ghu_refreshed_token",
            expires_in: 28800,
            refresh_token: "ghr_rotated_refresh",
            refresh_token_expires_in: 15897600,
          });
        }
        expect(body.code).toBe("valid-auth-code");
        return Response.json({
          access_token: "ghu_initial_token",
          expires_in: 28800,
          refresh_token: "ghr_initial_refresh",
          refresh_token_expires_in: 15897600,
        });
      }
      if (url === "https://api.github.com/user") {
        expect((init?.headers as Record<string, string>)?.Authorization).toBe("Bearer ghu_initial_token");
        return Response.json({
          login: "maple-dev",
          avatar_url: "https://avatars.githubusercontent.com/u/99",
        });
      }
      throw new Error("Unexpected fetch: " + url);
    };

    const callbackRes = await callbackGet(
      new Request(`https://cafe.test/api/auth/github/callback?code=valid-auth-code&state=${stateParam}`, {
        headers: { cookie: `${STATE_COOKIE}=${stateCookieValue}` },
      }),
    );
    expect(callbackRes.status).toBe(302);
    const returnLocation = callbackRes.headers.get("location") ?? "";
    expect(returnLocation).toBe("https://cafe.test/?open=world-feed");
    expect(returnLocation).not.toContain("ghu_");
    expect(returnLocation).not.toContain("ghr_");

    const sessionSetCookie = allSetCookies(callbackRes.headers).find(c => c.startsWith(SESSION_COOKIE + "=")) ?? "";
    expect(sessionSetCookie).toContain("HttpOnly");
    expect(sessionSetCookie).toContain("SameSite=Lax");
    expect(sessionSetCookie).toContain("Secure");
    expect(sessionSetCookie).not.toContain("ghu_initial_token");
    const sessionCookieVal = extractCookieValue(callbackRes.headers, SESSION_COOKIE)!;

    // Session endpoint returns public user info only, never tokens.
    const sessRes = await sessionGet(
      new Request("https://cafe.test/api/auth/github/session", {
        headers: { cookie: `${SESSION_COOKIE}=${sessionCookieVal}` },
      }),
    );
    expect(sessRes.status).toBe(200);
    const sessText = await sessRes.text();
    expect(sessText).not.toContain("ghu_");
    expect(sessText).not.toContain("ghr_");
    expect(JSON.parse(sessText)).toEqual({
      configured: true,
      signedIn: true,
      botIntakeConfigured: false,
      user: { login: "maple-dev", avatarUrl: "https://avatars.githubusercontent.com/u/99" },
    });

    // Expiring token triggers transparent refresh and updates cookie.
    const expiringCookie = encryptSession(
      {
        accessToken: "ghu_expiring",
        accessTokenExpiresAt: Date.now() + 10_000,
        refreshToken: "ghr_initial_refresh",
        refreshTokenExpiresAt: Date.now() + 3_600_000,
        user: { login: "maple-dev", avatarUrl: "https://avatars.githubusercontent.com/u/99" },
        issuedAt: Date.now(),
      },
      TEST_SECRET,
    );
    const refreshedRes = await sessionGet(
      new Request("https://cafe.test/api/auth/github/session", {
        headers: { cookie: `${SESSION_COOKIE}=${expiringCookie}` },
      }),
    );
    expect(refreshedRes.status).toBe(200);
    const refreshedCookieVal = extractCookieValue(refreshedRes.headers, SESSION_COOKIE)!;
    expect(refreshedCookieVal).toBeTruthy();
    expect(decryptSession(refreshedCookieVal, TEST_SECRET)?.accessToken).toBe("ghu_refreshed_token");

    // Logout rejects cross-origin requests and clears cookie on same-origin.
    const crossOriginLogout = await logoutPost(
      new Request("https://cafe.test/api/auth/github/logout", {
        method: "POST",
        headers: { origin: "https://evil.test" },
      }),
    );
    expect(crossOriginLogout.status).toBe(403);

    const sameOriginLogout = await logoutPost(
      new Request("https://cafe.test/api/auth/github/logout", {
        method: "POST",
        headers: { origin: "https://cafe.test", "sec-fetch-site": "same-origin" },
      }),
    );
    expect(sameOriginLogout.status).toBe(200);
    expect(allSetCookies(sameOriginLogout.headers).some(c => c.startsWith(SESSION_COOKIE + "=") && c.includes("Max-Age=0"))).toBe(true);
  } finally {
    globalThis.fetch = originalFetch;
    restoreEnv(saved);
  }
});

test("intake posts with signed-in user token, applies intake label via bot token when dropped, and falls back to bot when user token is revoked", async () => {
  const saved = saveOAuthEnv();
  const originalFetch = globalThis.fetch;
  feedCache.until = 0;
  clearInstallationTokenCache();

  try {
    Object.assign(process.env, TEST_ENV, {
      GITHUB_TOKEN: "bot-fallback-token",
    });
    delete process.env.GITHUB_APP_ID;
    delete process.env.GITHUB_APP_INSTALLATION_ID;
    delete process.env.GITHUB_APP_PRIVATE_KEY;

    const userCookie = encryptSession(
      {
        accessToken: "ghu_user_intake_token",
        user: { login: "cozy-guest", avatarUrl: "https://avatars.githubusercontent.com/u/7" },
        issuedAt: Date.now(),
      },
      TEST_SECRET,
    );

    const calls: { url: string; auth: string; method: string }[] = [];
    let dropUserLabels = true;
    let revokeUserToken = false;

    globalThis.fetch = async (input, init) => {
      const url = String(input);
      const auth = String((init?.headers as Record<string, string>)?.Authorization ?? "");
      const method = init?.method ?? "GET";
      calls.push({ url, auth, method });

      if (url.endsWith("/issues") && method === "POST") {
        if (auth === "Bearer ghu_user_intake_token") {
          if (revokeUserToken) return new Response(null, { status: 401 });
          return Response.json(
            {
              number: 401,
              labels: dropUserLabels ? [] : [{ name: "intake" }],
            },
            { status: 201 },
          );
        }
        if (auth === "Bearer bot-fallback-token") {
          return Response.json(
            {
              number: 402,
              labels: [{ name: "intake" }],
            },
            { status: 201 },
          );
        }
      }
      if (url.endsWith("/issues/401/labels") && method === "POST") {
        expect(auth).toBe("Bearer bot-fallback-token");
        return Response.json([{ name: "intake" }], { status: 200 });
      }
      throw new Error(`Unexpected fetch: ${method} ${url}`);
    };

    // 1. Signed-in non-collaborator: issue created with user token, intake label applied with bot token.
    const res1 = await intakePost(
      new Request("https://cafe.test/api/github/intake", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          cookie: `${SESSION_COOKIE}=${userCookie}`,
          origin: "https://cafe.test",
          "sec-fetch-site": "same-origin",
          "x-real-ip": "198.51.100.10",
        },
        body: JSON.stringify({ prompt: "Add a warm matcha latte station near the window." }),
      }),
    );
    expect(res1.status).toBe(200);
    const receipt1 = await res1.json();
    expect(receipt1).toMatchObject({
      mode: "created",
      number: 401,
      queued: true,
      postedAs: "cozy-guest",
    });
    expect(JSON.stringify(receipt1)).not.toContain("ghu_user_intake_token");
    expect(calls).toEqual([
      { url: "https://api.github.com/repos/eambutu/living-xmas-cozy-cafe/issues", auth: "Bearer ghu_user_intake_token", method: "POST" },
      { url: "https://api.github.com/repos/eambutu/living-xmas-cozy-cafe/issues/401/labels", auth: "Bearer bot-fallback-token", method: "POST" },
    ]);

    // 2. Revoked/expired user token (401): clears session cookie and falls back cleanly to bot token.
    calls.length = 0;
    dropUserLabels = false;
    revokeUserToken = true;
    const res2 = await intakePost(
      new Request("https://cafe.test/api/github/intake", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          cookie: `${SESSION_COOKIE}=${userCookie}`,
          origin: "https://cafe.test",
          "sec-fetch-site": "same-origin",
          "x-real-ip": "198.51.100.11",
        },
        body: JSON.stringify({ prompt: "Add soft paper lanterns hanging from the beams." }),
      }),
    );
    expect(res2.status).toBe(200);
    const receipt2 = await res2.json();
    expect(receipt2).toMatchObject({
      mode: "created",
      number: 402,
      queued: true,
    });
    expect(receipt2.postedAs).toBeUndefined();
    expect(allSetCookies(res2.headers).some(c => c.startsWith(SESSION_COOKIE + "=") && c.includes("Max-Age=0"))).toBe(true);
    expect(calls).toEqual([
      { url: "https://api.github.com/repos/eambutu/living-xmas-cozy-cafe/issues", auth: "Bearer ghu_user_intake_token", method: "POST" },
      { url: "https://api.github.com/repos/eambutu/living-xmas-cozy-cafe/issues", auth: "Bearer bot-fallback-token", method: "POST" },
    ]);

    // 3. Cross-origin intake is rejected.
    const crossOrigin = await intakePost(
      new Request("https://cafe.test/api/github/intake", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          origin: "https://evil.test",
          "x-real-ip": "198.51.100.12",
        },
        body: JSON.stringify({ prompt: "Add soft paper lanterns hanging from the beams." }),
      }),
    );
    expect(crossOrigin.status).toBe(403);
  } finally {
    globalThis.fetch = originalFetch;
    feedCache.until = 0;
    clearInstallationTokenCache();
    restoreEnv(saved);
  }
});

test("PR/issue comment endpoint enforces auth, same-origin, validation, open state, rate limits, and posts with user token", async () => {
  const saved = saveOAuthEnv();
  const originalFetch = globalThis.fetch;
  try {
    delete process.env.GITHUB_APP_CLIENT_ID;
    delete process.env.GITHUB_APP_CLIENT_SECRET;
    delete process.env.SESSION_SECRET;

    const unconfigured = await commentPost(
      new Request("https://cafe.test/api/github/comment", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ number: 386, body: "Looks great!" }),
      }),
    );
    expect(unconfigured.status).toBe(503);

    Object.assign(process.env, TEST_ENV);

    const userCookie = encryptSession(
      {
        accessToken: "ghu_comment_token",
        user: { login: "maple-dev", avatarUrl: "https://avatars.githubusercontent.com/u/12" },
        issuedAt: Date.now(),
      },
      TEST_SECRET,
    );

    const sendComment = (body: unknown, headers: Record<string, string> = {}) =>
      commentPost(
        new Request("https://cafe.test/api/github/comment", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            origin: "https://cafe.test",
            "sec-fetch-site": "same-origin",
            cookie: `${SESSION_COOKIE}=${userCookie}`,
            "x-real-ip": "198.51.100.50",
            ...headers,
          },
          body: JSON.stringify(body),
        }),
      );

    // Cross-origin rejected.
    expect((await sendComment({ number: 386, body: "Hi there" }, { origin: "https://evil.test" })).status).toBe(403);
    // Unauthenticated rejected.
    expect((await sendComment({ number: 386, body: "Hi there" }, { cookie: "" })).status).toBe(401);
    // Invalid payloads rejected.
    for (const bad of [
      { number: 0, body: "Valid comment" },
      { number: -5, body: "Valid comment" },
      { number: 1.5, body: "Valid comment" },
      { number: "386", body: "Valid comment" },
      { number: 386, body: "a" },
      { number: 386, body: " ".repeat(5) },
      { number: 386, body: "x".repeat(1001) },
      { number: 386, body: "Bad \u202E bidi" },
    ]) {
      expect((await sendComment(bad)).status).toBe(400);
    }

    let issueState = "closed";
    let postedBody = "";
    globalThis.fetch = async (input, init) => {
      const url = String(input);
      const auth = String((init?.headers as Record<string, string>)?.Authorization ?? "");
      expect(auth).toBe("Bearer ghu_comment_token");
      if (url === "https://api.github.com/repos/eambutu/living-xmas-cozy-cafe/issues/386" && (!init?.method || init.method === "GET")) {
        return Response.json({ number: 386, state: issueState });
      }
      if (url === "https://api.github.com/repos/eambutu/living-xmas-cozy-cafe/issues/386/comments" && init?.method === "POST") {
        postedBody = JSON.parse(String(init.body)).body;
        return Response.json(
          {
            id: 777,
            html_url: `${repoUrl}/issues/386#issuecomment-777`,
          },
          { status: 201 },
        );
      }
      throw new Error("Unexpected fetch: " + url);
    };

    // Closed issue/PR rejected with 409.
    expect((await sendComment({ number: 386, body: "Trying to comment on closed issue" }, { "x-real-ip": "198.51.100.51" })).status).toBe(409);

    // Open PR/issue succeeds with 201 and never leaks token.
    issueState = "open";
    const cached = { until: Date.now() + 60_000, result: Promise.resolve(null) };
    feedCache.comments.set("386:1", cached);
    feedCache.comments.set("386:2", cached);
    feedCache.comments.set("3860:1", cached);
    const okRes = await sendComment({ number: 386, body: "Love this cozy detail!" }, { "x-real-ip": "198.51.100.52" });
    expect(okRes.status).toBe(201);
    expect(feedCache.comments.has("386:1")).toBe(false);
    expect(feedCache.comments.has("386:2")).toBe(false);
    expect(feedCache.comments.get("3860:1")).toBe(cached);
    feedCache.comments.delete("3860:1");
    const okText = await okRes.text();
    expect(okText).not.toContain("ghu_comment_token");
    expect(JSON.parse(okText)).toEqual({
      ok: true,
      id: 777,
      url: `${repoUrl}/issues/386#issuecomment-777`,
      author: "maple-dev",
      preview: "Love this cozy detail!",
    });
    expect(postedBody).toBe("Love this cozy detail!");
    const ad = await sendComment({ number: 386, body: "Sponsored by Maple" }, { "x-real-ip": "198.51.100.53" });
    expect(await ad.json()).toMatchObject({ ok: true, preview: null });

    // Rate limit enforces MAX_PER_IP_WINDOW per IP.
    for (let i = 2; i <= MAX_PER_IP_WINDOW; i++) {
      expect((await sendComment({ number: 386, body: `Comment number ${i}` }, { "x-real-ip": "198.51.100.52" })).status).toBe(201);
    }
    const limited = await sendComment({ number: 386, body: "One too many" }, { "x-real-ip": "198.51.100.52" });
    expect(limited.status).toBe(429);
    expect(Number(limited.headers.get("Retry-After"))).toBeGreaterThan(0);
  } finally {
    globalThis.fetch = originalFetch;
    restoreEnv(saved);
  }
});

test("Idea Drop and World Feed hide sign-in when unconfigured and render sign-in, sign-out, and PR comment composer when configured", async ({ page }) => {
  test.setTimeout(90_000);
  async function openOverlay(slug: "idea-intake" | "world-feed") {
    await page.goto("/?open=" + slug);
    const name = slug === "idea-intake" ? "Prompt a Change" : "Devin World Feed";
    await expect(page.getByRole("dialog", { name })).toBeVisible({ timeout: 15_000 });
  }

  const openPullFeed = {
    ...sampleFeed,
    source: "live" as const,
    sampleIssues: false,
    samplePulls: false,
    pulls: [
      {
        number: 512,
        title: "Add cozy lantern glow",
        state: "open" as const,
        merged: false,
        updatedAt: "2026-12-21T18:00:00.000Z",
        url: `${repoUrl}/pull/512`,
        author: "cozy-dev",
        labels: [],
        linkedIssues: [],
      },
    ],
    issues: [],
  };

  // 1. Unconfigured: sign-in UI is hidden in Idea Drop and World Feed.
  await page.route("**/api/auth/github/session", route =>
    route.fulfill({ json: { configured: false, signedIn: false } }),
  );
  await page.route("**/api/github/feed", route => route.fulfill({ json: openPullFeed }));
  await page.route("**/api/github/feed?comments=*", route => route.fulfill({ json: { comments: [], more: false, hidden: false } }));
  const summary = page.getByRole("button", { name: /Add cozy lantern glow/ });
  const discussion = page.getByRole("region", { name: "Comments on #512" });

  await openOverlay("idea-intake");
  await expect(page.getByTestId("idea-github-auth")).toHaveCount(0);

  await openOverlay("world-feed");
  await expect(page.getByTestId("world-feed-github-auth")).toHaveCount(0);
  await summary.click();
  await expect(discussion).toBeVisible();
  await expect(discussion.getByRole("textbox")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Sign in with GitHub to comment" })).toHaveCount(0);

  // 2. Configured & signed out: one optional sign-in action.
  await page.unroute("**/api/auth/github/session");
  await page.route("**/api/auth/github/session", route =>
    route.fulfill({ json: { configured: true, signedIn: false } }),
  );

  await openOverlay("idea-intake");
  const ideaAuth = page.getByTestId("idea-github-auth");
  await expect(ideaAuth).toBeVisible();
  await expect(ideaAuth).toContainText("(optional)");
  await expect(ideaAuth).not.toContainText(/Posting as|cozy-tavern-bot/);
  await expect(ideaAuth.getByRole("button", { name: "Sign in with GitHub" })).toBeVisible();

  await openOverlay("world-feed");
  const feedAuth = page.getByTestId("world-feed-github-auth");
  await expect(feedAuth).toBeVisible();
  await expect(feedAuth.getByRole("button", { name: "Sign in with GitHub" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Sign in with GitHub to comment" })).toHaveCount(0);
  await summary.click();
  await expect(discussion.getByRole("button", { name: "Sign in with GitHub to comment" })).toBeVisible();
  await expect(discussion.getByRole("textbox")).toHaveCount(0);

  // 3. Signed in: no badges, comments still work, and only the cafe menu has sign-out.
  let postedComment: { number: number; body: string } | null = null;
  let loggedOut = false;
  await page.unroute("**/api/auth/github/session");
  await page.route("**/api/auth/github/session", route =>
    route.fulfill({
      json: {
        configured: true,
        signedIn: true,
        user: { login: "maple-dev", avatarUrl: "https://avatars.githubusercontent.com/u/1" },
      },
    }),
  );
  await page.route("**/api/github/comment", async route => {
    postedComment = route.request().postDataJSON();
    await route.fulfill({
      status: 201,
      json: {
        ok: true,
        id: 901,
        url: `${repoUrl}/pull/512#issuecomment-901`,
        author: "maple-dev",
      },
    });
  });
  await page.route("**/api/auth/github/logout", async route => {
    loggedOut = true;
    await route.fulfill({ json: { ok: true } });
  });

  await openOverlay("idea-intake");
  await expect(page.getByRole("dialog")).toContainText("public under your GitHub account");
  await expect(ideaAuth).toHaveCount(0);
  await expect(page.getByRole("button", { name: /Sign out/ })).toHaveCount(0);

  await openOverlay("world-feed");
  await summary.click();
  await expect(feedAuth).toHaveCount(0);
  await expect(page.getByRole("button", { name: /Sign out/ })).toHaveCount(0);
  await discussion.getByLabel("Comment on #512").fill("This lantern glow looks super cozy!");
  await page.getByRole("button", { name: "Post comment" }).click();
  await confirmGitHubPost(page);
  await expect(page.getByRole("link", { name: /Comment posted/ })).toBeVisible();
  expect(postedComment).toEqual({ number: 512, body: "This lantern glow looks super cozy!" });

  await page.getByRole("button", { name: "Menu", exact: true }).click();
  const signOut = page.getByRole("region", { name: "Cafe menu" }).getByRole("button", { name: "Sign out of GitHub" });
  await signOut.click();
  await expect(feedAuth.getByRole("button", { name: "Sign in with GitHub" })).toBeVisible();
  expect(loggedOut).toBe(true);
  await expect(signOut).toHaveCount(0);
});

test("comment route screens promotional spam and rejects /merge commands", async () => {
  const saved = saveOAuthEnv();
  const originalFetch = globalThis.fetch;
  try {
    Object.assign(process.env, TEST_ENV);
    const encrypted = encryptSession(
      {
        accessToken: "ghu_comment_screen_token",
        accessTokenExpiresAt: Date.now() + 3_600_000,
        issuedAt: Date.now(),
        user: { login: "maple-dev", avatarUrl: "" },
      },
      TEST_SECRET,
    );
    const cookie = `${SESSION_COOKIE}=${encrypted}`;
    let fetchCalled = false;
    globalThis.fetch = (async () => {
      fetchCalled = true;
      return Response.json({}, { status: 500 });
    }) as typeof fetch;

    const adRes = await commentPost(
      new Request("https://cozytavern.club/api/github/comment", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Origin: "https://cozytavern.club",
          Cookie: cookie,
          "x-real-ip": "198.51.100.71",
        },
        body: JSON.stringify({ number: 42, body: "Buy cheap crypto airdrop now at https://spam.example!" }),
      }),
    );
    expect(adRes.status).toBe(400);

    const mergeRes = await commentPost(
      new Request("https://cozytavern.club/api/github/comment", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Origin: "https://cozytavern.club",
          Cookie: cookie,
          "x-real-ip": "198.51.100.72",
        },
        body: JSON.stringify({ number: 42, body: "Looks good, ready for /merge soon!" }),
      }),
    );
    expect(mergeRes.status).toBe(400);
    expect(fetchCalled).toBe(false);

    // Issue references (#386) and multiline bullet lists are allowed and preserved.
    let forwardedBody = "";
    globalThis.fetch = (async (url: string | URL | Request, init?: RequestInit) => {
      if (String(url).endsWith("/issues/42")) {
        return Response.json({ number: 42, state: "open" }, { status: 200 });
      }
      forwardedBody = JSON.parse(String(init?.body)).body;
      return Response.json({ id: 55, html_url: `${repoUrl}/issues/42#issuecomment-55` }, { status: 201 });
    }) as typeof fetch;

    const multilineRes = await commentPost(
      new Request("https://cozytavern.club/api/github/comment", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Origin: "https://cozytavern.club",
          Cookie: cookie,
          "x-real-ip": "198.51.100.75",
        },
        body: JSON.stringify({
          number: 42,
          body: "Follow-up on #386:\n- Warm lantern glow\n- Soft snow chimes",
        }),
      }),
    );
    expect(multilineRes.status).toBe(201);
    expect(forwardedBody).toBe("Follow-up on #386:\n- Warm lantern glow\n- Soft snow chimes");
  } finally {
    globalThis.fetch = originalFetch;
    restoreEnv(saved);
  }
});

test("intake honors anonymous submissions and signals cleared expired sessions", async () => {
  const saved = saveOAuthEnv();
  const originalFetch = globalThis.fetch;
  try {
    Object.assign(process.env, { ...TEST_ENV, GITHUB_TOKEN: "ghp_bot_token_anon" });
    delete process.env.GITHUB_APP_ID;
    delete process.env.GITHUB_APP_INSTALLATION_ID;
    delete process.env.GITHUB_APP_PRIVATE_KEY;

    const encrypted = encryptSession(
      {
        accessToken: "ghu_user_token_skipped",
        accessTokenExpiresAt: Date.now() + 3_600_000,
        issuedAt: Date.now(),
        user: { login: "maple-dev", avatarUrl: "" },
      },
      TEST_SECRET,
    );
    const cookie = `${SESSION_COOKIE}=${encrypted}`;
    const calls: string[] = [];
    globalThis.fetch = (async (url: string | URL | Request, init?: RequestInit) => {
      const auth = new Headers(init?.headers).get("Authorization") ?? "";
      calls.push(`${String(url)}|${auth}`);
      return Response.json({ number: 601, labels: [{ name: "intake" }] }, { status: 201 });
    }) as typeof fetch;

    const res = await intakePost(
      new Request("https://cozytavern.club/api/github/intake", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Origin: "https://cozytavern.club",
          Cookie: cookie,
          "x-real-ip": "198.51.100.73",
        },
        body: JSON.stringify({
          prompt: "Add a warm cocoa dispenser behind the velvet curtain",
          authorName: "Guest",
          anonymous: true,
        }),
      }),
    );
    expect(res.status).toBe(200);
    const data = (await res.json()) as { mode: string; number: number; postedAs?: string };
    expect(data.mode).toBe("created");
    expect(data.postedAs).toBeUndefined();
    expect(calls).toHaveLength(1);
    expect(calls[0]).toContain("Bearer ghp_bot_token_anon");

    const expiredEncrypted = encryptSession(
      {
        accessToken: "ghu_expired_signal",
        accessTokenExpiresAt: Date.now() - 10_000,
        issuedAt: Date.now() - 60_000,
        user: { login: "maple-dev", avatarUrl: "" },
      },
      TEST_SECRET,
    );
    const expiredRes = await intakePost(
      new Request("https://cozytavern.club/api/github/intake", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Origin: "https://cozytavern.club",
          Cookie: `${SESSION_COOKIE}=${expiredEncrypted}`,
          "x-real-ip": "198.51.100.74",
        },
        body: JSON.stringify({
          prompt: "Add a warm cocoa dispenser near the fireplace",
          authorName: "Maple",
        }),
      }),
    );
    expect(expiredRes.status).toBe(200);
    expect(expiredRes.headers.get("x-github-session-cleared")).toBe("1");
    expect(expiredRes.headers.get("set-cookie")).toContain("Max-Age=0");
  } finally {
    globalThis.fetch = originalFetch;
    restoreEnv(saved);
  }
});

test("sign-out waits for a pending screenshot and its signed-in idea request", async () => {
  const originalFetch = globalThis.fetch;
  const calls: string[] = [];
  const screenshotUrl = "https://cafe.test/screenshot.webp";
  const prompt = "Add a lantern by the door";
  let uploaded = "";
  try {
    globalThis.fetch = async (input, init) => {
      calls.push(String(input));
      if (input === "/api/github/intake/upload") return Response.json({ url: screenshotUrl });
      if (input === "/api/github/intake") {
        expect(JSON.parse(String(init?.body))).toEqual({ prompt, anonymous: false, screenshotUrl });
        return Response.json({ mode: "prefill", fallbackUrl: repoUrl + "/issues/new" });
      }
      return Response.json({ ok: true });
    };
    const sending = submitIdea({ prompt, anonymous: false }, {
      image: new Blob(), onUploaded: url => { uploaded = url; },
    });
    const logout = signOutOfGitHub();
    await Promise.all([sending, logout]);
    expect(uploaded).toBe(screenshotUrl);
    expect(calls).toEqual(["/api/github/intake/upload", "/api/github/intake", "/api/auth/github/logout"]);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("signed-in contributors see regression alerts without a typed handle or bookmarked issue", async ({ page }) => {
  await page.route("**/api/auth/github/session", route => route.fulfill({
    json: { configured: true, signedIn: true, user: { login: "maple-dev" } },
  }));
  const updatedAt = "2026-12-21T11:00:00.000Z";
  await page.route("**/api/github/feed", route => route.fulfill({
    json: {
      ...sampleFeed, samplePulls: false, sampleIssues: false, issues: [],
      pulls: [{
        number: 610, title: "Cozy lanterns", state: "open", merged: false,
        author: "guest", updatedAt, url: repoUrl + "/pull/610", labels: ["needs-regression-check"],
        regressionAlert: {
          headSha: "abcdef1234567890", affectedPrs: [365], affectedIssues: [],
          affectedContributors: ["maple-dev"], files: [], summary: "Check the lanterns.", updatedAt,
        },
      }],
    },
  }));
  await page.goto("/");
  await expect(page.getByTestId("factory-toast")).toHaveAttribute("data-notification-kind", "pr_regression", { timeout: 20_000 });
});

test("Idea Drop preserves the prompt through GitHub sign-in and returns to anonymous posting on sign-out", async ({ page }) => {
  let signedIn = false;
  await page.route("**/api/auth/github/session", route => route.fulfill({
    json: { configured: true, signedIn, user: signedIn ? { login: "maple-dev" } : undefined },
  }));
  await page.route("**/api/auth/github/login?*", route => {
    signedIn = true;
    const returnTo = new URL(route.request().url()).searchParams.get("returnTo");
    expect(returnTo).toBe("/?open=idea-intake");
    return route.fulfill({ status: 302, headers: { Location: "/?open=idea-intake" } });
  });
  let finishLogout!: () => void;
  const pendingLogout = new Promise<void>(resolve => { finishLogout = resolve; });
  await page.route("**/api/auth/github/logout", async route => {
    await pendingLogout;
    signedIn = false;
    return route.fulfill({ json: { ok: true } });
  });
  await page.route("**/api/github/intake", route => route.fulfill({
    json: { mode: "created", number: 777, issueUrl: `${repoUrl}/issues/777`, queued: true, author: "Guest" },
  }));

  await page.goto("/?open=idea-intake");
  const dialog = page.getByRole("dialog", { name: "Prompt a Change" });
  const prompt = "Add a glowing snow globe on the counter";
  const idea = dialog.getByLabel("Your idea");
  const signIn = dialog.getByRole("button", { name: "Sign in with GitHub" });
  await idea.fill(prompt);
  await signIn.click();
  await expect(dialog).toContainText("public under your GitHub account");
  await expect(dialog).not.toContainText("@maple-dev");
  await expect(idea).toHaveValue(prompt);
  await idea.fill("short");
  await expect(dialog.getByRole("alert")).toBeVisible();
  await expect(dialog).toContainText("public under your GitHub account");
  await idea.fill(prompt);
  const menu = page.getByRole("button", { name: "Menu", exact: true });
  await menu.click();
  await page.getByRole("button", { name: "Sign out of GitHub" }).click();
  const send = dialog.getByRole("button", { name: /^Send/ });
  await expect(send).toBeDisabled();
  finishLogout();
  await expect(signIn).toBeVisible();
  await menu.click();
  await expect(idea).toHaveValue(prompt);
  const request = page.waitForRequest("**/api/github/intake");
  await send.click();
  await confirmGitHubPost(page, prompt);
  expect((await request).postDataJSON()).toEqual({ prompt, roomSlug: "basement", anonymous: true });
});

test("Idea Drop opened during cafe menu sign-out waits before sending", async ({ page }) => {
  await page.route("**/api/auth/github/session", route => route.fulfill({
    json: { configured: true, signedIn: true, user: { login: "maple-dev" } },
  }));
  let finishLogout!: () => void;
  const pending = new Promise<void>(resolve => { finishLogout = resolve; });
  await page.route("**/api/auth/github/logout", async route => {
    await pending;
    await route.fulfill({ json: { ok: true } });
  });
  await page.goto("/");
  const menu = page.getByRole("button", { name: "Menu", exact: true });
  await menu.click();
  await page.getByRole("button", { name: "Sign out of GitHub" }).click();
  await expect(page.getByRole("button", { name: "Signing out…" })).toBeDisabled();
  await menu.click();
  const chat = page.getByRole("textbox", { name: "Spatial chat" });
  await chat.fill("/change Add a brass lantern to the bar");
  await chat.press("Enter");
  const dialog = page.getByRole("dialog", { name: "Prompt a Change" });
  const send = dialog.getByRole("button", { name: /^Send/ });
  await expect(send).toBeDisabled();
  finishLogout();
  await expect(dialog.getByRole("button", { name: "Sign in with GitHub" })).toBeVisible();
  await expect(send).toBeEnabled();
});

test("UI preserves comment draft on 401, keeps signed-in on failed logout, and clears expired Idea Drop sessions", async ({ page }) => {
  await page.route("**/api/github/feed?comments=*", route => route.fulfill({ json: { comments: [], more: false, hidden: false } }));
  await page.route("**/api/github/feed", route =>
    route.fulfill({
      json: {
        ...sampleFeed,
        source: "live" as const,
        sampleIssues: false,
        samplePulls: false,
        pulls: [
          {
            number: 515,
            title: "Cozy snow lantern",
            state: "open" as const,
            merged: false,
            updatedAt: "2026-12-21T18:00:00.000Z",
            url: `${repoUrl}/pull/515`,
            author: "cozy-dev",
            labels: [],
            linkedIssues: [],
          },
        ],
        issues: [],
      },
    }),
  );

  await page.route("**/api/auth/github/session", route =>
    route.fulfill({
      json: {
        configured: true,
        signedIn: true,
        user: { login: "maple-dev", avatarUrl: "" },
      },
    }),
  );

  await page.route("**/api/auth/github/logout", route =>
    route.fulfill({ status: 500, json: { error: "Server error" } }),
  );

  await page.route("**/api/github/comment", route =>
    route.fulfill({
      status: 401,
      json: { error: "Your GitHub session expired. Please sign in again." },
    }),
  );

  await page.goto("/?open=world-feed");
  // Failed logout must not falsely show signed-out state.
  const menu = page.getByRole("button", { name: "Menu", exact: true });
  await menu.click();
  const signOut = page.getByRole("button", { name: "Sign out of GitHub" });
  await signOut.click();
  await expect(page.getByRole("region", { name: "Cafe menu" }).getByRole("alert")).toContainText("Couldn’t sign out");
  await expect(signOut).toBeEnabled();
  await menu.click();

  // 401 during comment submit preserves the composer draft and shows the error + Sign in action.
  await page.getByRole("button", { name: /Cozy snow lantern/ }).click();
  const commentBox = page.getByLabel("Comment on #515");
  await commentBox.fill("Keep this draft safe if my session expires!");
  await page.getByRole("button", { name: "Post comment" }).click();
  await confirmGitHubPost(page);
  await expect(commentBox).toBeVisible();
  await expect(commentBox).toHaveValue("Keep this draft safe if my session expires!");
  await expect(page.getByRole("dialog", { name: "Devin World Feed" }).getByRole("alert")).toContainText("Your GitHub session expired");

  // An expired session falls back to a guest post and clears the signed-in state.
  const intakeBodies: Array<Record<string, unknown>> = [];
  await page.route("**/api/github/intake", async route => {
    intakeBodies.push(route.request().postDataJSON() as Record<string, unknown>);
    await route.fulfill({
      status: 200,
      headers: { "X-GitHub-Session-Cleared": "1" },
      json: {
        mode: "created",
        number: 777,
        issueUrl: `${repoUrl}/issues/777`,
        queued: true,
        author: "Guest",
        snippet: "Add a glowing snow globe on the counter",
      },
    });
  });

  await page.goto("/?open=idea-intake");
  const ideaAuth = page.getByTestId("idea-github-auth");
  await expect(page.getByRole("dialog")).toContainText("public under your GitHub account");
  await page.getByLabel("Your idea").fill("Add a glowing snow globe on the counter");
  await page.getByRole("button", { name: /^Send/ }).click();
  await confirmGitHubPost(page, "Add a glowing snow globe on the counter");
  await expect(page.getByRole("status")).toContainText("Queued for AI triage");
  expect(intakeBodies).toEqual([{ prompt: "Add a glowing snow globe on the counter", roomSlug: "basement", anonymous: false }]);
  await page.getByRole("button", { name: /Submit another/ }).click();
  await expect(ideaAuth).not.toContainText("@maple-dev");
  await expect(ideaAuth.getByRole("button", { name: "Sign in with GitHub" })).toBeVisible();
});

test("OAuth degrades gracefully when the configured GitHub App is private (404 on /apps/{slug})", async () => {
  const saved = saveOAuthEnv();
  const originalFetch = globalThis.fetch;
  clearInstallationTokenCache();
  clearOAuthAvailabilityCache();

  try {
    const { privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
    const pem = privateKey.export({ type: "pkcs8", format: "pem" }).toString();
    Object.assign(process.env, TEST_ENV, {
      GITHUB_APP_ID: "123456",
      GITHUB_APP_INSTALLATION_ID: "654321",
      GITHUB_APP_PRIVATE_KEY: pem,
    });

    let appPublic = false;
    globalThis.fetch = (async (input: string | URL | Request) => {
      const url = String(input);
      if (url === "https://api.github.com/app") {
        return Response.json({ slug: "cozy-tavern-bot", client_id: TEST_ENV.GITHUB_APP_CLIENT_ID });
      }
      if (url === "https://api.github.com/apps/cozy-tavern-bot") {
        return appPublic
          ? Response.json({ slug: "cozy-tavern-bot" }, { status: 200 })
          : Response.json({ message: "Not Found" }, { status: 404 });
      }
      throw new Error(`Unexpected fetch: ${url}`);
    }) as typeof fetch;

    // Private GitHub App -> session reports configured: false, login returns 503 instead of redirecting to GitHub 404.
    const privateSession = await sessionGet(new Request("https://cozytavern.club/api/auth/github/session"));
    expect(privateSession.status).toBe(200);
    expect(await privateSession.json()).toEqual({
      configured: false,
      signedIn: false,
      botIntakeConfigured: true,
    });

    const privateLogin = await loginGet(new Request("https://cozytavern.club/api/auth/github/login"));
    expect(privateLogin.status).toBe(503);

    // Public GitHub App -> session reports configured: true, login redirects to GitHub OAuth authorize.
    clearOAuthAvailabilityCache();
    appPublic = true;

    const publicSession = await sessionGet(new Request("https://cozytavern.club/api/auth/github/session"));
    expect(publicSession.status).toBe(200);
    expect(await publicSession.json()).toEqual({
      configured: true,
      signedIn: false,
      botIntakeConfigured: true,
    });

    const publicLogin = await loginGet(new Request("https://cozytavern.club/api/auth/github/login"));
    expect(publicLogin.status).toBe(302);
    expect(publicLogin.headers.get("location")).toContain("https://github.com/login/oauth/authorize");

    // Still detects a private app when GITHUB_APP_INSTALLATION_ID is omitted and the key is base64-encoded.
    clearOAuthAvailabilityCache();
    delete process.env.GITHUB_APP_INSTALLATION_ID;
    process.env.GITHUB_APP_PRIVATE_KEY = Buffer.from(pem, "utf8").toString("base64");
    appPublic = false;
    const withoutInstallId = await sessionGet(new Request("https://cozytavern.club/api/auth/github/session"));
    expect(await withoutInstallId.json()).toEqual({
      configured: false,
      signedIn: false,
      botIntakeConfigured: false,
    });

    // If GET /app omits client_id, do not disable OAuth without confirming the client matches.
    clearOAuthAvailabilityCache();
    globalThis.fetch = (async (input: string | URL | Request) => {
      const url = String(input);
      if (url === "https://api.github.com/app") {
        return Response.json({ slug: "cozy-tavern-bot" });
      }
      throw new Error(`Unexpected fetch when client_id missing: ${url}`);
    }) as typeof fetch;
    const missingClientId = await sessionGet(new Request("https://cozytavern.club/api/auth/github/session"));
    expect(await missingClientId.json()).toEqual({
      configured: true,
      signedIn: false,
      botIntakeConfigured: false,
    });
  } finally {
    globalThis.fetch = originalFetch;
    clearInstallationTokenCache();
    clearOAuthAvailabilityCache();
    restoreEnv(saved);
  }
});
