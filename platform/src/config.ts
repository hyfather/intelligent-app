import { readFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

// Every setting comes from the environment (systemd loads /etc/intelligent-app/env).
// The app's own behaviour (instructions, routes, egress allowlist) lives in site/.

const here = path.dirname(fileURLToPath(import.meta.url));
export const PLATFORM_DIR = path.resolve(here, "..");

const env = process.env;
const num = (name: string, def: number) => {
  const v = env[name];
  if (v === undefined || v === "") return def;
  const n = Number(v);
  if (!Number.isFinite(n)) throw new Error(`${name} must be a number, got ${v}`);
  return n;
};
const str = (name: string, def: string) => (env[name] === undefined || env[name] === "" ? def : env[name]!);
const bool = (name: string, def: boolean) => {
  const v = env[name];
  if (v === undefined || v === "") return def;
  return v === "1" || v === "true" || v === "on" || v === "yes";
};

// Claude Code processes are mostly idle (waiting on the API) and memory-bound,
// so the default pool size comes from RAM, not CPU.
function defaultConcurrency(): number {
  const mb = os.totalmem() / 1024 / 1024;
  return Math.max(1, Math.min(32, Math.floor((mb - 1024) / 400)));
}

export const config = {
  dataDir: str("IA_DATA_DIR", path.join(PLATFORM_DIR, ".data")),
  siteDir: str("IA_SITE_DIR", path.join(PLATFORM_DIR, "site")),

  // gateway (the "backend for frontend")
  host: str("IA_HOST", "127.0.0.1"),
  port: num("IA_PORT", 8080),
  maxBodyBytes: num("IA_MAX_BODY_BYTES", 64 * 1024),
  syncWaitMs: num("IA_SYNC_WAIT_MS", 25_000), // hold the HTTP request open this long, then 202
  maxQueue: num("IA_MAX_QUEUE", 500), // queued jobs before new work gets 503
  maxQueuedPerClient: num("IA_MAX_QUEUED_PER_CLIENT", 8), // fairness: one client can't fill the queue
  clientSalt: str("IA_CLIENT_SALT", "dev-salt"),
  passHeaders: str("IA_PASS_HEADERS", "content-type,accept,accept-language,user-agent")
    .split(",")
    .map((h) => h.trim().toLowerCase())
    .filter(Boolean),
  trustProxy: bool("IA_TRUST_PROXY", true), // nginx sets X-Real-IP

  // worker (the core agentic loop)
  engine: str("IA_ENGINE", "claude") as "claude" | "mock",
  concurrency: num("IA_CONCURRENCY", defaultConcurrency()),
  maxConcurrency: num("IA_MAX_CONCURRENCY", Math.max(1, defaultConcurrency() * 2)),
  // Pre-started Claude Code processes kept ready for the default request profile.
  // -1 = half the concurrency. 0 disables (every request pays process start-up).
  spares: num("IA_SPARES", -1),
  jobTimeoutMs: num("IA_JOB_TIMEOUT_MS", 120_000),
  // A running job's lease; the worker renews it every heartbeat (5 s), so it only
  // lapses when the worker is gone. Jobs of a dead worker are re-queued after this.
  leaseMs: num("IA_LEASE_MS", 30_000),
  maxAttempts: num("IA_MAX_ATTEMPTS", 2),
  pollMs: num("IA_POLL_MS", 25),
  opsIntervalS: num("IA_OPS_INTERVAL_S", 300), // 0 disables the operations agent
  maxBudgetUsdPerJob: num("IA_MAX_BUDGET_USD_PER_JOB", 0.5),
  claudeExecutable: env.IA_CLAUDE_EXECUTABLE || undefined,

  // integrations
  supportWebhookUrl: env.IA_SUPPORT_WEBHOOK_URL || "",
  handlersEnabled: bool("IA_HANDLERS", true),
  handlerTimeoutMs: num("IA_HANDLER_TIMEOUT_MS", 50),
};

export type Config = typeof config;

// ---------- site/app.json ----------

export interface RouteConfig {
  match: string; // "METHOD /path/prefix*" or "METHOD /exact"; METHOD may be *
  model?: string;
  effort?: "low" | "medium" | "high" | "xhigh" | "max";
  max_turns?: number;
  priority?: number; // lower runs first
  sync_wait_ms?: number;
  shared?: boolean; // response does not depend on who asks: coalesce identical requests across clients
  stale_ok?: boolean; // cache by TTL only, even if the state it read has changed since
  spares?: number; // warm processes for this route's own model/effort (the default profile always has some)
}

export interface AppConfig {
  name: string;
  model: string;
  effort: "low" | "medium" | "high" | "xhigh" | "max";
  max_turns: number;
  ops_model: string;
  ops_effort: "low" | "medium" | "high" | "xhigh" | "max";
  routes: RouteConfig[];
  egress: { host: string; auth_env?: string; auth_header?: string }[];
}

export function loadApp(siteDir = config.siteDir): { app: AppConfig; instructions: string } {
  const file = path.join(siteDir, "app.json");
  let app: AppConfig;
  try {
    app = JSON.parse(readFileSync(file, "utf8")) as AppConfig;
  } catch (e) {
    throw new Error(`${file}: ${(e as Error).message}`);
  }
  const problems = validateApp(app);
  if (problems.length) throw new Error(`${file} is invalid:\n  - ${problems.join("\n  - ")}`);
  const instructions = readFileSync(path.join(siteDir, "APP.md"), "utf8");
  if (!instructions.trim()) throw new Error(`${path.join(siteDir, "APP.md")} is empty`);
  return { app, instructions };
}

const EFFORTS = ["low", "medium", "high", "xhigh", "max"];

export function validateApp(app: AppConfig): string[] {
  const p: string[] = [];
  const isStr = (v: unknown) => typeof v === "string" && v.length > 0;
  if (!app || typeof app !== "object") return ["must be a JSON object"];
  if (!isStr(app.name)) p.push("name: required string");
  if (!isStr(app.model)) p.push("model: required string");
  if (!isStr(app.ops_model)) p.push("ops_model: required string");
  if (!EFFORTS.includes(app.effort)) p.push(`effort: one of ${EFFORTS.join(", ")}`);
  if (!EFFORTS.includes(app.ops_effort)) p.push(`ops_effort: one of ${EFFORTS.join(", ")}`);
  if (!Number.isInteger(app.max_turns) || app.max_turns < 1 || app.max_turns > 50) p.push("max_turns: integer 1..50");
  if (!Array.isArray(app.routes)) p.push("routes: required array");
  else
    app.routes.forEach((r, i) => {
      if (!/^(\*|GET|HEAD|POST|PUT|PATCH|DELETE|OPTIONS) \/\S*$/.test(r?.match ?? "")) p.push(`routes[${i}].match: "METHOD /path" or "METHOD /prefix*"`);
      if (r.effort !== undefined && !EFFORTS.includes(r.effort)) p.push(`routes[${i}].effort: one of ${EFFORTS.join(", ")}`);
      if (r.max_turns !== undefined && (!Number.isInteger(r.max_turns) || r.max_turns < 1 || r.max_turns > app.max_turns))
        p.push(`routes[${i}].max_turns: integer 1..max_turns (${app.max_turns})`);
      if (r.priority !== undefined && !Number.isInteger(r.priority)) p.push(`routes[${i}].priority: integer`);
      if (r.sync_wait_ms !== undefined && !(Number.isInteger(r.sync_wait_ms) && r.sync_wait_ms >= 0 && r.sync_wait_ms <= 60_000))
        p.push(`routes[${i}].sync_wait_ms: integer 0..60000`);
      if (r.spares !== undefined && !(Number.isInteger(r.spares) && r.spares >= 0 && r.spares <= 16)) p.push(`routes[${i}].spares: integer 0..16`);
    });
  if (!Array.isArray(app.egress)) p.push("egress: required array (may be empty)");
  else
    app.egress.forEach((e, i) => {
      if (!/^[a-z0-9.-]+$/.test(e?.host ?? "")) p.push(`egress[${i}].host: a hostname like api.example.com`);
    });
  return p;
}

export function matchRoute(app: AppConfig, method: string, pathname: string): RouteConfig | null {
  for (const r of app.routes) {
    const [m, p] = r.match.split(/\s+/, 2);
    if (m !== "*" && m.toUpperCase() !== method) continue;
    if (p.endsWith("*") ? pathname.startsWith(p.slice(0, -1)) : pathname === p) return r;
  }
  return null;
}
