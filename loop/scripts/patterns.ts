// Tick step 2. Usage: npm run loop:patterns -- <run>
// Reads the batch's client metadata plus notable access records the Vercel app left in logs/,
// and writes a per-client summary for the model.
import { promises as fs } from "node:fs";
import path from "node:path";
import type { Batch } from "./lib/batch";
import { dropStore } from "./lib/config";
import { summarize, type AccessRecord } from "./lib/patterns";
import { loadKnobs } from "./lib/policy";
import { State, writeJson } from "./lib/state";

const run = Number(process.argv[2]);
if (!Number.isInteger(run)) throw new Error("usage: patterns <run>");
const state = new State();
const batch: Batch = JSON.parse(await fs.readFile(path.join(state.workDir(), `batch-${run}.json`), "utf8"));
const drop = dropStore();

const access: AccessRecord[] = [];
for (const entry of await drop.list("logs/")) {
  if (entry.size > 64 * 1024) {
    await drop.del(entry.path);
    continue;
  }
  const raw = await drop.get(entry.path);
  if (raw) {
    for (const line of raw.split("\n")) {
      try {
        const r = JSON.parse(line);
        if (r?.t === "access" && typeof r.client === "string" && /^[a-f0-9]{32}$/.test(r.client)) {
          access.push({
            t: "access", at: String(r.at), route: String(r.route).slice(0, 80), method: String(r.method).slice(0, 8),
            status: Number(r.status) || 0, player: typeof r.player === "string" ? r.player.slice(0, 24) : null, client: r.client,
          });
        }
      } catch {
        /* skip bad lines */
      }
    }
  }
  await drop.del(entry.path);
}

const summary = summarize(batch, await state.global(), await loadKnobs(state.dir), access, new Date());
const file = path.join(state.workDir(), `patterns-${run}.json`);
await writeJson(file, summary);
console.log(JSON.stringify({ run, signals: summary.signals, suggest_high_alert: summary.suggest_high_alert, file }));
