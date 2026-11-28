import assert from "node:assert/strict";
import { test } from "node:test";
import { type AppConfig, validateApp } from "../src/config.ts";
import { guestbook, type MockScript, parseRequest } from "../src/engine/mock.ts";
import { sanitizeResponse } from "../src/worker.ts";
import { post, stack } from "./helpers.ts";

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

test("cache is coherent with state: a write invalidates reads that depended on it", async () => {
  const s = await stack();
  try {
    const before = await (await fetch(s.base + "/api/entries")).json();
    assert.equal(before.entries.length, 0);
    assert.equal((await fetch(s.base + "/api/entries")).headers.get("x-ia-path"), "cache");
    assert.equal((await post(s.base, "/api/entries", { name: "Ann", message: "hi" })).status, 201);
    const after = await fetch(s.base + "/api/entries");
    assert.notEqual(after.headers.get("x-ia-path"), "cache");
    assert.equal((await after.json()).entries[0].name, "Ann");
  } finally {
    await s.close();
  }
});

test("stale_ok routes keep their cached copy across writes", async () => {
  const s = await stack();
  try {
    await fetch(s.base + "/api/summary"); // reads stats; route is stale_ok in site/app.json
    await post(s.base, "/api/entries", { name: "Ann", message: "hi" });
    assert.equal((await fetch(s.base + "/api/summary")).headers.get("x-ia-path"), "cache");
  } finally {
    await s.close();
  }
});

test("a successful write sets the cache-bypass cookie, a rejected one does not", async () => {
  const s = await stack();
  try {
    const ok = await post(s.base, "/api/entries", { name: "Ann", message: "hi" });
    assert.match(ok.headers.get("set-cookie") ?? "", /^ia_fresh=1; Max-Age=20/);
    const bad = await post(s.base, "/api/entries", { name: "", message: "" });
    assert.equal(bad.status, 422);
    assert.equal(bad.headers.get("set-cookie"), null);
    assert.equal((await fetch(s.base + "/api/entries")).headers.get("set-cookie"), null);
  } finally {
    await s.close();
  }
});

test("agent cookies and the bypass cookie are both sent", async () => {
  const script: MockScript = async () => ({
    status: 200, content_type: "text/plain", body: "ok", cache: "none", headers: { "set-cookie": "session=abc; HttpOnly" },
  });
  const s = await stack({ script });
  try {
    const r = await post(s.base, "/api/login", {});
    assert.deepEqual(r.headers.getSetCookie(), ["session=abc; HttpOnly", "ia_fresh=1; Max-Age=20; Path=/; HttpOnly; SameSite=Lax"]);
  } finally {
    await s.close();
  }
});

test("a reader never joins a job that started before a write it already saw", async () => {
  const script: MockScript = async (p) => {
    if (parseRequest(p.message).method === "GET") await sleep(300);
    return guestbook(p);
  };
  const s = await stack({ script });
  try {
    const early = fetch(s.base + "/api/entries"); // in flight, reading the empty state
    await sleep(50);
    assert.equal((await post(s.base, "/api/entries", { name: "Ann", message: "hi" })).status, 201);
    const late = await fetch(s.base + "/api/entries");
    assert.equal((await late.json()).entries.length, 1);
    await early;
  } finally {
    await s.close();
  }
});

test("per-route max_turns reaches the engine; profiles don't fragment on it", async () => {
  const s = await stack();
  try {
    await fetch(s.base + "/api/entries");
    assert.equal(s.engine.lastLimits?.maxTurns, 6);
    await fetch(s.base + "/api/nope");
    assert.equal(s.engine.lastLimits?.maxTurns, 8);
    const app = (s.worker as unknown as { app: AppConfig }).app;
    const a = s.worker.profileFor("http", app.routes[0]);
    const b = s.worker.profileFor("http", null);
    assert.equal(a.key, b.key);
  } finally {
    await s.close();
  }
});

test("app.json validation names every problem", () => {
  assert.deepEqual(validateApp({ name: "x", model: "m", ops_model: "m", effort: "low", ops_effort: "low", max_turns: 8, routes: [], egress: [] }), []);
  const p = validateApp({
    name: "", model: "m", ops_model: "m", effort: "fast", ops_effort: "low", max_turns: 8,
    routes: [{ match: "GET api", max_turns: 20 }], egress: [{ host: "https://x.com/" }],
  } as unknown as AppConfig);
  assert.equal(p.length, 5, p.join("\n"));
});

test("oversized agent responses are rejected", () => {
  assert.throws(() => sanitizeResponse({ status: 200, content_type: "text/plain", body: "x".repeat(1024 * 1024 + 1) }), /1 MB/);
});

test("jobs of a dead worker are re-queued at once; live workers keep theirs", async () => {
  const { tempDb } = await import("./helpers.ts");
  const { claim, enqueue, recoverOrphans, renewLeases } = await import("../src/queue.ts");
  const { db, cleanup } = tempDb();
  const a = enqueue(db, { kind: "http", priority: 5, client: "c", route: "r", request: {} });
  const b = enqueue(db, { kind: "http", priority: 5, client: "c", route: "r", request: {} });
  claim(db, "worker-999999-dead", 30_000); // no such pid
  claim(db, `worker-${process.pid}-alive`, 30_000);
  assert.equal(recoverOrphans(db, "worker-1-me", 3), 1);
  const state = (id: string) => (db.prepare("SELECT state FROM jobs WHERE id = ?").get(id) as { state: string }).state;
  assert.equal(state(a.id), "queued");
  assert.equal(state(b.id), "running");
  renewLeases(db, `worker-${process.pid}-alive`, 60_000);
  const lease = (db.prepare("SELECT lease_until FROM jobs WHERE id = ?").get(b.id) as { lease_until: number }).lease_until;
  assert.ok(lease > Date.now() + 50_000);
  cleanup();
});
