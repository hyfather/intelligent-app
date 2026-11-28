import { z } from "zod";
import type { AppConfig, Config } from "./config.ts";
import { type DB, event, getKnobs, type Knobs, setKnob } from "./db.ts";
import { metrics } from "./metrics.ts";
import { newId } from "./queue.ts";
import { type KvTxn, StateError } from "./state.ts";
import type { JobRow } from "./types.ts";

// The only things the agent can do. Claude Code's built-in tools (Bash, Read,
// Write, WebFetch, ...) are switched off, so these functions are the sandbox:
// state goes through a transaction, egress through an allowlist, operational
// changes through bounded knobs, and new code through a review queue.

export interface ToolContext {
  db: DB;
  cfg: Config;
  app: AppConfig;
  job: JobRow;
  kv: KvTxn;
  knobDefaults: Knobs;
}

export interface ToolDef {
  name: string;
  description: string;
  shape: z.ZodRawShape;
  run: (args: any, ctx: ToolContext) => Promise<unknown>;
}

const ns = z.string().describe("Namespace, e.g. 'entries'. Lowercase letters, digits, _ . -");
const key = z.string().describe("Key within the namespace (1-256 chars). Use time-sortable keys for lists.");

const stateGet: ToolDef = {
  name: "state_get",
  description: "Read one JSON document from the app database. Returns null if missing.",
  shape: { ns, key },
  run: async (a, c) => ({ value: c.kv.get(a.ns, a.key) }),
};

const stateList: ToolDef = {
  name: "state_list",
  description:
    "List documents in a namespace in key order (reverse=true for descending). Page with 'after' set to the last key you got.",
  shape: {
    ns,
    prefix: z.string().optional(),
    after: z.string().optional(),
    limit: z.number().int().min(1).max(200).optional(),
    reverse: z.boolean().optional(),
  },
  run: async (a, c) => ({ items: c.kv.list(a.ns, a) }),
};

const statePut: ToolDef = {
  name: "state_put",
  description:
    "Write a JSON document. Writes are applied atomically only if this request finishes successfully (status < 500).",
  shape: { ns, key, value: z.any().describe("Any JSON value") },
  run: async (a, c) => {
    c.kv.put(a.ns, a.key, a.value);
    return { ok: true };
  },
};

const stateDelete: ToolDef = {
  name: "state_delete",
  description: "Delete a document (applied with the rest of this request's writes).",
  shape: { ns, key },
  run: async (a, c) => {
    c.kv.delete(a.ns, a.key);
    return { ok: true };
  },
};

const httpFetch: ToolDef = {
  name: "http_fetch",
  description:
    "Call a third-party HTTP API. Only hosts in the app's egress allowlist are reachable; credentials are added for you. Response body is truncated to 20 KB.",
  shape: {
    url: z.string().url(),
    method: z.enum(["GET", "POST", "PUT", "PATCH", "DELETE"]).optional(),
    headers: z.record(z.string(), z.string()).optional(),
    body: z.string().max(32_000).optional(),
  },
  run: async (a, c) => {
    const url = new URL(a.url);
    const rule = c.app.egress.find((e) => e.host === url.hostname);
    if (url.protocol !== "https:" || !rule) return { error: `host not allowed: ${url.hostname}` };
    const headers: Record<string, string> = { ...(a.headers ?? {}) };
    if (rule.auth_env && process.env[rule.auth_env]) {
      headers[rule.auth_header ?? "authorization"] = process.env[rule.auth_env]!;
    }
    const res = await fetch(url, {
      method: a.method ?? "GET",
      headers,
      body: a.body,
      redirect: "manual", // a redirect could leave the allowlist
      signal: AbortSignal.timeout(15_000),
    });
    const text = await res.text();
    event(c.db, "info", "egress", { job: c.job.id, host: url.hostname, status: res.status });
    return { status: res.status, content_type: res.headers.get("content-type"), body: text.slice(0, 20_000) };
  },
};

const escalate: ToolDef = {
  name: "escalate",
  description:
    "Hand an edge case to a human via the support portal (email/webhook). Use for things you must not decide alone: refunds, legal, abuse reports, anything ambiguous with real-world consequences.",
  shape: {
    severity: z.enum(["low", "normal", "high", "page"]),
    subject: z.string().max(200),
    body: z.string().max(4000),
  },
  run: async (a, c) => {
    const r = c.db
      .prepare("INSERT INTO escalations (at, severity, subject, body, job_id) VALUES (?, ?, ?, ?, ?) RETURNING id")
      .get(Date.now(), a.severity, a.subject, a.body, c.job.id) as { id: number };
    if (c.cfg.supportWebhookUrl) {
      try {
        const res = await fetch(c.cfg.supportWebhookUrl, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ id: r.id, ...a, job_id: c.job.id, app: c.app.name }),
          signal: AbortSignal.timeout(10_000),
        });
        if (res.ok) c.db.prepare("UPDATE escalations SET delivered = 1 WHERE id = ?").run(r.id);
      } catch {
        // stays undelivered; visible in `npm run ia -- escalations`
      }
    }
    return { ticket: r.id };
  },
};

const proposeHandler: ToolDef = {
  name: "propose_handler",
  description: `Propose plain JavaScript that answers a route without calling the model, for routes whose logic is fully mechanical (e.g. listing stored records). A human reviews it, then it runs in shadow mode next to you before it serves traffic. The code must define:
function handle(req, state) { ... return { status, content_type, body, cache, cache_ttl_s }; }
req has the same shape as the request you receive. state mirrors your state tools, synchronously and with the same return values: state.get(ns,key) -> {value}, state.list(ns,{prefix,after,limit,reverse}) -> {items:[{key,value}]}, state.put(ns,key,value) -> {ok}, state.delete(ns,key) -> {ok}. No imports, no network, no async, must finish in ${50} ms. Propose at most once per route.`,
  shape: {
    route: z.string().describe('e.g. "GET /api/entries"'),
    code: z.string().max(20_000),
    rationale: z.string().max(1000),
  },
  run: async (a, c) => {
    if (!/^(GET|HEAD|POST|PUT|PATCH|DELETE|\*) \/\S*$/.test(a.route)) return { error: "route must look like 'GET /path' or 'GET /prefix*'" };
    const open = c.db
      .prepare("SELECT id FROM handlers WHERE route = ? AND state IN ('proposed','shadow','active')")
      .get(a.route) as { id: string } | undefined;
    if (open) return { error: `route already has handler ${open.id}` };
    const id = newId().slice(0, 12);
    c.db
      .prepare("INSERT INTO handlers (id, route, code, rationale, state, job_id, created_at) VALUES (?, ?, ?, ?, 'proposed', ?, ?)")
      .run(id, a.route, a.code, a.rationale, c.job.id, Date.now());
    event(c.db, "info", "handler.proposed", { id, route: a.route });
    return { id, state: "proposed" };
  },
};

// ---------- ops-only ----------

const metricsTool: ToolDef = {
  name: "metrics",
  description: "Queue depth, latency percentiles, error rate, model cost and warm-start ratio over a window.",
  shape: { window_s: z.number().int().min(60).max(86_400).optional() },
  run: async (a, c) => metrics(c.db, a.window_s ?? 300),
};

const recentErrors: ToolDef = {
  name: "recent_errors",
  description: "The most recent failed jobs and warning/error events.",
  shape: { limit: z.number().int().min(1).max(50).optional() },
  run: async (a, c) => {
    const limit = a.limit ?? 20;
    const jobs = c.db
      .prepare("SELECT id, route, error, attempts, finished_at FROM jobs WHERE state = 'failed' ORDER BY finished_at DESC LIMIT ?")
      .all(limit);
    const events = c.db
      .prepare("SELECT at, level, kind, data FROM events WHERE level != 'info' ORDER BY id DESC LIMIT ?")
      .all(limit);
    return { jobs, events };
  },
};

const KNOB_RULES: Record<keyof Knobs, (v: unknown, c: ToolContext) => string | null> = {
  concurrency: (v, c) =>
    Number.isInteger(v) && (v as number) >= 1 && (v as number) <= c.cfg.maxConcurrency ? null : `integer 1..${c.cfg.maxConcurrency}`,
  shed_load: (v) => (typeof v === "boolean" ? null : "boolean"),
  sync_wait_ms: (v) => (Number.isInteger(v) && (v as number) >= 1000 && (v as number) <= 60_000 ? null : "integer 1000..60000"),
  cache_floor_s: (v) => (Number.isInteger(v) && (v as number) >= 0 && (v as number) <= 600 ? null : "integer 0..600"),
};

const setKnobTool: ToolDef = {
  name: "set_knob",
  description: `Change a runtime setting (takes effect within seconds, no restart):
- concurrency: Claude Code processes running in parallel (bounded by the instance's memory)
- shed_load: true = new uncached work gets 503 so nginx serves stale copies; use only when the queue is far behind
- sync_wait_ms: how long the gateway holds a request open before answering 202 + job id
- cache_floor_s: minimum cache lifetime for shareable GET responses while under load (0 = off)
Explain why in 'reason'.`,
  shape: {
    name: z.enum(["concurrency", "shed_load", "sync_wait_ms", "cache_floor_s"]),
    value: z.any(),
    reason: z.string().max(500),
  },
  run: async (a, c) => {
    const err = KNOB_RULES[a.name as keyof Knobs](a.value, c);
    if (err) return { error: `${a.name} must be ${err}` };
    const before = getKnobs(c.db, c.knobDefaults)[a.name as keyof Knobs];
    setKnob(c.db, a.name, a.value, `ops:${c.job.id}`);
    event(c.db, "warn", "knob.changed", { name: a.name, from: before, to: a.value, reason: a.reason, job: c.job.id });
    return { ok: true, from: before, to: a.value };
  },
};

export function toolsFor(kind: "http" | "ops", cfg: Config, app: AppConfig): ToolDef[] {
  if (kind === "ops") return [metricsTool, recentErrors, setKnobTool, escalate, stateGet, stateList];
  const t = [stateGet, stateList, statePut, stateDelete, escalate];
  if (app.egress.length) t.push(httpFetch); // only offered when the app allows a host
  if (cfg.handlersEnabled) t.push(proposeHandler);
  return t;
}

// Shared wrapper: every tool returns JSON text; errors become tool errors the model can read.
export async function runTool(def: ToolDef, args: unknown, ctx: ToolContext): Promise<{ text: string; isError: boolean }> {
  try {
    const parsed = z.object(def.shape).parse(args);
    const out = await def.run(parsed, ctx);
    const isError = typeof out === "object" && out !== null && "error" in out;
    return { text: JSON.stringify(out), isError };
  } catch (e) {
    const msg = e instanceof StateError || e instanceof z.ZodError ? e.message : `tool failed: ${(e as Error).message}`;
    return { text: JSON.stringify({ error: msg }), isError: true };
  }
}
