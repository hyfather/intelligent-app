import { mkdtempSync, rmSync } from "node:fs";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import { type Config, config } from "../src/config.ts";
import { type DB, openDb } from "../src/db.ts";
import { MockEngine, type MockScript, guestbook } from "../src/engine/mock.ts";
import { createGateway } from "../src/gateway.ts";
import { Worker } from "../src/worker.ts";

export function tempDb(): { db: DB; dir: string; cleanup: () => void } {
  const dir = mkdtempSync(path.join(os.tmpdir(), "ia-test-"));
  const db = openDb(dir);
  return { db, dir, cleanup: () => (db.close(), rmSync(dir, { recursive: true, force: true })) };
}

export interface Stack {
  base: string;
  db: DB;
  cfg: Config;
  engine: MockEngine;
  worker: Worker;
  close: () => Promise<void>;
}

export async function stack(opts: { script?: MockScript; delayMs?: number; cfg?: Partial<Config>; noWorker?: boolean } = {}): Promise<Stack> {
  const t = tempDb();
  const cfg: Config = { ...config, dataDir: t.dir, engine: "mock", pollMs: 5, opsIntervalS: 0, concurrency: 4, ...opts.cfg };
  const engine = new MockEngine(opts.script ?? guestbook, opts.delayMs ?? 0);
  const worker = new Worker(t.db, cfg, engine);
  if (!opts.noWorker) worker.start();
  const gw = createGateway({ db: t.db, cfg });
  await new Promise<void>((r) => gw.server.listen(0, "127.0.0.1", r));
  const port = (gw.server.address() as AddressInfo).port;
  return {
    base: `http://127.0.0.1:${port}`,
    db: t.db,
    cfg,
    engine,
    worker,
    close: async () => {
      gw.server.closeAllConnections();
      await gw.close();
      if (!opts.noWorker) await worker.stop(1000);
      t.cleanup();
    },
  };
}

export async function post(base: string, p: string, body: unknown, headers: Record<string, string> = {}) {
  return fetch(base + p, { method: "POST", headers: { "content-type": "application/json", ...headers }, body: JSON.stringify(body) });
}
