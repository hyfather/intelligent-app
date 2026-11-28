import assert from "node:assert/strict";
import { test } from "node:test";
import { config } from "../src/config.ts";
import { knobDefaults, setKnob } from "../src/db.ts";
import { claim, complete, enqueue, recoverExpired } from "../src/queue.ts";
import { KvTxn } from "../src/state.ts";
import { runTool, toolsFor } from "../src/tools.ts";
import { sanitizeResponse } from "../src/worker.ts";
import { tempDb } from "./helpers.ts";

test("state: writes are invisible until commit, then versioned", () => {
  const { db, cleanup } = tempDb();
  const a = new KvTxn(db);
  a.put("notes", "k1", { n: 1 });
  assert.deepEqual(a.get("notes", "k1"), { n: 1 }); // read-your-writes
  assert.equal(new KvTxn(db).get("notes", "k1"), null);
  assert.equal(a.commit(), null);
  assert.deepEqual(new KvTxn(db).get("notes", "k1"), { n: 1 });
  cleanup();
});

test("state: a concurrent change to something read is a conflict", () => {
  const { db, cleanup } = tempDb();
  const seed = new KvTxn(db);
  seed.put("stats", "count", 0);
  seed.commit();
  const a = new KvTxn(db);
  const b = new KvTxn(db);
  a.put("stats", "count", (a.get("stats", "count") as number) + 1);
  b.put("stats", "count", (b.get("stats", "count") as number) + 1);
  assert.equal(a.commit(), null);
  assert.equal(b.commit(), "stats/count");
  assert.equal(new KvTxn(db).get("stats", "count"), 1);
  cleanup();
});

test("state: list merges pending writes and pages in both directions", () => {
  const { db, cleanup } = tempDb();
  const s = new KvTxn(db);
  for (const k of ["a", "b", "c", "d"]) s.put("x", k, k);
  s.commit();
  const t = new KvTxn(db);
  t.delete("x", "b");
  t.put("x", "e", "e");
  assert.deepEqual(t.list("x").map((i) => i.key), ["a", "c", "d", "e"]);
  assert.deepEqual(t.list("x", { reverse: true, limit: 2 }).map((i) => i.key), ["e", "d"]);
  assert.deepEqual(t.list("x", { reverse: true, after: "d" }).map((i) => i.key), ["c", "a"]);
  assert.deepEqual(t.list("x", { after: "a", limit: 2 }).map((i) => i.key), ["c", "d"]);
  cleanup();
});

test("state: read-only transactions and bad names are refused", () => {
  const { db, cleanup } = tempDb();
  assert.throws(() => new KvTxn(db, true).put("x", "k", 1), /read-only/);
  assert.throws(() => new KvTxn(db).get("Bad NS", "k"), /namespace/);
  cleanup();
});

test("queue: priority order, coalescing, idempotency", () => {
  const { db, cleanup } = tempDb();
  const low = enqueue(db, { kind: "http", priority: 9, client: "c", route: "r", request: {} });
  const high = enqueue(db, { kind: "http", priority: 1, client: "c", route: "r", request: {} });
  const c1 = enqueue(db, { kind: "http", priority: 5, client: "c", route: "r", request: {}, coalesceKey: "k" });
  const c2 = enqueue(db, { kind: "http", priority: 5, client: "c", route: "r", request: {}, coalesceKey: "k" });
  assert.equal(c2.id, c1.id);
  assert.equal(c2.reused, true);
  const i1 = enqueue(db, { kind: "http", priority: 5, client: "c", route: "r", request: {}, idemKey: "i" });
  const i2 = enqueue(db, { kind: "http", priority: 5, client: "c", route: "r", request: {}, idemKey: "i" });
  assert.equal(i2.id, i1.id);
  assert.equal(claim(db, "w", 1000)!.id, high.id);
  assert.equal(claim(db, "w", 1000)!.id, c1.id);
  assert.equal(claim(db, "w", 1000)!.id, i1.id);
  assert.equal(claim(db, "w", 1000)!.id, low.id);
  assert.equal(claim(db, "w", 1000), null);
  cleanup();
});

test("queue: a job is coalesced only while in flight", () => {
  const { db, cleanup } = tempDb();
  const a = enqueue(db, { kind: "http", priority: 5, client: "c", route: "r", request: {}, coalesceKey: "k" });
  claim(db, "w", 1000);
  complete(db, a.id, { status: 200, content_type: "text/plain", body: "", cache: "none" }, null);
  const b = enqueue(db, { kind: "http", priority: 5, client: "c", route: "r", request: {}, coalesceKey: "k" });
  assert.notEqual(b.id, a.id);
  cleanup();
});

test("queue: expired leases are re-queued, then given up on", () => {
  const { db, cleanup } = tempDb();
  const { id } = enqueue(db, { kind: "http", priority: 5, client: "c", route: "r", request: {} });
  claim(db, "w", -1); // lease already expired: the worker "died"
  assert.equal(recoverExpired(db, 2), 1);
  assert.equal(claim(db, "w", -1)!.id, id);
  recoverExpired(db, 2);
  const row = db.prepare("SELECT state, response FROM jobs WHERE id = ?").get(id) as { state: string; response: string };
  assert.equal(row.state, "failed");
  assert.equal(JSON.parse(row.response).status, 503);
  cleanup();
});

test("responses: only safe headers survive, invalid output is rejected", () => {
  const r = sanitizeResponse({
    status: 200,
    content_type: "text/html",
    body: "ok",
    cache: "public",
    cache_ttl_s: 999_999,
    headers: { "x-ok": "1", "access-control-allow-origin": "*", "set-cookie": "a=b", "x-evil": "a\r\nb: c" },
  });
  assert.deepEqual(r.headers, { "x-ok": "1", "set-cookie": "a=b" });
  assert.equal(r.cache_ttl_s, 86_400);
  assert.throws(() => sanitizeResponse({ status: 200 }));
  assert.throws(() => sanitizeResponse({ status: 42, body: "" }));
});

test("tools: knobs are bounded, egress is allowlisted, ops state is read-only", async () => {
  const { db, cleanup } = tempDb();
  const cfg = { ...config, maxConcurrency: 8 };
  const app = { name: "t", model: "m", effort: "low" as const, max_turns: 4, ops_model: "m", ops_effort: "low" as const, routes: [], egress: [{ host: "api.example.com" }] };
  const job = { id: "j" } as never;
  const ops = toolsFor("ops", cfg, app);
  const opsCtx = { db, cfg, app, job, kv: new KvTxn(db, true), knobDefaults: knobDefaults(cfg) };
  const setKnob_ = ops.find((t) => t.name === "set_knob")!;
  assert.equal((await runTool(setKnob_, { name: "concurrency", value: 99, reason: "x" }, opsCtx)).isError, true);
  assert.equal((await runTool(setKnob_, { name: "concurrency", value: 6, reason: "queue growing" }, opsCtx)).isError, false);
  assert.equal(ops.some((t) => t.name === "state_put"), false);

  const http = toolsFor("http", cfg, app);
  const ctx = { ...opsCtx, kv: new KvTxn(db) };
  const fetchTool = http.find((t) => t.name === "http_fetch")!;
  const denied = await runTool(fetchTool, { url: "https://evil.example.net/x" }, ctx);
  assert.match(denied.text, /host not allowed/);
  const bad = await runTool(http.find((t) => t.name === "state_put")!, { ns: "BAD NS", key: "k", value: 1 }, ctx);
  assert.equal(bad.isError, true);
  assert.equal(toolsFor("http", cfg, { ...app, egress: [] }).some((t) => t.name === "http_fetch"), false);
  setKnob(db, "shed_load", false, "test");
  cleanup();
});
