import { expect, test } from "@playwright/test";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import path from "node:path";
import { DELETE, PUT } from "../src/app/api/state/[namespace]/[key]/route";
import { SESSION_COOKIE, encryptSession } from "../src/app/api/auth/github/session";
import {
  MAX_KEYS_PER_NAMESPACE, RESERVED_STATE_KEYS, getMemoryState, setMemoryState,
} from "../src/core/supabase-server";

const SESSION_SECRET = "test-world-state-session-secret-0123456789abcdef";

function put(namespace: string, key: string, value: unknown, version: string | null = null, ip = "203.0.113.1") {
  const request = new Request(`http://localhost/api/state/${namespace}/${key}`, {
    method: "PUT",
    headers: { "content-type": "application/json", "x-real-ip": ip },
    body: JSON.stringify({ value, version }),
  });
  return PUT(request, { params: Promise.resolve({ namespace, key }) });
}

function del(namespace: string, key: string, headers: Record<string, string> = {}) {
  const request = new Request(`http://localhost/api/state/${namespace}/${key}`, { method: "DELETE", headers });
  return DELETE(request, { params: Promise.resolve({ namespace, key }) });
}

function ownerCookie(login: string) {
  const session = { accessToken: "ghu_test_token_value_1234567890", user: { login, avatarUrl: "" }, issuedAt: Date.now() };
  return `${SESSION_COOKIE}=${encryptSession(session, SESSION_SECRET)}`;
}

function fillWithJunk(namespace: string) {
  const now = new Date().toISOString();
  const keys = Array.from({ length: MAX_KEYS_PER_NAMESPACE }, (_, i) => "junk" + i);
  for (const key of keys) expect(setMemoryState(namespace, key, "x".repeat(16_000), now)).toBe(true);
  return () => {
    const expired = new Date(0).toISOString();
    for (const key of keys) setMemoryState(namespace, key, 0, expired);
  };
}

test("junk keys cannot lock out the reserved guestbook and counters", async () => {
  const cleanups = ["guestbook", "cafe-cat", "bar-counter"].map(fillWithJunk);
  try {
    expect((await put("guestbook", "junk-over", 1)).status).toBe(507);
    const page = { id: randomUUID(), authorId: randomUUID(), name: "Pip", message: "Hi", timestamp: Date.now() };
    const book = await put("guestbook", "entries", { entries: [page], totalSigned: 1 });
    expect(book.status).toBe(200);
    const { value: stored, version } = await book.json();
    const next = { ...page, id: randomUUID(), authorId: randomUUID(), message: "Again" };
    const signed = await put("guestbook", "entries", { entries: [next, ...stored.entries], totalSigned: 2 }, version, "203.0.113.2");
    expect(signed.status).toBe(200);

    let pets = await put("cafe-cat", "stats", { totalPets: 1 });
    expect(pets.status).toBe(200);
    pets = await put("cafe-cat", "stats", { totalPets: 2 }, (await pets.json()).version);
    expect(pets.status).toBe(200);
    expect((await put("bar-counter", "stats", { totalServed: 1 })).status).toBe(200);
  } finally {
    for (const cleanup of cleanups) cleanup();
    const expired = new Date(0).toISOString();
    for (const [namespace, keys] of Object.entries(RESERVED_STATE_KEYS)) {
      for (const key of keys) setMemoryState(namespace, key, 0, expired);
    }
  }
});

test("the Supabase trigger never blocks updates and reserves the same keys", () => {
  const schema = readFileSync(path.join(__dirname, "../supabase/schema.sql"), "utf8");
  const reserved = schema.match(/world_state_reserved\(ns text, k text\)[\s\S]*?select \(ns, k\) in \((.*)\);/);
  expect(reserved).not.toBeNull();
  const pairs = [...reserved![1].matchAll(/\('([^']+)', '([^']+)'\)/g)].map(([, ns, key]) => `${ns}/${key}`);
  const expected = Object.entries(RESERVED_STATE_KEYS).flatMap(([ns, keys]) => keys.map(key => `${ns}/${key}`));
  expect(pairs.sort()).toEqual(expected.sort());
  const trigger = schema.slice(schema.indexOf("function public.enforce_world_state_quota()"));
  expect(trigger).toMatch(/if tg_op = 'UPDATE' and new\.namespace = old\.namespace and new\.key = old\.key then\s+return new;/);
  expect(trigger).toMatch(/if public\.world_state_reserved\(new\.namespace, new\.key\) then\s+return new;/);
  expect(schema).toMatch(/create table if not exists public\.guestbook_signers\s*\([\s\S]*ip_hash text primary key check \(ip_hash ~ '\^\[0-9a-f\]\{64\}\$'\)/);
  expect(schema).toMatch(/alter table public\.guestbook_signers enable row level security;/);
});

test("only the repository owner can delete a key to reclaim namespace space", async () => {
  const saved = {
    GITHUB_APP_CLIENT_ID: process.env.GITHUB_APP_CLIENT_ID,
    GITHUB_APP_CLIENT_SECRET: process.env.GITHUB_APP_CLIENT_SECRET,
    SESSION_SECRET: process.env.SESSION_SECRET,
  };
  process.env.GITHUB_APP_CLIENT_ID = "Iv1.testclientid";
  process.env.GITHUB_APP_CLIENT_SECRET = "test-client-secret";
  process.env.SESSION_SECRET = SESSION_SECRET;
  const cleanup = fillWithJunk("record-player");
  try {
    expect((await put("record-player", "fresh", 1)).status).toBe(507);
    expect((await del("record-player", "junk0")).status).toBe(401);
    expect((await del("record-player", "junk0", { cookie: ownerCookie("octocat") })).status).toBe(403);
    const crossSite = { cookie: ownerCookie("eambutu"), "sec-fetch-site": "cross-site" };
    expect((await del("record-player", "junk0", crossSite)).status).toBe(403);
    expect(getMemoryState("record-player", "junk0")).not.toBeNull();

    const removed = await del("record-player", "junk0", { cookie: ownerCookie("eambutu") });
    expect(removed.status).toBe(200);
    expect(await removed.json()).toEqual({ deleted: true, storage: "memory" });
    expect(getMemoryState("record-player", "junk0")).toBeNull();
    expect((await put("record-player", "fresh", 1)).status).toBe(200);
  } finally {
    cleanup();
    setMemoryState("record-player", "fresh", 0, new Date(0).toISOString());
    for (const [key, value] of Object.entries(saved)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
});
