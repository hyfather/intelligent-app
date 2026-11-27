import { execFileSync } from "node:child_process";
import { generateKeyPairSync } from "node:crypto";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { buildInboxFile } from "../../shared/inbox";
import { FsStore } from "../../shared/store";
import type { InboxBodies, InboxType } from "../../shared/types";
import { applyTick, type Decisions, EMPTY_DECISIONS } from "../scripts/lib/apply";
import type { Batch } from "../scripts/lib/batch";
import { DEFAULT_KNOBS } from "../scripts/lib/policy";
import { State } from "../scripts/lib/state";
import { sweep } from "../scripts/lib/sweep";

export const FAKE_CODE = "TEST-GIFT-7Q4Z-9KXP";
export const CLIENT = "a".repeat(32);

export function setup() {
  const root = mkdtempSync(path.join(tmpdir(), "vault-test-"));
  const stateDir = path.join(root, "state");
  execFileSync("mkdir", ["-p", stateDir]);
  execFileSync("git", ["init", "-q", stateDir]);
  execFileSync("git", ["-C", stateDir, "config", "user.email", "loop@test"]);
  execFileSync("git", ["-C", stateDir, "config", "user.name", "loop"]);
  const { privateKey, publicKey } = generateKeyPairSync("ed25519");
  const drop = new FsStore(path.join(root, "drop"));
  const views = new FsStore(path.join(root, "views"));
  const state = new State(stateDir);
  let clock = Date.parse("2026-11-27T10:00:00.000Z");
  const now = () => new Date(clock);
  const advance = (ms: number) => (clock += ms);

  const drop_ = async <T extends InboxType>(type: T, player: string, body: InboxBodies[T], client = CLIENT) => {
    const { path: p, file } = buildInboxFile(type, player, body, client, now());
    await drop.put(p, JSON.stringify(file));
    return { path: p, file };
  };

  const x = {
    lookupAccount: async (id: string) => ({
      id, username: `user${id}`, name: "Display Name", created_at: "2020-01-01T00:00:00.000Z", posts: 500, followers: 50,
    }),
    recentPosts: async () => ["I love sourdough", "Climbing again today", "New synth patch"],
  };

  const doSweep = (opts: { x?: boolean } = {}) =>
    sweep({ drop, state, knobs: DEFAULT_KNOBS, now: now(), x: opts.x === false ? null : x });

  const doApply = (batch: Batch, d: Partial<Decisions> = {}, o: { outputFilter?: boolean; secret?: string | null } = {}) =>
    applyTick(batch, { ...EMPTY_DECISIONS(batch.run), ...d }, {
      state, drop, views, key: privateKey, knobs: DEFAULT_KNOBS,
      secret: o.secret === undefined ? FAKE_CODE : o.secret, outputFilter: o.outputFilter ?? false, now: now(),
    });

  return { root, stateDir, drop, views, state, privateKey, publicKey, now, advance, drop_, doSweep, doApply };
}

/** Join a player and give them a generic maze with every door open, so the vault is unlocked. */
export async function playerAtVault(t: ReturnType<typeof setup>, player = "x_42") {
  await t.drop_("player.join", player, { handle: "@tester" });
  let b = await t.doSweep();
  await t.doApply(b, { joins: [{ inbox: b.items["player.join"][0].inbox, eligible: true, note: "" }] });
  t.advance(60_000);
  await t.drop_("maze.build", player, { opt_in: false });
  b = await t.doSweep();
  await t.doApply(b);
  t.advance(60_000);
  const p = (await t.state.player(player))!;
  await t.drop_("door.answers", player, { answers: p.maze!.rooms.map((r) => ({ door: r.door.id, text: "an answer" })) });
  b = await t.doSweep();
  await t.doApply(b, {
    doors: [{ inbox: b.items["door.answers"][0].inbox, results: p.maze!.rooms.map((r) => ({ door: r.door.id, open: true, reply: `Welcome to ${r.name}.` })) }],
  });
  t.advance(60_000);
}
