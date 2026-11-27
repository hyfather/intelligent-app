// Tick step 1. Usage: npm run loop:sweep
// Prints one line of JSON: { run, needs_model, counts, batch_file }. Exit 0 always unless broken.
import path from "node:path";
import { dropStore } from "./lib/config";
import { loadKnobs } from "./lib/policy";
import { State, writeJson } from "./lib/state";
import { sweep } from "./lib/sweep";
import { lookupAccount, recentPosts } from "./lib/x";

const state = new State();
const knobs = await loadKnobs(state.dir);
const now = new Date();
const batch = await sweep({
  drop: dropStore(),
  state,
  knobs,
  now,
  x: process.env.X_BEARER_TOKEN ? { lookupAccount, recentPosts } : null,
});
const file = path.join(state.workDir(), `batch-${batch.run}.json`);
await writeJson(file, batch);
const counts = Object.fromEntries(Object.entries(batch.items).map(([k, v]) => [k, v.length]));
console.log(
  JSON.stringify({
    run: batch.run,
    needs_model: batch.needs_model,
    empty: Object.values(counts).every((n) => n === 0) && batch.quarantined.length === 0,
    counts,
    quarantined: batch.quarantined.length,
    deferred: batch.deferred.length,
    batch_file: file,
  }),
);
