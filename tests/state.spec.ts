import { expect, test, type Page, type WebSocketRoute } from "@playwright/test";
import { randomUUID } from "node:crypto";
import { PUT } from "../src/app/api/state/[namespace]/[key]/route";
import {
  GUESTBOOK_WINDOW_MS, GuestbookSigners, claimGuestbookSignature, guestbookVisitor,
} from "../src/app/api/state/[namespace]/[key]/guestbook-limit";
import {
  MAX_KEYS_PER_NAMESPACE, getMemoryState, getSupabaseAdmin, setMemoryState,
} from "../src/core/supabase-server";
import { SIGN_COOLDOWN_MS, guestbookSigningError } from "../src/sdk/guestbook";

// Writes must target an installed module. Random keys keep runs independent.
const SCRATCH = "arcade";

function put(namespace: string, key: string, value: unknown, version: string | null = null) {
  const request = new Request(`http://localhost/api/state/${namespace}/${key}`, {
    method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ value, version }),
  });
  return PUT(request, { params: Promise.resolve({ namespace, key }) });
}

test("writes stop at the per-namespace key budget but updates still succeed", async () => {
  const now = new Date().toISOString();
  const keys = ["last", ...Array.from({ length: MAX_KEYS_PER_NAMESPACE - 1 }, (_, i) => "k" + i)];
  try {
    for (const key of keys.slice(1)) expect(setMemoryState("record-player", key, 0, now)).toBe(true);
    const last = await put("record-player", "last", 1);
    expect(last.status).toBe(200);
    expect((await put("record-player", "over", 1)).status).toBe(507);
    expect(getMemoryState("record-player", "over")).toBeNull();
    expect((await put("record-player", "last", 2, (await last.json()).version)).status).toBe(200);
    expect((await put("world-feed", "fresh", 1)).status).toBe(200);
  } finally {
    // Expire these entries so the capacity test can reclaim the space.
    const expired = new Date(0).toISOString();
    for (const key of keys) setMemoryState("record-player", key, 0, expired);
    setMemoryState("world-feed", "fresh", 0, expired);
  }
});

test("state rejects writes to namespaces without an installed module", async ({ request }) => {
  const res = await request.put("/api/state/junk-000001/k1", { data: { value: { junk: true }, version: null } });
  expect(res.status()).toBe(404);
  expect((await (await request.get("/api/state/junk-000001/k1")).json()).value).toBeNull();
});

test("local capacity protects live keys and reclaims expired ones", () => {
  const now = new Date().toISOString();
  expect(setMemoryState("guestbook", "entries", "first", now)).toBe(true);
  for (let i = 1; i < 2048; i++) {
    expect(setMemoryState("other", String(i), i, now)).toBe(true);
  }
  expect(setMemoryState("other", "extra", 0, now)).toBe(false);
  expect(getMemoryState("guestbook", "entries")?.value).toBe("first");
  expect(setMemoryState("guestbook", "entries", "second", now)).toBe(true);
  setMemoryState("other", "1", 1, new Date(0).toISOString());
  expect(setMemoryState("other", "extra", 0, now)).toBe(true);
  expect(getMemoryState("other", "1")).toBeNull();
  expect(getMemoryState("guestbook", "entries")?.value).toBe("second");
});

// Leave space for both software-rendered canvases during the two-client tests.
const viewport = { width: 840, height: 640 };
test.use({ viewport });

test("one CAS wins both concurrent creates and concurrent replacements", async ({ request }) => {
  const url = "/api/state/" + SCRATCH + "/" + randomUUID();
  const read = async () => (await request.get(url)).json();
  let state = await read();
  expect(state.version).toBeNull();
  for (const value of [1, 2]) {
    const { version } = state;
    const writes = await Promise.all(["a", "b"].map(writer =>
      request.put(url, { data: { value: { writer, value }, version } }),
    ));
    expect(writes.map(r => r.status()).sort()).toEqual([200, 409]);
    state = await read();
    expect(state).toEqual(await writes.find(r => r.ok())!.json());
    expect(state.version).not.toBe(version);
    expect(state.value.value).toBe(value);
  }
});

test("state rejects malformed, unversioned, invalid ink and oversized writes", async ({ request }) => {
  const url = "/api/state/" + SCRATCH + "/" + randomUUID();
  const headers = { "content-type": "application/json" };
  for (const data of ["null", "[]", "{", "42", '{"version":false,"value":1}']) {
    expect((await request.put(url, { data, headers })).status()).toBe(400);
  }
  expect((await request.put(url, { data: { value: 1 } })).status()).toBe(428);
  expect((await request.put(url, { data: { value: "茶".repeat(5500), version: null } })).status()).toBe(413);
  expect((await request.get("/api/state/" + SCRATCH + "/" + "x".repeat(65))).status()).toBe(400);
  const entries = [{
    id: "a", name: "Pip", message: "Hi", timestamp: 1,
    strokes: [{ color: 0, size: 1, points: Array(770).fill(1) }],
  }];
  const invalid = await request.put("/api/state/guestbook/entries", {
    data: { value: { entries, totalSigned: 1 }, version: null },
  });
  expect(invalid.status()).toBe(400);
  expect((await (await request.get(url)).json()).version).toBeNull();
});

// Each guest signs from their own address; the signing budget follows it.
const visitorIp = () => `10.${[0, 0, 0].map(() => Math.floor(Math.random() * 250) + 1).join(".")}`;

test("the guestbook only accepts one new page on top of the stored book", async ({ request }) => {
  const url = "/api/state/guestbook/entries";
  const read = async () => (await request.get(url)).json();
  const put = (value: unknown, version: string | null, ip = visitorIp()) =>
    request.put(url, { data: { value, version }, headers: { "x-real-ip": ip } });
  const page = (message: string) => ({
    id: randomUUID(), authorId: randomUUID(), name: "Pip", message, timestamp: Date.now(),
  });
  type Book = { entries: { id: string; message: string }[]; totalSigned: number };
  const sign = async (state: { value: Book | null; version: string | null }, message: string) => {
    const entries = state.value?.entries ?? [];
    const response = await put({
      entries: [page(message), ...entries].slice(0, 40), totalSigned: (state.value?.totalSigned ?? 0) + 1,
    }, state.version);
    expect(response.status()).toBe(200);
    return response.json();
  };
  let state = await sign(await read(), "First");
  state = await sign(state, "Second");
  const { entries, totalSigned } = state.value as Book;
  expect(entries.slice(0, 2).map(entry => entry.message)).toEqual(["Second", "First"]);

  const forgeries = [
    { entries: [], totalSigned: 0 },
    { entries: [], totalSigned },
    { entries: [...entries].reverse(), totalSigned },
    { entries: [page("Forged"), ...entries.slice(1)], totalSigned: totalSigned + 1 },
    { entries: [page("Edited"), { ...entries[0], message: "Rewritten" }, ...entries.slice(1)].slice(0, 40), totalSigned: totalSigned + 1 },
    { entries: [page("Skip"), ...entries].slice(0, 40), totalSigned: totalSigned + 2 },
    { entries: [page("One"), page("Two"), ...entries].slice(0, 40), totalSigned: totalSigned + 2 },
    { entries: [entries[0], ...entries].slice(0, 40), totalSigned: totalSigned + 1 },
  ];
  for (const forged of forgeries) {
    expect((await put(forged, state.version)).status()).toBe(400);
  }
  expect((await put({ entries: [page("Stale"), ...entries].slice(0, 40), totalSigned: totalSigned + 1 }, null)).status()).toBe(409);
  const replay = await put(state.value, state.version);
  expect(replay.status()).toBe(200);
  expect(await replay.json()).toMatchObject({ version: state.version });
  expect(await read()).toEqual(state);
  await sign(state, "Third");
});

test("the guestbook cooldown follows the caller's address, not the page's author ID", async ({ request }) => {
  const url = "/api/state/guestbook/entries";
  type Book = { entries: { timestamp: number }[]; totalSigned: number };
  const sign = async (ip: string, page: Record<string, unknown> = {}) => {
    const { value, version } = await (await request.get(url)).json() as { value: Book | null; version: string | null };
    const entry = { id: randomUUID(), authorId: randomUUID(), name: "Pip", message: randomUUID(), timestamp: Date.now(), ...page };
    return request.put(url, {
      data: { value: { entries: [entry, ...(value?.entries ?? [])].slice(0, 40), totalSigned: (value?.totalSigned ?? 0) + 1 }, version },
      headers: { "x-real-ip": ip },
    });
  };
  const ip = visitorIp();
  expect((await sign(ip)).status()).toBe(200);
  const rotated = await sign(ip);
  expect(rotated.status()).toBe(429);
  expect(Number(rotated.headers()["retry-after"])).toBeGreaterThan(0);
  const stored = await (await request.get(url)).json();
  const replay = await request.put(url, { data: { value: stored.value, version: stored.version }, headers: { "x-real-ip": ip } });
  expect(replay.status()).toBe(200);
  expect((await sign(visitorIp())).status()).toBe(200);

  const before = Date.now();
  const future = await sign(visitorIp(), { timestamp: 9e15 });
  expect(future.status()).toBe(200);
  const [stamped] = ((await future.json()).value as Book).entries;
  expect(stamped.timestamp).toBeGreaterThanOrEqual(before);
  expect(stamped.timestamp).toBeLessThanOrEqual(Date.now());
});

test("guestbook signing budget allows three pages per address per window", () => {
  const signers = new GuestbookSigners();
  const start = 1_000_000;
  expect(typeof signers.claim("a", start)).toBe("object");
  expect(signers.claim("a", start + SIGN_COOLDOWN_MS - 1)).toBe(1);
  expect(typeof signers.claim("a", start + SIGN_COOLDOWN_MS)).toBe("object");
  expect(typeof signers.claim("a", start + 2 * SIGN_COOLDOWN_MS)).toBe("object");
  expect(signers.claim("a", start + 3 * SIGN_COOLDOWN_MS)).toBe((GUESTBOOK_WINDOW_MS - 3 * SIGN_COOLDOWN_MS) / 1000);
  expect(typeof signers.claim("b", start)).toBe("object");
  expect(typeof signers.claim("a", start + GUESTBOOK_WINDOW_MS)).toBe("object");

  const released = new GuestbookSigners();
  const claim = released.claim("c", start);
  if (typeof claim === "number") throw new Error("expected a claim");
  expect(released.claim("c", start + 1)).toBe(15);
  claim.release();
  expect(typeof released.claim("c", start + 1)).toBe("object");
});

test("shared Supabase guestbook budget enforces cooldown and window across instances while preserving 409/200", async () => {
  const savedEnv = { ...process.env };
  const originalFetch = globalThis.fetch;
  const originalNow = Date.now;
  let now = Date.parse("2027-01-01T12:00:00.000Z");
  Date.now = () => now;

  type WorldRow = { namespace: string; key: string; value: unknown; updated_at: string };
  type SignerRow = { ip_hash: string; signed_at: string[]; updated_at: string };
  const worldRows = new Map<string, WorldRow>();
  const signerRows = new Map<string, SignerRow>();
  let failNextWorldUpdate = false;
  let signerError: { status: number; code: string; message: string } | null = null;

  const eq = (url: URL, name: string) => {
    const raw = url.searchParams.get(name);
    return raw?.startsWith("eq.") ? raw.slice(3) : undefined;
  };
  const lt = (url: URL, name: string) => {
    const raw = url.searchParams.get(name);
    return raw?.startsWith("lt.") ? raw.slice(3) : undefined;
  };

  globalThis.fetch = async (input, init) => {
    const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url);
    const method = (init?.method ?? "GET").toUpperCase();
    const table = url.pathname.split("/").pop();
    const body = typeof init?.body === "string" && init.body ? JSON.parse(init.body) : undefined;

    if (table === "world_state") {
      const id = `${eq(url, "namespace") ?? body?.namespace}:${eq(url, "key") ?? body?.key}`;
      const existing = worldRows.get(id);
      if (method === "GET") {
        const version = eq(url, "updated_at");
        const matched = existing && (!version || existing.updated_at === version) ? [existing] : [];
        return Response.json(matched);
      }
      if (method === "POST") {
        if (existing) return Response.json({ code: "23505", message: "duplicate key" }, { status: 409 });
        const row: WorldRow = { namespace: body.namespace, key: body.key, value: body.value, updated_at: body.updated_at };
        worldRows.set(id, row);
        return Response.json([row], { status: 201 });
      }
      if (method === "PATCH") {
        if (failNextWorldUpdate) {
          failNextWorldUpdate = false;
          return Response.json([]);
        }
        const version = eq(url, "updated_at");
        if (!existing || (version && existing.updated_at !== version)) return Response.json([]);
        const row: WorldRow = { ...existing, value: body.value, updated_at: body.updated_at };
        worldRows.set(id, row);
        return Response.json([row]);
      }
    }

    if (table === "guestbook_signers") {
      if (signerError) {
        return Response.json({ code: signerError.code, message: signerError.message }, { status: signerError.status });
      }
      const ipHash = eq(url, "ip_hash") ?? body?.ip_hash;
      const existing = ipHash ? signerRows.get(ipHash) : undefined;
      if (method === "GET") {
        const cutoff = lt(url, "updated_at");
        if (cutoff) {
          const cutoffMs = Date.parse(cutoff);
          const limit = Number(url.searchParams.get("limit")) || Infinity;
          const stale = [...signerRows.values()]
            .filter(row => Date.parse(row.updated_at) < cutoffMs)
            .slice(0, limit)
            .map(row => ({ ip_hash: row.ip_hash }));
          return Response.json(stale);
        }
        return Response.json(existing ? [existing] : []);
      }
      if (method === "POST") {
        if (existing) return Response.json({ code: "23505", message: "duplicate key" }, { status: 409 });
        const row: SignerRow = {
          ip_hash: body.ip_hash,
          signed_at: body.signed_at,
          updated_at: body.updated_at,
        };
        signerRows.set(row.ip_hash, row);
        return Response.json([row], { status: 201 });
      }
      if (method === "PATCH") {
        const version = eq(url, "updated_at");
        if (!existing || (version && existing.updated_at !== version)) return Response.json([]);
        const row: SignerRow = {
          ip_hash: existing.ip_hash,
          signed_at: body.signed_at,
          updated_at: body.updated_at,
        };
        signerRows.set(row.ip_hash, row);
        return Response.json([row]);
      }
      if (method === "DELETE") {
        const cutoff = lt(url, "updated_at");
        if (cutoff) {
          const cutoffMs = Date.parse(cutoff);
          const inParam = url.searchParams.get("ip_hash");
          const allowed = inParam?.startsWith("in.(") && inParam.endsWith(")")
            ? new Set(inParam.slice(4, -1).split(",").map(s => s.replace(/^"|"$/g, "")))
            : null;
          for (const [hash, row] of signerRows) {
            if (Date.parse(row.updated_at) < cutoffMs && (!allowed || allowed.has(hash))) {
              signerRows.delete(hash);
            }
          }
          return Response.json([]);
        }
        const version = eq(url, "updated_at");
        if (!existing || (version && existing.updated_at !== version)) return Response.json([]);
        signerRows.delete(existing.ip_hash);
        return Response.json([existing]);
      }
    }

    throw new Error(`Unexpected fetch: ${method} ${url.href}`);
  };

  try {
    process.env = {
      ...savedEnv,
      SUPABASE_URL: "https://guestbook-budget.supabase.test",
      SUPABASE_SERVICE_ROLE_KEY: "test-service-role-key",
      GUESTBOOK_IP_SALT: "salt-one",
    };

    const ip = "198.51.100.42";
    const otherIp = "198.51.100.99";
    const headers = new Headers({ "x-real-ip": ip });
    const saltedHash = guestbookVisitor(headers);
    expect(saltedHash).toMatch(/^[0-9a-f]{64}$/);
    expect(saltedHash).not.toContain(ip);
    expect(guestbookVisitor(headers, { GUESTBOOK_IP_SALT: "salt-two" })).not.toBe(saltedHash);

    const putGuestbook = (value: unknown, version: string | null, callerIp = ip) => {
      const request = new Request("http://localhost/api/state/guestbook/entries", {
        method: "PUT",
        headers: { "content-type": "application/json", "x-real-ip": callerIp },
        body: JSON.stringify({ value, version }),
      });
      return PUT(request, { params: Promise.resolve({ namespace: "guestbook", key: "entries" }) });
    };
    const nextBook = (
      current: { value: { entries: Record<string, unknown>[]; totalSigned: number } | null },
      message: string,
    ) => {
      const entries = current.value?.entries ?? [];
      return {
        entries: [{ id: randomUUID(), authorId: randomUUID(), name: "Pip", message, timestamp: now }, ...entries].slice(0, 40),
        totalSigned: (current.value?.totalSigned ?? 0) + 1,
      };
    };

    // 1st signature succeeds and stores a salted hash in guestbook_signers.
    const first = await putGuestbook(nextBook({ value: null }, "First"), null);
    expect(first.status).toBe(200);
    let state = await first.json();
    expect(state.storage).toBe("supabase");
    expect([...signerRows.keys()]).toEqual([saltedHash]);
    expect(signerRows.get(saltedHash)?.signed_at).toHaveLength(1);

    // Immediate retry hits the shared 15s cooldown (429 with retry-after).
    const cooling = await putGuestbook(nextBook(state, "Too soon"), state.version);
    expect(cooling.status).toBe(429);
    expect(Number(cooling.headers.get("retry-after"))).toBe(15);

    // Stale versions (wrong timestamp or null) still return 409 even while on cooldown.
    const staleVersion = await putGuestbook(nextBook(state, "Stale"), "2027-01-01T00:00:00.000Z");
    expect(staleVersion.status).toBe(409);
    const staleCreate = await putGuestbook(nextBook({ value: null }, "Stale create"), null);
    expect(staleCreate.status).toBe(409);

    // Replayed save still returns 200 with the unchanged version even while on cooldown.
    const replay = await putGuestbook(state.value, state.version);
    expect(replay.status).toBe(200);
    expect(await replay.json()).toMatchObject({ version: state.version, storage: "supabase" });
    expect(signerRows.get(saltedHash)?.signed_at).toHaveLength(1);

    // A mid-flight world_state CAS conflict returns 409 and releases the shared claim.
    now += SIGN_COOLDOWN_MS;
    failNextWorldUpdate = true;
    const lostRace = await putGuestbook(nextBook(state, "Lost race"), state.version);
    expect(lostRace.status).toBe(409);
    expect(signerRows.get(saltedHash)?.signed_at).toHaveLength(1);

    // Retrying immediately after the 409 succeeds because the budget was released.
    const second = await putGuestbook(nextBook(state, "Second"), state.version);
    expect(second.status).toBe(200);
    state = await second.json();
    expect(signerRows.get(saltedHash)?.signed_at).toHaveLength(2);

    // 3rd signature after cooldown succeeds; 4th hits the 10-minute page budget.
    now += SIGN_COOLDOWN_MS;
    const third = await putGuestbook(nextBook(state, "Third"), state.version);
    expect(third.status).toBe(200);
    state = await third.json();
    expect(signerRows.get(saltedHash)?.signed_at).toHaveLength(3);

    now += SIGN_COOLDOWN_MS;
    const overBudget = await putGuestbook(nextBook(state, "Fourth"), state.version);
    expect(overBudget.status).toBe(429);
    expect(Number(overBudget.headers.get("retry-after"))).toBe((GUESTBOOK_WINDOW_MS - 3 * SIGN_COOLDOWN_MS) / 1000);

    // A different address is unaffected and shares the same table.
    const other = await putGuestbook(nextBook(state, "Other guest"), state.version, otherIp);
    expect(other.status).toBe(200);
    state = await other.json();

    // Two separate API instances racing for the same IP share one budget via CAS.
    const supabase = getSupabaseAdmin();
    expect(supabase).not.toBeNull();
    const raceHash = guestbookVisitor(new Headers({ "x-real-ip": "198.51.100.77" }));
    const [instA, instB] = await Promise.all([
      claimGuestbookSignature(supabase, raceHash, new GuestbookSigners(), () => now),
      claimGuestbookSignature(supabase, raceHash, new GuestbookSigners(), () => now),
    ]);
    const results = [instA, instB];
    expect(results.filter(r => typeof r === "object" && r !== null)).toHaveLength(1);
    expect(results.filter(r => typeof r === "number")).toHaveLength(1);

    // Once the 10-minute window expires, the first address can sign again.
    now += GUESTBOOK_WINDOW_MS;
    const refreshed = await putGuestbook(nextBook(state, "After window"), state.version);
    expect(refreshed.status).toBe(200);
    state = await refreshed.json();

    // Unexpected storage errors fail closed with 500.
    now += SIGN_COOLDOWN_MS;
    signerError = { status: 500, code: "XX000", message: "db unavailable" };
    expect((await putGuestbook(nextBook(state, "During outage"), state.version)).status).toBe(500);

    // Missing table (before schema.sql is applied) falls back to in-memory without 500.
    signerError = { status: 404, code: "PGRST205", message: "Could not find the table" };
    expect((await putGuestbook(nextBook(state, "Pre-migration"), state.version, "198.51.100.88")).status).toBe(200);
  } finally {
    process.env = savedEnv;
    globalThis.fetch = originalFetch;
    Date.now = originalNow;
    getSupabaseAdmin();
  }
});

test("a far-future stored page does not hold its author back", () => {
  const now = Date.now();
  const entry = { id: "new", authorId: "alice", name: "Alice", message: "Hello", timestamp: now };
  const poisoned = { id: "old", authorId: "alice", name: "Alice", message: "Earlier", timestamp: 9e15 };
  expect(guestbookSigningError(entry, [poisoned])).toBeUndefined();
  expect(guestbookSigningError(entry, [{ ...poisoned, message: "Hello" }])).toBeUndefined();
  expect(guestbookSigningError(entry, [{ ...poisoned, timestamp: now - 1000 }])).toMatch(/Please wait/);
});

test("shared counters only advance by one from the stored count", async ({ request }) => {
  const proto = await request.put("/api/state/constructor/stats", { data: { value: "any", version: null } });
  expect(proto.status()).toBe(404);
  const { version } = await (await request.get(`/api/state/${SCRATCH}/stats`)).json();
  const plain = await request.put(`/api/state/${SCRATCH}/stats`, { data: { value: "any", version } });
  expect(plain.status()).toBe(200);
  for (const [namespace, field] of [["cafe-cat", "totalPets"], ["bar-counter", "totalServed"]]) {
    const url = `/api/state/${namespace}/stats`;
    const state = await (await request.get(url)).json();
    const count: number = state.value?.[field] ?? 0;
    for (const forged of [0, count, count + 2, Number.MAX_SAFE_INTEGER]) {
      expect((await request.put(url, { data: { value: { [field]: forged }, version: state.version } })).status()).toBe(400);
    }
    const next = await request.put(url, { data: { value: { [field]: count + 1 }, version: state.version } });
    expect(next.status()).toBe(200);
    expect((await next.json()).value).toEqual({ [field]: count + 1 });
  }
});

test("narrow guestbook keeps a draft across pages and closes from the masthead", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 568 });
  await page.routeWebSocket("**/parties/**", () => {});
  await page.goto("/?open=guestbook");
  const book = page.getByRole("dialog", { name: "Tavern Guestbook" });
  await expect(book.getByRole("heading", { name: "Guestbook" })).toBeVisible();
  const write = book.getByRole("button", { name: "Sign & Draw" });
  await write.click();
  const note = book.getByLabel("Your note");
  await note.fill("A snowy evening");
  await book.getByRole("button", { name: "‹ Guestbook" }).click();
  await write.click();
  await expect(note).toHaveValue("A snowy evening");
  await expect.poll(() => book.evaluate(el => el.scrollWidth - el.clientWidth)).toBe(0);
  await book.getByRole("button", { name: "Close", exact: true }).click();
  await expect(book).toBeHidden();
});

async function openBook(page: Page, url: string, note: string, failFirst = false) {
  await page.routeWebSocket("**/parties/**", () => {});
  await page.route("**/api/state/guestbook/entries", async route => {
    if (failFirst && route.request().method() === "PUT") {
      failFirst = false;
      return route.fulfill({ status: 503 });
    }
    await route.fulfill({ response: await route.fetch({ url }) });
  });
  await page.goto("/?open=guestbook");
  await page.getByLabel("Your note").fill(note);
  const sign = page.getByRole("button", { name: "Sign Guestbook", exact: true });
  await expect(sign).toBeEnabled({ timeout: 20_000 });
  return sign;
}

test("two guests signing the same empty book retain both entries", async ({ page, browser, baseURL, request }) => {
  test.setTimeout(90_000);
  const url = new URL("/api/state/" + SCRATCH + "/" + randomUUID(), baseURL).href;
  const second = await browser.newPage({ viewport });
  try {
    const buttons = await Promise.all([
      openBook(page, url, "From Jun"), openBook(second, url, "From Pip"),
    ]);
    await Promise.all(buttons.map(button => button.click()));
    await expect.poll(async () => (await (await request.get(url)).json()).value?.totalSigned).toBe(2);
    const { value } = await (await request.get(url)).json();
    expect(value.entries.map((entry: { message: string }) => entry.message).sort()).toEqual(["From Jun", "From Pip"]);
  } finally {
    await second.close();
  }
});

test("a conflicting signature by the same guest cannot replay a duplicate note", async ({ page, baseURL, request }) => {
  const url = new URL("/api/state/" + SCRATCH + "/" + randomUUID(), baseURL).href;
  const sign = await openBook(page, url, "From Maple");
  await page.route("**/api/state/guestbook/entries", async route => {
    const { value } = route.request().postDataJSON();
    value.entries[0].id = "earlier-signature";
    value.entries[0].timestamp -= 30_000;
    expect((await request.put(url, { data: { value, version: null } })).ok()).toBe(true);
    await route.fallback();
  }, { times: 1 });
  await sign.click();
  await expect(page.getByRole("alert").filter({ hasText: "draft" })).toBeVisible();
  await expect(page.getByLabel("Your note")).toHaveValue("From Maple");
  expect((await (await request.get(url)).json()).value.totalSigned).toBe(1);
});

test("a failed first signature keeps the draft and retries exactly once", async ({ page, baseURL, request }) => {
  const url = new URL("/api/state/" + SCRATCH + "/" + randomUUID(), baseURL).href;
  const sign = await openBook(page, url, "Still here", true);
  await sign.click();
  await expect(page.getByRole("alert").filter({ hasText: "draft" })).toBeVisible();
  await expect(page.getByLabel("Your note")).toHaveValue("Still here");
  await sign.click();
  await expect(page.getByRole("status").filter({ hasText: "Signed in" })).toBeVisible();
  const { value } = await (await request.get(url)).json();
  expect(value.totalSigned).toBe(1);
  expect(value.entries).toHaveLength(1);
  await page.reload();
  await page.getByLabel("Your note").fill("Still here");
  await page.getByRole("button", { name: "Sign Guestbook", exact: true }).click();
  await expect(page.getByRole("alert").filter({ hasText: /Please wait|already left/ })).toBeVisible();
  expect((await (await request.get(url)).json()).value.totalSigned).toBe(1);
});

test("remote pets during a slow load share one trailing refresh", async ({ page }) => {
  let connection: WebSocketRoute;
  await page.routeWebSocket("**/parties/cozy-room-server/**", socket => { connection = socket; });
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  let reads = 0;
  await page.route("**/api/state/cafe-cat/stats", async route => {
    reads++;
    if (reads === 1) await gate;
    await route.fulfill({ json: { value: { totalPets: reads }, version: null } });
  });
  await page.goto("/?open=cafe-cat", { waitUntil: "domcontentloaded" });
  try {
    await expect.poll(() => !!connection && reads, { timeout: 20_000 }).toBe(1);
    for (const style of ["head-pat", "ear-scritch", "chin-rub"]) {
      connection.send(JSON.stringify({
        type: "ns_event", namespace: "cafe-cat", event: "pet", payload: { style },
        senderId: "jun", timestamp: Date.now(),
      }));
    }
    await expect(page.getByRole("status").filter({ hasText: "curls up tighter" })).toBeVisible();
  } finally {
    release();
  }
  await expect(page.getByRole("button", { name: /Gentle Head Pat/ })).toBeEnabled({ timeout: 20_000 });
  await expect(page.locator('[data-overlay="cafe-cat"]')).toContainText("2 pets all-time");
  expect(reads).toBe(2);
});

test("concurrent pets replay increments against the winning version", async ({ page, browser, baseURL, request }) => {
  test.setTimeout(90_000);
  const url = new URL("/api/state/" + SCRATCH + "/" + randomUUID(), baseURL).href;
  const second = await browser.newPage({ viewport });
  try {
    const buttons = await Promise.all([page, second].map(async guest => {
      await guest.routeWebSocket("**/parties/**", () => {});
      await guest.route("**/api/state/cafe-cat/stats", async route => {
        await route.fulfill({ response: await route.fetch({ url }) });
      });
      await guest.goto("/?open=cafe-cat");
      const button = guest.getByRole("button", { name: /Gentle Head Pat/ });
      await expect(button).toBeEnabled({ timeout: 20_000 });
      return button;
    }));
    await Promise.all(buttons.map(button => button.click()));
    await expect.poll(async () => (await (await request.get(url)).json()).value?.totalPets).toBe(2);
  } finally {
    await second.close();
  }
});
