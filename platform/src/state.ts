import { type DB, epochs, tx } from "./db.ts";

// The app's state: namespaced JSON documents with a version per key.
//
// Each job (agent run or compiled handler) gets a KvTxn. Reads go to the DB
// and remember the version they saw; writes are buffered. On success the job
// commits everything in one SQLite transaction, after checking that nothing it
// read has changed since (optimistic concurrency). A failed or timed-out agent
// run therefore never leaves half-written state, and two concurrent requests
// that both increment a counter can't both win: the loser is re-run.

const NS_RE = /^[a-z0-9_.-]{1,64}$/;
const MAX_KEY = 256;
const MAX_VALUE_BYTES = 64 * 1024;
const id = (ns: string, key: string) => `${ns}\u0000${key}`;

export class StateError extends Error {}

function check(ns: string, key?: string): void {
  if (!NS_RE.test(ns)) throw new StateError(`namespace must match ${NS_RE}`);
  if (key !== undefined && (key.length === 0 || key.length > MAX_KEY)) throw new StateError(`key must be 1..${MAX_KEY} chars`);
}

export class KvTxn {
  private writes = new Map<string, { ns: string; key: string; value: string | null }>();
  private reads = new Map<string, { ns: string; key: string; version: number }>();
  private seen = new Map<string, number>(); // namespace -> epoch when this txn first read it
  private db: DB;
  readonly readOnly: boolean;

  constructor(db: DB, readOnly = false) {
    this.db = db;
    this.readOnly = readOnly;
  }

  private touch(ns: string): void {
    if (!this.seen.has(ns)) this.seen.set(ns, epochs(this.db, [ns])[ns]);
  }

  // What a cached copy of this run's response depends on.
  get deps(): Record<string, number> {
    return Object.fromEntries(this.seen);
  }

  get dirty(): boolean {
    return this.writes.size > 0;
  }

  pendingWrites(): { ns: string; key: string; value: unknown }[] {
    return [...this.writes.values()].map((w) => ({ ns: w.ns, key: w.key, value: w.value === null ? null : JSON.parse(w.value) }));
  }

  get(ns: string, key: string): unknown {
    check(ns, key);
    this.touch(ns);
    const w = this.writes.get(id(ns, key));
    if (w) return w.value === null ? null : JSON.parse(w.value);
    const row = this.db.prepare("SELECT value, version FROM kv WHERE ns = ? AND key = ?").get(ns, key) as
      | { value: string; version: number }
      | undefined;
    if (!this.reads.has(id(ns, key))) this.reads.set(id(ns, key), { ns, key, version: row?.version ?? 0 });
    return row ? JSON.parse(row.value) : null;
  }

  put(ns: string, key: string, value: unknown): void {
    check(ns, key);
    if (this.readOnly) throw new StateError("state is read-only here");
    if (value === undefined) throw new StateError("value is required (use delete to remove)");
    const json = JSON.stringify(value);
    if (Buffer.byteLength(json) > MAX_VALUE_BYTES) throw new StateError(`value over ${MAX_VALUE_BYTES} bytes`);
    this.writes.set(id(ns, key), { ns, key, value: json });
  }

  delete(ns: string, key: string): void {
    check(ns, key);
    if (this.readOnly) throw new StateError("state is read-only here");
    this.writes.set(id(ns, key), { ns, key, value: null });
  }

  // Keys in ascending order. Pass reverse for newest-first when keys are time-sortable.
  list(ns: string, opts: { prefix?: string; after?: string; limit?: number; reverse?: boolean } = {}) {
    check(ns);
    this.touch(ns);
    const limit = Math.min(Math.max(opts.limit ?? 50, 1), 200);
    const prefix = opts.prefix ?? "";
    const cmp = opts.reverse ? "<" : ">";
    const rows = this.db
      .prepare(
        `SELECT key, value FROM kv WHERE ns = ? AND key >= ? AND key < ? ${opts.after ? `AND key ${cmp} ?` : ""}
         ORDER BY key ${opts.reverse ? "DESC" : "ASC"} LIMIT ?`,
      )
      .all(...([ns, prefix, prefix + "￿", ...(opts.after ? [opts.after] : []), limit + this.writes.size] as string[])) as {
      key: string;
      value: string;
    }[];
    const merged = new Map<string, unknown>(rows.map((r) => [r.key, JSON.parse(r.value)]));
    for (const w of this.writes.values()) {
      if (w.ns !== ns || !w.key.startsWith(prefix)) continue;
      if (opts.after && (opts.reverse ? w.key >= opts.after : w.key <= opts.after)) continue;
      if (w.value === null) merged.delete(w.key);
      else merged.set(w.key, JSON.parse(w.value));
    }
    const keys = [...merged.keys()].sort();
    if (opts.reverse) keys.reverse();
    return keys.slice(0, limit).map((key) => ({ key, value: merged.get(key) }));
  }

  // Returns null on success, or the first key whose version moved under us.
  commit(): string | null {
    if (this.writes.size === 0) return null;
    return tx(this.db, () => {
      for (const r of this.reads.values()) {
        const row = this.db.prepare("SELECT version FROM kv WHERE ns = ? AND key = ?").get(r.ns, r.key) as
          | { version: number }
          | undefined;
        if ((row?.version ?? 0) !== r.version) return `${r.ns}/${r.key}`;
      }
      const now = Date.now();
      for (const ns of new Set([...this.writes.values()].map((w) => w.ns))) {
        this.db
          .prepare("INSERT INTO ns_epoch (ns, epoch) VALUES (?, 1) ON CONFLICT(ns) DO UPDATE SET epoch = epoch + 1")
          .run(ns);
      }
      for (const w of this.writes.values()) {
        if (w.value === null) this.db.prepare("DELETE FROM kv WHERE ns = ? AND key = ?").run(w.ns, w.key);
        else
          this.db
            .prepare(
              `INSERT INTO kv (ns, key, value, version, updated_at) VALUES (?, ?, ?, 1, ?)
               ON CONFLICT(ns, key) DO UPDATE SET value = excluded.value, version = kv.version + 1, updated_at = excluded.updated_at`,
            )
            .run(w.ns, w.key, w.value, now);
      }
      return null;
    });
  }
}
