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
  leaseMs: num("IA_LEASE_MS", 180_000), // a running job whose worker vanished is re-queued after this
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
  const app = JSON.parse(readFileSync(path.join(siteDir, "app.json"), "utf8")) as AppConfig;
  const instructions = readFileSync(path.join(siteDir, "APP.md"), "utf8");
  return { app, instructions };
}

export function matchRoute(app: AppConfig, method: string, pathname: string): RouteConfig | null {
  for (const r of app.routes) {
    const [m, p] = r.match.split(/\s+/, 2);
    if (m !== "*" && m.toUpperCase() !== method) continue;
    if (p.endsWith("*") ? pathname.startsWith(p.slice(0, -1)) : pathname === p) return r;
  }
  return null;
}
