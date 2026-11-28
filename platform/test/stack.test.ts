import assert from "node:assert/strict";
import { test } from "node:test";
import { setKnob } from "../src/db.ts";
import { EngineError } from "../src/engine/claude.ts";
import { guestbook, type MockScript, parseRequest } from "../src/engine/mock.ts";
import { post, stack } from "./helpers.ts";

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

test("end to end: write, read, cache hit", async () => {
  const s = await stack();
  try {
    const w = await post(s.base, "/api/entries", { name: "Ada", message: "hello" });
    assert.equal(w.status, 201);
    assert.equal(w.headers.get("x-ia-path"), "agent");
    assert.equal(w.headers.get("cache-control"), "no-store");

    const r1 = await fetch(s.base + "/api/entries");
    assert.equal(r1.status, 200);
    assert.match(r1.headers.get("cache-control")!, /^public, max-age=5/);
    assert.equal((await r1.json()).entries[0].name, "Ada");

    const calls = s.engine.calls;
    const r2 = await fetch(s.base + "/api/entries");
    assert.equal(r2.headers.get("x-ia-path"), "cache");
    assert.equal(s.engine.calls, calls);
  } finally {
    await s.close();
  }
});

test("identical concurrent GETs on a shared route run the agent once", async () => {
  const s = await stack({ delayMs: 150 });
  try {
    const res = await Promise.all(Array.from({ length: 20 }, () => fetch(s.base + "/api/summary")));
    assert.ok(res.every((r) => r.status === 200));
    assert.equal(s.engine.calls, 1);
    assert.equal(res.filter((r) => r.headers.get("x-ia-path") === "coalesced").length, 19);
  } finally {
    await s.close();
  }
});

test("slow jobs answer 202 and the result is fetched by polling", async () => {
  const s = await stack({ delayMs: 300 });
  try {
    const r = await post(s.base, "/api/entries", { name: "Bo", message: "hi" }, { prefer: "respond-async" });
    assert.equal(r.status, 202);
    const { poll } = await r.json();
    assert.equal(r.headers.get("location"), poll);
    const done = await fetch(s.base + poll + "?wait=5");
    assert.equal(done.status, 201);
    assert.equal((await done.json()).entry.name, "Bo");

    const timed = await post(s.base, "/api/entries", { name: "Cy", message: "hi" }, { prefer: "wait=0" });
    assert.equal(timed.status, 202);
  } finally {
    await s.close();
  }
});

test("idempotency key: a retried POST does not write twice", async () => {
  const s = await stack();
  try {
    const a = await post(s.base, "/api/entries", { name: "Di", message: "once" }, { "idempotency-key": "abc" });
    const b = await post(s.base, "/api/entries", { name: "Di", message: "once" }, { "idempotency-key": "abc" });
    assert.equal(a.headers.get("x-ia-job"), b.headers.get("x-ia-job"));
    assert.equal(s.engine.calls, 1);
  } finally {
    await s.close();
  }
});

test("backpressure: per-client cap gives 429, shed_load gives 503, oversize body 413", async () => {
  const s = await stack({ noWorker: true, cfg: { maxQueuedPerClient: 2, syncWaitMs: 1000 } });
  try {
    const opts = { prefer: "respond-async" };
    assert.equal((await post(s.base, "/api/entries", { n: 1 }, opts)).status, 202);
    assert.equal((await post(s.base, "/api/entries", { n: 2 }, opts)).status, 202);
    assert.equal((await post(s.base, "/api/entries", { n: 3 }, opts)).status, 429);

    setKnob(s.db, "shed_load", true, "test");
    const shed = await fetch(s.base + "/api/other");
    assert.equal(shed.status, 503);
    assert.equal(shed.headers.get("retry-after"), "10");
    setKnob(s.db, "shed_load", false, "test");

    const big = await fetch(s.base + "/api/entries", { method: "POST", body: "x".repeat(s.cfg.maxBodyBytes + 1) });
    assert.equal(big.status, 413);
  } finally {
    await s.close();
  }
});

test("failures: timeout is 504, agent error 502, bad output 502, retryable errors retry", async () => {
  let flaky = 0;
  const script: MockScript = async (p) => {
    const req = parseRequest(p.message);
    if (req.path === "/api/slow") await sleep(1000);
    if (req.path === "/api/boom") throw new EngineError("model said no", false);
    if (req.path === "/api/garbage") return { hello: "world" };
    if (req.path === "/api/flaky" && flaky++ === 0) throw new EngineError("connection reset", true);
    return guestbook(p);
  };
  const s = await stack({ script, cfg: { jobTimeoutMs: 200 } });
  try {
    assert.equal((await fetch(s.base + "/api/slow")).status, 504);
    assert.equal((await fetch(s.base + "/api/boom")).status, 502);
    assert.equal((await fetch(s.base + "/api/garbage")).status, 502);
    const f = await fetch(s.base + "/api/flaky");
    assert.equal(f.status, 404); // second attempt reached the app's 404
    assert.equal(flaky, 2);
  } finally {
    await s.close();
  }
});

test("writes from a failed run are never committed", async () => {
  const script: MockScript = async (p) => {
    await p.call("state_put", { ns: "x", key: "k", value: 1 });
    return { status: 500, content_type: "application/json", body: "{}", cache: "none" };
  };
  const s = await stack({ script });
  try {
    assert.equal((await fetch(s.base + "/api/any")).status, 500);
    assert.equal(s.db.prepare("SELECT COUNT(*) AS n FROM kv").get()!.n, 0);
  } finally {
    await s.close();
  }
});

test("a write conflict re-runs the job on fresh state", async () => {
  let runs = 0;
  const script: MockScript = async (p) => {
    runs++;
    const n = (await p.call("state_get", { ns: "c", key: "n" })).value ?? 0;
    if (runs === 1) {
      // Another request commits in between this run's read and its commit.
      const { KvTxn } = await import("../src/state.ts");
      const other = new KvTxn(db);
      other.put("c", "n", 100);
      other.commit();
    }
    await p.call("state_put", { ns: "c", key: "n", value: n + 1 });
    return { status: 200, content_type: "application/json", body: JSON.stringify({ n: n + 1 }), cache: "none" };
  };
  const s = await stack({ script });
  const db = s.db;
  try {
    const r = await post(s.base, "/api/inc", {});
    assert.deepEqual(await r.json(), { n: 101 });
    assert.equal(runs, 2);
  } finally {
    await s.close();
  }
});

test("compiled handlers: shadow records agreement, active serves without the agent", async () => {
  const s = await stack();
  try {
    await post(s.base, "/api/entries", { name: "Ed", message: "first" });
    const code = `function handle(req, state) {
      var r = state.list("entries", { reverse: true, limit: 20 });
      var entries = r.items.map(function (i) { return { id: i.key, name: i.value.name, message: i.value.message, created_at: i.value.created_at }; });
      return { status: 200, content_type: "application/json", body: JSON.stringify({ entries: entries, next: entries.length === 20 ? entries[19].id : null }), cache: "public", cache_ttl_s: 5 };
    }`;
    s.db.prepare("INSERT INTO handlers (id, route, code, state, created_at) VALUES ('h1', 'GET /api/entries', ?, 'shadow', 0)").run(code);
    await sleep(2100); // gateway refreshes handlers every 2 s
    assert.equal((await fetch(s.base + "/api/entries")).headers.get("x-ia-path"), "agent");
    await sleep(100);
    const h = s.db.prepare("SELECT shadow_match, shadow_mismatch FROM handlers WHERE id = 'h1'").get() as Record<string, number>;
    assert.deepEqual({ ...h }, { shadow_match: 1, shadow_mismatch: 0 });

    s.db.prepare("UPDATE handlers SET state = 'active' WHERE id = 'h1'").run();
    s.db.exec("DELETE FROM cache");
    await sleep(2100);
    const calls = s.engine.calls;
    const r = await fetch(s.base + "/api/entries");
    assert.equal(r.headers.get("x-ia-path"), "handler");
    assert.equal((await r.json()).entries[0].name, "Ed");
    assert.equal(s.engine.calls, calls);

    // A broken handler falls back to the agent instead of failing the request.
    s.db.prepare("UPDATE handlers SET code = 'function handle() { while (true) {} }', id = 'h2' WHERE id = 'h1'").run();
    s.db.exec("DELETE FROM cache");
    await sleep(2100);
    const fb = await fetch(s.base + "/api/entries");
    assert.equal(fb.status, 200);
    assert.equal(fb.headers.get("x-ia-path"), "agent");
  } finally {
    await s.close();
  }
});

test("ops check runs with read-only state and logs its verdict", async () => {
  const s = await stack();
  try {
    s.worker.scheduleOps();
    await sleep(200);
    const e = s.db.prepare("SELECT kind, data FROM events WHERE kind = 'ops.check'").get() as { data: string };
    assert.equal(JSON.parse(e.data).healthy, true);
  } finally {
    await s.close();
  }
});
