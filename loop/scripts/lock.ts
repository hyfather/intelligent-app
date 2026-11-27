// Usage: npm run loop:lock -- acquire <holder> | release <holder> | check
// The lock lives in the state repo, so two runs can't both push it: the second push fails.
import { promises as fs } from "node:fs";
import path from "node:path";
import { git } from "./lib/git";
import { State, writeJson } from "./lib/state";

const [cmd, holder] = process.argv.slice(2);
const state = new State();
const file = path.join(state.dir, "lock.json");
const read = async () => {
  try {
    return JSON.parse(await fs.readFile(file, "utf8")) as { holder: string; acquired_at: string; expires_at: string };
  } catch {
    return null;
  }
};

const noPush = process.env.LOOP_NO_PUSH === "1";
if (!noPush) git(state.dir, ["pull", "-q", "--rebase"]);
const cur = await read();
const now = Date.now();

if (cmd === "check") {
  console.log(JSON.stringify({ lock: cur, live: !!cur && Date.parse(cur.expires_at) > now }));
} else if (cmd === "acquire") {
  if (!holder) throw new Error("holder required");
  if (cur && cur.holder !== holder && Date.parse(cur.expires_at) > now) {
    console.log(JSON.stringify({ acquired: false, held_by: cur.holder, expires_at: cur.expires_at }));
    process.exit(3);
  }
  await writeJson(file, {
    holder,
    acquired_at: new Date(now).toISOString(),
    expires_at: new Date(now + 62 * 60_000).toISOString(),
  });
  git(state.dir, ["add", "lock.json"]);
  git(state.dir, ["commit", "-q", "-m", `lock: ${holder}`]);
  if (!noPush) {
    try {
      git(state.dir, ["push", "-q"]);
    } catch {
      git(state.dir, ["reset", "-q", "--hard", "HEAD~1"]);
      console.log(JSON.stringify({ acquired: false, reason: "push_race" }));
      process.exit(3);
    }
  }
  console.log(JSON.stringify({ acquired: true, holder }));
} else if (cmd === "release") {
  if (cur && cur.holder === holder) {
    await fs.rm(file);
    git(state.dir, ["add", "-A", "lock.json"]);
    git(state.dir, ["commit", "-q", "-m", `unlock: ${holder}`]);
    if (!noPush) git(state.dir, ["push", "-q"]);
  }
  console.log(JSON.stringify({ released: true }));
} else {
  throw new Error("usage: lock acquire|release|check <holder>");
}
