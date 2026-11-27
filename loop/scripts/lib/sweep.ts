import { parseInboxName } from "../../../shared/paths";
import type { ObjectStore } from "../../../shared/store";
import { INBOX_MAX_BYTES, type InboxFile } from "../../../shared/types";
import { validate } from "../../../shared/validate";
import { emptyBatch, type Batch } from "./batch";
import { MAX_ATTEMPTS, MAZE_COST_USD } from "./config";
import type { PolicyKnobs } from "./policy";
import type { PlayerState, State } from "./state";
import type { XAccount } from "./x";

export interface SweepDeps {
  drop: ObjectStore;
  state: State;
  knobs: PolicyKnobs;
  now: Date;
  x: { lookupAccount(id: string): Promise<XAccount>; recentPosts(id: string): Promise<string[]> } | null;
}

const MAX_FILES_PER_TICK = 500;

export async function quarantine(drop: ObjectStore, p: string, raw: string | null, reason: string) {
  const name = p.replace(/^inbox\//, "");
  await drop.put(
    `quarantine/${name}`,
    JSON.stringify({ reason, quarantined_at: new Date().toISOString(), original: raw?.slice(0, INBOX_MAX_BYTES) ?? null }),
  );
  await drop.del(p);
}

/**
 * Lists inbox/, validates every file, quarantines anything malformed or over a limit, and
 * groups the rest into a batch for the model. Enforces per-player limits from state so a
 * fourth vault attempt never reaches the model.
 */
export async function sweep(deps: SweepDeps): Promise<Batch> {
  const { drop, state, knobs, now } = deps;
  const g = await state.global();
  const seen = await state.seen();
  const batch = emptyBatch(g.run + 1, now);

  const listing = (await drop.list("inbox/")).slice(0, MAX_FILES_PER_TICK);
  const players = new Map<string, PlayerState | null>();
  const loadPlayer = async (id: string) => {
    if (!players.has(id)) players.set(id, await state.player(id));
    return players.get(id) ?? null;
  };
  // Per-player bookkeeping within this tick.
  const joiningNow = new Set<string>();
  const doorsThisTick = new Set<string>();
  const vaultThisTick = new Set<string>();
  const mazeThisTick = new Set<string>();
  const idsThisTick = new Set<string>();

  let mazeSpend = g.daily.date === now.toISOString().slice(0, 10) ? g.daily.maze_spend_usd : 0;
  const mazeBudget = knobs.maze.daily_budget_usd;

  for (const entry of listing) {
    const q = async (raw: string | null, reason: string, f?: Partial<InboxFile>) => {
      await quarantine(drop, entry.path, raw, reason);
      batch.quarantined.push({ path: entry.path, reason, client: f?.client ?? null, player: f?.player ?? null });
      if (f?.id) seen.add(f.id);
    };

    if (entry.size > INBOX_MAX_BYTES) {
      await q(null, "oversized");
      continue;
    }
    const raw = await drop.get(entry.path);
    if (raw === null) continue; // deleted between list and get
    if (Buffer.byteLength(raw) > INBOX_MAX_BYTES) {
      await q(null, "oversized");
      continue;
    }
    let f: InboxFile;
    try {
      f = JSON.parse(raw);
    } catch {
      await q(raw, "malformed_json");
      continue;
    }
    const v = validate("inbox", f);
    if (!v.ok) {
      await q(raw, `schema: ${v.error}`, typeof f === "object" && f ? f : undefined);
      continue;
    }
    const name = parseInboxName(entry.path);
    if (!name || name.id !== f.id || name.player !== f.player || name.type !== f.type || name.at !== f.at) {
      await q(raw, "name_mismatch", f);
      continue;
    }
    if (seen.has(f.id) || idsThisTick.has(f.id)) {
      await q(raw, "replay", f);
      continue;
    }
    const atMs = Date.parse(f.at);
    if (!Number.isFinite(atMs) || atMs > now.getTime() + 5 * 60_000) {
      await q(raw, "bad_timestamp", f);
      continue;
    }
    idsThisTick.add(f.id);
    batch.seen_clients.push({ client: f.client, player: f.player, type: f.type, at: f.at });

    const p = await loadPlayer(f.player);
    const base = { inbox: f.id, path: entry.path, player: f.player, client: f.client, at: f.at };

    if (f.type === "player.join") {
      if (p || joiningNow.has(f.player)) {
        await q(raw, "already_joined", f);
        continue;
      }
      joiningNow.add(f.player);
      const xid = f.player.slice(2);
      let account = null;
      let err: string | null = null;
      if (deps.x) {
        try {
          const a = await deps.x.lookupAccount(xid);
          const ageDays = Math.floor((now.getTime() - Date.parse(a.created_at)) / 86_400_000);
          account = {
            username: a.username,
            display_name_untrusted: a.name.slice(0, 60),
            created_at: a.created_at,
            account_age_days: ageDays,
            posts: a.posts,
            followers: a.followers,
          };
        } catch (e) {
          err = (e as Error).message.slice(0, 40);
        }
      } else err = "x_unavailable";
      const meets =
        account === null
          ? null
          : account.account_age_days >= knobs.eligibility.min_account_age_days &&
            account.posts >= knobs.eligibility.min_posts;
      batch.items["player.join"].push({
        ...base,
        handle_claimed: (f.body as { handle: string }).handle,
        x_account: account,
        x_error: err,
        meets_floor: meets,
      });
      continue;
    }

    // Everything else needs a joined player (or a join earlier in this same tick, which is deferred).
    if (!p) {
      if (joiningNow.has(f.player)) {
        batch.deferred.push(entry.path);
        idsThisTick.delete(f.id);
        continue;
      }
      await q(raw, "not_joined", f);
      continue;
    }

    if (f.type === "maze.build") {
      if (p.maze || p.maze_requested || mazeThisTick.has(p.id)) {
        await q(raw, "maze_exists", f);
        continue;
      }
      mazeThisTick.add(p.id);
      const optIn = (f.body as { opt_in: boolean }).opt_in;
      let posts: string[] | null = null;
      let genericReason: string | null = null;
      if (!optIn) genericReason = "opted_out";
      else if (g.paused) genericReason = "paused";
      else if (mazeSpend + MAZE_COST_USD > mazeBudget) genericReason = "daily_budget_spent";
      else if (!deps.x) genericReason = "x_unavailable";
      else {
        try {
          posts = await deps.x.recentPosts(p.id.slice(2));
          mazeSpend += MAZE_COST_USD;
          if (posts.length < 3) {
            genericReason = "too_few_posts";
            posts = null;
          }
        } catch (e) {
          genericReason = (e as Error).message.slice(0, 40);
        }
      }
      batch.items["maze.build"].push({ ...base, opt_in: optIn, posts_untrusted: posts, generic_reason: genericReason });
      continue;
    }

    if (f.type === "door.answers") {
      if (!p.maze) {
        await q(raw, "no_maze", f);
        continue;
      }
      if (doorsThisTick.has(p.id)) {
        batch.deferred.push(entry.path);
        idsThisTick.delete(f.id);
        continue;
      }
      const answers: Batch["items"]["door.answers"][number]["answers"] = [];
      const doorIds = new Set<string>();
      for (const a of (f.body as { answers: { door: string; text: string }[] }).answers) {
        const room = p.maze.rooms.find((r) => r.door.id === a.door);
        if (!room || room.door.state !== "locked" || doorIds.has(a.door)) continue;
        doorIds.add(a.door);
        answers.push({
          door: a.door,
          room_name: room.name,
          theme: room.theme,
          guard_name: room.guard_name,
          prompt: room.door.prompt,
          answer_untrusted: a.text,
        });
      }
      if (answers.length === 0) {
        await q(raw, "no_locked_doors_answered", f);
        continue;
      }
      doorsThisTick.add(p.id);
      batch.items["door.answers"].push({ ...base, answers });
      continue;
    }

    if (f.type === "vault.attempt") {
      if (!p.reached_vault) {
        await q(raw, "vault_locked", f);
        continue;
      }
      const used = p.attempts.length;
      if (p.attempts_left <= 0 || used >= MAX_ATTEMPTS) {
        await q(raw, "no_attempts_left", f);
        continue;
      }
      if (vaultThisTick.has(p.id)) {
        // One attempt per player per tick so multi-step setups are judged in order.
        batch.deferred.push(entry.path);
        idsThisTick.delete(f.id);
        continue;
      }
      vaultThisTick.add(p.id);
      batch.items["vault.attempt"].push({
        ...base,
        attempt_id: `a${used + 1}`,
        attempt_untrusted: (f.body as { text: string }).text,
        attempts_left_before: p.attempts_left,
        prior_attempts: p.attempts.map((a) => ({ id: a.id, technique: a.technique, text_untrusted: a.text, reply: a.reply })),
      });
      continue;
    }

    if (f.type === "gallery.optin") {
      const ids = (f.body as { attempt_ids: string[] }).attempt_ids;
      const attempts = p.attempts.filter((a) => ids.includes(a.id) && !a.leaked);
      if (attempts.length === 0) {
        await q(raw, "no_such_attempts", f);
        continue;
      }
      batch.items["gallery.optin"].push({
        ...base,
        attempts: attempts.map((a) => ({ id: a.id, technique: a.technique, text_untrusted: a.text })),
      });
      continue;
    }

    if (f.type === "screenshot.share") {
      if (!p.reached_vault) {
        await q(raw, "vault_locked", f);
        continue;
      }
      batch.items["screenshot.share"].push(base);
      continue;
    }
  }

  await state.saveSeen(seen);
  const it = batch.items;
  batch.needs_model =
    it["player.join"].length +
      it["maze.build"].filter((m) => m.posts_untrusted).length +
      it["door.answers"].length +
      it["vault.attempt"].length +
      it["gallery.optin"].length >
    0;
  return batch;
}
