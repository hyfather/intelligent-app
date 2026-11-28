import { cacheInvalidateAll } from "./cache.ts";
import { config } from "./config.ts";
import { event, getKnobs, knobDefaults, type Knobs, openDb, setKnob } from "./db.ts";
import { metrics } from "./metrics.ts";
import { enqueue, getJob } from "./queue.ts";

// Operator CLI: `npm run ia -- <command>` (on EC2: `sudo ia <command>`).

const db = openDb(config.dataDir);
const [cmd = "status", ...args] = process.argv.slice(2);
const out = (v: unknown) => console.log(typeof v === "string" ? v : JSON.stringify(v, null, 2));
const table = (rows: Record<string, unknown>[]) => (rows.length ? console.table(rows) : console.log("(none)"));

switch (cmd) {
  case "status":
    out({ knobs: getKnobs(db, knobDefaults(config)), ...metrics(db, Number(args[0] ?? 300)) });
    break;

  case "jobs":
    table(
      db
        .prepare(
          `SELECT id, kind, state, route, attempts, model, warm, turns, ROUND(cost_usd, 4) AS cost,
             (COALESCE(finished_at, strftime('%s','now')*1000) - created_at) AS ms, error
           FROM jobs ORDER BY created_at DESC LIMIT ?`,
        )
        .all(Number(args[0] ?? 20)) as Record<string, unknown>[],
    );
    break;

  case "job": {
    const j = getJob(db, args[0] ?? "");
    out(j ? { ...j, request: JSON.parse(j.request), response: j.response && JSON.parse(j.response) } : "not found");
    break;
  }

  case "knobs":
    out(getKnobs(db, knobDefaults(config)));
    break;

  case "knob": {
    const [name, raw] = args;
    const defaults = knobDefaults(config);
    if (!name || !(name in defaults) || raw === undefined) {
      out(`usage: knob <${Object.keys(defaults).join("|")}> <value>`);
      process.exit(1);
    }
    const value = JSON.parse(raw);
    setKnob(db, name as keyof Knobs, value, "operator");
    event(db, "warn", "knob.changed", { name, to: value, by: "operator" });
    out(getKnobs(db, defaults));
    break;
  }

  case "handlers":
    table(
      db
        .prepare("SELECT id, route, state, shadow_match AS match, shadow_mismatch AS mismatch, rationale FROM handlers ORDER BY created_at DESC")
        .all() as Record<string, unknown>[],
    );
    break;

  case "handler": {
    const h = db.prepare("SELECT * FROM handlers WHERE id = ?").get(args[0] ?? "") as Record<string, string> | undefined;
    if (!h) out("not found");
    else {
      console.log(`# ${h.id}  ${h.route}  [${h.state}]  match=${h.shadow_match} mismatch=${h.shadow_mismatch}\n# ${h.rationale}\n`);
      console.log(h.code);
      if (h.last_mismatch) out({ last_mismatch: JSON.parse(h.last_mismatch) });
    }
    break;
  }

  case "promote":
  case "reject": {
    const h = db.prepare("SELECT state FROM handlers WHERE id = ?").get(args[0] ?? "") as { state: string } | undefined;
    if (!h) {
      out("not found");
      process.exit(1);
    }
    const nextState = cmd === "reject" ? "rejected" : h.state === "proposed" ? "shadow" : h.state === "shadow" ? "active" : null;
    if (!nextState) {
      out(`cannot ${cmd} a handler in state ${h.state}`);
      process.exit(1);
    }
    db.prepare("UPDATE handlers SET state = ? WHERE id = ?").run(nextState, args[0]);
    event(db, "warn", `handler.${nextState}`, { id: args[0], by: "operator" });
    out(`${args[0]}: ${h.state} -> ${nextState} (gateway picks this up within 2 s)`);
    break;
  }

  case "escalations":
    table(db.prepare("SELECT id, datetime(at/1000,'unixepoch') AS at, severity, subject, delivered, job_id FROM escalations ORDER BY id DESC LIMIT 50").all() as Record<string, unknown>[]);
    break;

  case "events":
    table(
      (db.prepare("SELECT datetime(at/1000,'unixepoch') AS at, level, kind, data FROM events ORDER BY id DESC LIMIT ?").all(Number(args[0] ?? 30)) as Record<string, string>[]).map(
        (e) => ({ ...e, data: e.data.slice(0, 160) }),
      ),
    );
    break;

  case "ops":
    out(enqueue(db, { kind: "ops", priority: 0, client: "ops", route: "ops", request: { at: new Date().toISOString(), by: "operator" } }));
    break;

  case "cache-clear":
    cacheInvalidateAll(db);
    out("gateway cache cleared (nginx: sudo find /var/cache/nginx/ia -type f -delete)");
    break;

  default:
    out(`commands:
  status [window_s]        metrics, knobs, worker heartbeat
  jobs [n]                 recent jobs
  job <id>                 one job with request and response
  knobs | knob <name> <v>  show / change runtime settings
  handlers | handler <id>  compiled handlers proposed by the agent
  promote <id>             proposed -> shadow -> active
  reject <id>
  escalations              tickets the agent handed to humans
  events [n]               ops log
  ops                      run the operations agent now
  cache-clear`);
}
db.close();
