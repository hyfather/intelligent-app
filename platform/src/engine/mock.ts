import { runTool, type ToolContext } from "../tools.ts";
import type { NormalizedRequest } from "../types.ts";
import type { Engine, EngineResult, Profile, RunLimits } from "./types.ts";

// A stand-in for the model, for tests and for trying the stack without an API
// key (IA_ENGINE=mock). It calls the same tools through the same wrapper, so
// everything except the model itself is exercised: queue, state transactions,
// caching, coalescing, nginx, systemd.

export type MockCall = (name: string, args: unknown) => Promise<any>;
export type MockScript = (p: { profile: Profile; message: string; call: MockCall }) => Promise<unknown>;

export class MockEngine implements Engine {
  readonly name = "mock";
  calls = 0;
  lastLimits: RunLimits | undefined;
  private script: MockScript;
  private delayMs: number;

  constructor(script: MockScript = guestbook, delayMs = Number(process.env.IA_MOCK_DELAY_MS ?? 0)) {
    this.script = script;
    this.delayMs = delayMs;
  }

  async run(profile: Profile, message: string, ctx: ToolContext, signal: AbortSignal, limits?: RunLimits): Promise<EngineResult> {
    this.calls++;
    this.lastLimits = limits;
    const call: MockCall = async (name, args) => {
      const def = profile.tools.find((t) => t.name === name);
      if (!def) throw new Error(`tool not available: ${name}`);
      const r = await runTool(def, args, ctx);
      return JSON.parse(r.text);
    };
    if (this.delayMs) {
      await new Promise<void>((resolve, reject) => {
        const t = setTimeout(resolve, this.delayMs);
        signal.addEventListener("abort", () => (clearTimeout(t), reject(new Error("timed out"))), { once: true });
      });
    }
    const output = await this.script({ profile, message, call });
    return {
      output,
      stats: { model: "mock", warm: true, turns: 1, cost_usd: 0, input_tokens: 0, output_tokens: 0, cache_read_tokens: 0 },
    };
  }

  setSpares(): void {}
  async close(): Promise<void> {}
}

export function parseRequest(message: string): NormalizedRequest {
  return JSON.parse(message.replace(/^<request>\n/, "").replace(/\n<\/request>$/, ""));
}

const json = (status: number, body: unknown, cache: "public" | "private" | "none" = "none", ttl = 0) => ({
  status,
  content_type: "application/json",
  body: JSON.stringify(body),
  cache,
  cache_ttl_s: ttl,
});

// A mechanical version of site/APP.md (no moderation judgement, no prose summary).
export const guestbook: MockScript = async ({ profile, message, call }) => {
  if (profile.kind === "ops") return { healthy: true, summary: "mock ops check", actions: [] };
  const req = parseRequest(message);
  if (req.method === "GET" && req.path === "/api/entries") {
    const r = await call("state_list", { ns: "entries", reverse: true, limit: 20, ...(req.query.before ? { after: req.query.before } : {}) });
    const entries = r.items.map((i: { key: string; value: object }) => ({ id: i.key, ...i.value }));
    return json(200, { entries, next: entries.length === 20 ? entries[19].id : null }, "public", 5);
  }
  if (req.method === "POST" && req.path === "/api/entries") {
    let body: { name?: unknown; message?: unknown };
    try {
      body = JSON.parse(req.body ?? "");
    } catch {
      return json(400, { error: "Send JSON: {\"name\": ..., \"message\": ...}" });
    }
    const name = typeof body.name === "string" ? body.name.trim() : "";
    const msg = typeof body.message === "string" ? body.message.trim() : "";
    if (!name || name.length > 40 || !msg || msg.length > 500) return json(422, { error: "name 1-40 chars, message 1-500 chars" });
    if (/https?:\/\//i.test(msg)) return json(422, { error: "Links aren't allowed in the guestbook." });
    const id = `${req.received_at}_${req.request_id.slice(0, 8)}`;
    const entry = { name, message: msg, created_at: req.received_at };
    await call("state_put", { ns: "entries", key: id, value: entry });
    const count = (await call("state_get", { ns: "stats", key: "entries" })).value ?? 0;
    await call("state_put", { ns: "stats", key: "entries", value: count + 1 });
    return json(201, { entry: { id, ...entry } });
  }
  if (req.method === "GET" && req.path === "/api/summary") {
    const count = (await call("state_get", { ns: "stats", key: "entries" })).value ?? 0;
    return json(200, { summary: `The guestbook has ${count} entries. (Mock engine: no model summary.)` }, "public", 60);
  }
  return json(404, { error: "Not found" });
};
