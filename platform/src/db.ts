import { mkdirSync } from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";

// One SQLite file (WAL mode) is the queue, the app's state and the ops log.
// The gateway and the worker are separate processes that share it; WAL lets
// readers and the single writer proceed concurrently. A single EC2 box doing
// a few hundred jobs/minute is nowhere near SQLite's limits; the expensive
// part of every request is the model, not the database.

const SCHEMA = `
CREATE TABLE IF NOT EXISTS jobs (
  id            TEXT PRIMARY KEY,
  kind          TEXT NOT NULL,              -- http | ops
  state         TEXT NOT NULL,              -- queued | running | done | failed
  priority      INTEGER NOT NULL DEFAULT 5, -- lower runs first
  client        TEXT NOT NULL DEFAULT '',
  route         TEXT NOT NULL DEFAULT '',
  coalesce_key  TEXT,
  idem_key      TEXT,
  request       TEXT NOT NULL,
  response      TEXT,
  error         TEXT,
  attempts      INTEGER NOT NULL DEFAULT 0,
  worker        TEXT,
  lease_until   INTEGER,
  created_at    INTEGER NOT NULL,
  started_at    INTEGER,
  finished_at   INTEGER,
  model         TEXT,
  warm          INTEGER,
  turns         INTEGER,
  cost_usd      REAL,
  input_tokens  INTEGER,
  output_tokens INTEGER,
  cache_read_tokens INTEGER
);
CREATE INDEX IF NOT EXISTS jobs_claim ON jobs(state, priority, created_at);
CREATE INDEX IF NOT EXISTS jobs_coalesce ON jobs(coalesce_key, state);
CREATE INDEX IF NOT EXISTS jobs_idem ON jobs(idem_key);
CREATE INDEX IF NOT EXISTS jobs_client ON jobs(client, state);
CREATE INDEX IF NOT EXISTS jobs_finished ON jobs(finished_at);

CREATE TABLE IF NOT EXISTS kv (
  ns         TEXT NOT NULL,
  key        TEXT NOT NULL,
  value      TEXT NOT NULL,
  version    INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (ns, key)
);

CREATE TABLE IF NOT EXISTS cache (
  key        TEXT PRIMARY KEY,
  response   TEXT NOT NULL,
  expires_at INTEGER NOT NULL,
  deps       TEXT NOT NULL DEFAULT '{}'   -- {namespace: epoch} the response was computed from
);

-- Bumped on every committed write to a namespace; cached responses that read
-- an older epoch of a namespace are no longer served.
CREATE TABLE IF NOT EXISTS ns_epoch (
  ns    TEXT PRIMARY KEY,
  epoch INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS knobs (
  name       TEXT PRIMARY KEY,
  value      TEXT NOT NULL,
  updated_at INTEGER NOT NULL,
  updated_by TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS handlers (
  id              TEXT PRIMARY KEY,
  route           TEXT NOT NULL,           -- "GET /api/entries"
  code            TEXT NOT NULL,
  rationale       TEXT NOT NULL DEFAULT '',
  state           TEXT NOT NULL,           -- proposed | shadow | active | rejected
  job_id          TEXT,
  created_at      INTEGER NOT NULL,
  shadow_match    INTEGER NOT NULL DEFAULT 0,
  shadow_mismatch INTEGER NOT NULL DEFAULT 0,
  last_mismatch   TEXT
);

CREATE TABLE IF NOT EXISTS escalations (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  at         INTEGER NOT NULL,
  severity   TEXT NOT NULL,
  subject    TEXT NOT NULL,
  body       TEXT NOT NULL,
  job_id     TEXT,
  delivered  INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS events (
  id    INTEGER PRIMARY KEY AUTOINCREMENT,
  at    INTEGER NOT NULL,
  level TEXT NOT NULL,
  kind  TEXT NOT NULL,
  data  TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS events_at ON events(at);

CREATE TABLE IF NOT EXISTS heartbeats (
  name TEXT PRIMARY KEY,
  at   INTEGER NOT NULL,
  data TEXT NOT NULL
);
`;

export type DB = DatabaseSync;

export function openDb(dataDir: string): DB {
  mkdirSync(dataDir, { recursive: true });
  const db = new DatabaseSync(path.join(dataDir, "ia.sqlite"));
  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA synchronous = NORMAL;
    PRAGMA busy_timeout = 5000;
    PRAGMA foreign_keys = ON;
    PRAGMA temp_store = MEMORY;
  `);
  db.exec(SCHEMA);
  migrate(db);
  return db;
}

function migrate(db: DB): void {
  const cols = (db.prepare("PRAGMA table_info(cache)").all() as { name: string }[]).map((c) => c.name);
  if (!cols.includes("deps")) db.exec("ALTER TABLE cache ADD COLUMN deps TEXT NOT NULL DEFAULT '{}'");
}

export function epochs(db: DB, namespaces: string[]): Record<string, number> {
  const out: Record<string, number> = {};
  for (const ns of namespaces) {
    const r = db.prepare("SELECT epoch FROM ns_epoch WHERE ns = ?").get(ns) as { epoch: number } | undefined;
    out[ns] = r?.epoch ?? 0;
  }
  return out;
}

// Monotonic: changes whenever any namespace is written.
export function globalEpoch(db: DB): number {
  return (db.prepare("SELECT COALESCE(SUM(epoch), 0) AS e FROM ns_epoch").get() as { e: number }).e;
}

// BEGIN IMMEDIATE takes the write lock up front, so two processes never both
// read-then-write the same rows.
export function tx<T>(db: DB, fn: () => T): T {
  db.exec("BEGIN IMMEDIATE");
  try {
    const out = fn();
    db.exec("COMMIT");
    return out;
  } catch (e) {
    db.exec("ROLLBACK");
    throw e;
  }
}

export function event(db: DB, level: "info" | "warn" | "error", kind: string, data: unknown): void {
  db.prepare("INSERT INTO events (at, level, kind, data) VALUES (?, ?, ?, ?)").run(
    Date.now(),
    level,
    kind,
    JSON.stringify(data),
  );
}

export function heartbeat(db: DB, name: string, data: unknown): void {
  db.prepare(
    "INSERT INTO heartbeats (name, at, data) VALUES (?, ?, ?) ON CONFLICT(name) DO UPDATE SET at = excluded.at, data = excluded.data",
  ).run(name, Date.now(), JSON.stringify(data));
}

// ---------- knobs: runtime settings the ops agent (or an operator) may turn ----------

export interface Knobs {
  concurrency: number;
  shed_load: boolean; // new non-cached work gets 503 (nginx then serves stale copies)
  sync_wait_ms: number;
  cache_floor_s: number; // minimum TTL applied to shareable GETs while under load
}

export function knobDefaults(cfg: { concurrency: number; syncWaitMs: number }): Knobs {
  return { concurrency: cfg.concurrency, shed_load: false, sync_wait_ms: cfg.syncWaitMs, cache_floor_s: 0 };
}

export function getKnobs(db: DB, defaults: Knobs): Knobs {
  const rows = db.prepare("SELECT name, value FROM knobs").all() as { name: string; value: string }[];
  const out = { ...defaults } as Record<string, unknown>;
  for (const r of rows) if (r.name in out) out[r.name] = JSON.parse(r.value);
  return out as unknown as Knobs;
}

export function setKnob(db: DB, name: keyof Knobs, value: unknown, by: string): void {
  db.prepare(
    "INSERT INTO knobs (name, value, updated_at, updated_by) VALUES (?, ?, ?, ?) ON CONFLICT(name) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at, updated_by = excluded.updated_by",
  ).run(name, JSON.stringify(value), Date.now(), by);
}
