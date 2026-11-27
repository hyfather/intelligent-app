// Usage: npm run loop:wait -- <run-started-at-iso>
// Sleeps until the next tick (30 s in high alert, else 60 s). Prints {continue:false} once the
// run has lasted ~55 minutes so the next hourly run can take over.
import { ALERT_TICK_S, TICK_S } from "./lib/config";
import { State } from "./lib/state";

const startedAt = Date.parse(process.argv[2] ?? "");
if (!Number.isFinite(startedAt)) throw new Error("usage: wait <run-started-at-iso>");
const g = await new State().global();
const interval = (g.high_alert.on ? ALERT_TICK_S : TICK_S) * 1000;
const last = g.last_tick_at ? Date.parse(g.last_tick_at) : 0;
const budgetMs = Number(process.env.LOOP_RUN_MINUTES ?? 55) * 60_000;
const now = Date.now();
if (now - startedAt > budgetMs) {
  console.log(JSON.stringify({ continue: false, reason: "run budget used", elapsed_s: Math.round((now - startedAt) / 1000) }));
  process.exit(0);
}
// Tick on a fixed cadence from the wall clock, not from when the last tick finished.
const next = Math.ceil((now + 1) / interval) * interval;
await new Promise((r) => setTimeout(r, Math.max(0, next - now)));
console.log(
  JSON.stringify({ continue: true, slept_ms: next - now, interval_s: interval / 1000, since_last_tick_s: last ? Math.round((Date.now() - last) / 1000) : null }),
);
