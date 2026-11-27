// Tick step 4. Usage:
//   npm run loop:apply -- <run>            apply decisions/<run>.json (written by the model) and commit
//   npm run loop:apply -- <run> --no-model apply a batch that needs no judgment
//   npm run loop:apply -- --heartbeat      empty tick: refresh status.json only
import { promises as fs } from "node:fs";
import path from "node:path";
import { loadPrivateKey } from "../../shared/sign";
import { applyTick, EMPTY_DECISIONS, heartbeat, type Decisions } from "./lib/apply";
import type { Batch } from "./lib/batch";
import { dropStore, outputFilterOn, viewsStore } from "./lib/config";
import { commitRun } from "./lib/git";
import { loadSecret } from "./lib/leak";
import { loadKnobs } from "./lib/policy";
import { State } from "./lib/state";

const startedAt = Date.now();
const keyB64 = process.env.VIEWS_SIGNING_KEY;
if (!keyB64) throw new Error("VIEWS_SIGNING_KEY is not set");
const key = loadPrivateKey(keyB64);
const state = new State();

if (process.argv.includes("--heartbeat")) {
  await heartbeat({ state, views: viewsStore(), key, now: new Date() });
  console.log(JSON.stringify({ heartbeat: true }));
  process.exit(0);
}

const run = Number(process.argv[2]);
if (!Number.isInteger(run)) throw new Error("usage: apply <run> [--no-model]");
const batch: Batch = JSON.parse(await fs.readFile(path.join(state.workDir(), `batch-${run}.json`), "utf8"));
let decisions: Decisions;
if (process.argv.includes("--no-model")) {
  if (batch.needs_model) throw new Error("this batch needs model decisions");
  decisions = EMPTY_DECISIONS(run);
  const g = await state.global();
  decisions.high_alert = { on: g.high_alert.on, reason: g.high_alert.reason };
} else {
  // The model writes its decisions to .work first; apply copies the checked version into decisions/.
  decisions = JSON.parse(await fs.readFile(path.join(state.workDir(), `decisions-${run}.json`), "utf8"));
}

const secret = loadSecret();
const res = await applyTick(batch, decisions, {
  state,
  drop: dropStore(),
  views: viewsStore(),
  key,
  knobs: await loadKnobs(state.dir),
  secret,
  outputFilter: outputFilterOn(),
  now: new Date(),
  startedAt,
});

const s = res.summary;
const msg =
  `run ${run}: ${s.joins} joins, ${s.mazes} mazes, ${s.doors_judged} doors, ${s.attempts_judged} attempts, ` +
  `${s.quarantined} quarantined, ${s.deferred} deferred, ${s.rejected_decisions} rejected` +
  (s.high_alert ? " [high alert]" : "") +
  (res.leaks ? ` [LEAK x${res.leaks}]` : "");
const pushed = commitRun(state.dir, msg, secret, process.env.LOOP_NO_PUSH !== "1");
console.log(JSON.stringify({ run, committed: pushed, rejected: res.rejected, unhandled: res.unhandled, leaks: res.leaks }));
