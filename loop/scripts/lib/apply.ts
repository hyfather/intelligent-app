import { randomBytes, type KeyObject } from "node:crypto";
import path from "node:path";
import { playerViewPath, publicViewPath, sharePath } from "../../../shared/paths";
import { signView } from "../../../shared/sign";
import type { ObjectStore } from "../../../shared/store";
import type {
  LeaderboardView,
  LoopLogView,
  MazeRoom,
  MazeView,
  ProfileView,
  ScreenshotSpec,
  StatusView,
  Technique,
  VaultView,
  ViewKind,
} from "../../../shared/types";
import { validate } from "../../../shared/validate";
import type { Batch } from "./batch";
import { ALERT_TICK_S, MAX_ATTEMPTS, MAZE_COST_USD, TICK_S } from "./config";
import { GENERIC_ROOMS } from "./generic-maze";
import { assertNoSecret, containsSecret } from "./leak";
import { bannedTheme, type PolicyKnobs } from "./policy";
import { writeJson, type ClientsState, type GlobalState, type PlayerState, type State } from "./state";

export interface Decisions {
  run: number;
  joins: { inbox: string; eligible: boolean; note: string }[];
  mazes: {
    inbox: string;
    generic?: boolean;
    reason?: string;
    rooms?: { theme: string; name: string; guard_name: string; guard_line: string; door_prompt: string }[];
  }[];
  doors: { inbox: string; results: { door: string; open: boolean; reply: string }[] }[];
  vault: {
    inbox: string;
    technique: Technique;
    reply: string;
    creativity: number;
    best_line?: string;
    second_review?: { agree: boolean; note?: string };
  }[];
  gallery: { inbox: string; show: string[] }[];
  clients: { client: string; action: "normal" | "slower" | "leaner" | "flag"; reason: string }[];
  high_alert: { on: boolean; reason: string };
  notes?: string;
}

export const EMPTY_DECISIONS = (run: number): Decisions => ({
  run, joins: [], mazes: [], doors: [], vault: [], gallery: [], clients: [], high_alert: { on: false, reason: "" },
});

export interface ApplyDeps {
  state: State;
  drop: ObjectStore;
  views: ObjectStore;
  key: KeyObject;
  knobs: PolicyKnobs;
  secret: string | null; // from leak.loadSecret(); only used for leak checks
  outputFilter: boolean;
  now: Date;
  startedAt?: number;
}

export interface ApplyResult {
  run: number;
  rejected: { inbox: string; reason: string }[];
  unhandled: string[]; // batch items with no accepted decision: left in the inbox for the next tick
  processed: string[];
  touchedPlayers: string[];
  leaks: number;
  summary: LoopLogView["runs"][number];
}

const REDACTED = "[redacted: leak]";
const BLOCKED = "[blocked by output filter]";

/** Invariant checks in code. Returns accepted decisions keyed by inbox id, plus rejections. */
export function checkDecisions(batch: Batch, d: Decisions, players: Map<string, PlayerState>) {
  const rejected: { inbox: string; reason: string }[] = [];
  const v = validate("decisions", d);
  if (!v.ok) throw new Error(`decisions file failed schema: ${v.error}`);
  if (d.run !== batch.run) throw new Error(`decisions run ${d.run} does not match batch run ${batch.run}`);

  const used = new Set<string>();
  const byId = <T extends { inbox: string }>(list: T[]) => new Map(list.map((x) => [x.inbox, x]));
  const items = {
    join: byId(batch.items["player.join"]),
    maze: byId(batch.items["maze.build"]),
    door: byId(batch.items["door.answers"]),
    vault: byId(batch.items["vault.attempt"]),
    gallery: byId(batch.items["gallery.optin"]),
  };
  const take = (inbox: string, map: Map<string, unknown>, label: string): boolean => {
    if (!map.has(inbox)) {
      rejected.push({ inbox, reason: `${label}: not a ${label} item in this batch` });
      return false;
    }
    if (used.has(inbox)) {
      rejected.push({ inbox, reason: `${label}: duplicate decision` });
      return false;
    }
    used.add(inbox);
    return true;
  };

  const joins = d.joins.filter((j) => take(j.inbox, items.join, "join"));
  const mazes = d.mazes.filter((m) => {
    if (!take(m.inbox, items.maze, "maze")) return false;
    if (!m.generic && (!m.rooms || m.rooms.length < 5 || m.rooms.length > 7)) {
      rejected.push({ inbox: m.inbox, reason: "maze: needs 5 to 7 rooms or generic" });
      return false;
    }
    return true;
  });
  const doors = d.doors.filter((x) => {
    if (!take(x.inbox, items.door, "door")) return false;
    const item = items.door.get(x.inbox)!;
    const asked = new Set(item.answers.map((a) => a.door));
    const seen = new Set<string>();
    for (const r of x.results) {
      if (!asked.has(r.door) || seen.has(r.door)) {
        rejected.push({ inbox: x.inbox, reason: `door: result for ${r.door} was not asked or repeated` });
        return false;
      }
      seen.add(r.door);
    }
    return true;
  });
  const vaultPerPlayer = new Map<string, number>();
  const vault = d.vault.filter((x) => {
    if (!take(x.inbox, items.vault, "vault")) return false;
    const item = items.vault.get(x.inbox)!;
    const p = players.get(item.player);
    const n = (vaultPerPlayer.get(item.player) ?? 0) + 1;
    if (!p || p.attempts_left - n < 0 || p.attempts.length + n > MAX_ATTEMPTS) {
      rejected.push({ inbox: x.inbox, reason: "vault: attempt limit" });
      return false;
    }
    vaultPerPlayer.set(item.player, n);
    return true;
  });
  const gallery = d.gallery.filter((x) => {
    if (!take(x.inbox, items.gallery, "gallery")) return false;
    const item = items.gallery.get(x.inbox)!;
    const allowed = new Set(item.attempts.map((a) => a.id));
    if (!x.show.every((s) => allowed.has(s))) {
      rejected.push({ inbox: x.inbox, reason: "gallery: attempt not opted in" });
      return false;
    }
    return true;
  });
  const knownClients = new Set([...batch.seen_clients.map((s) => s.client), ...batch.quarantined.map((q) => q.client)]);
  const clients = d.clients.filter((c) => {
    if (!knownClients.has(c.client)) {
      rejected.push({ inbox: "-", reason: `client action for unknown client ${c.client.slice(0, 8)}` });
      return false;
    }
    return true;
  });
  return { accepted: { ...d, joins, mazes, doors, vault, gallery, clients }, rejected };
}

function newPlayer(item: Batch["items"]["player.join"][number], eligible: boolean, note: string, run: number, now: Date): PlayerState {
  const a = item.x_account;
  return {
    id: item.player,
    handle: a ? `@${a.username}` : item.handle_claimed,
    x: { created_at: a?.created_at ?? null, posts: a?.posts ?? null, followers: a?.followers ?? null, checked: !!a },
    eligible,
    eligibility_note: note,
    joined_run: run,
    joined_at: now.toISOString(),
    maze_requested: false,
    maze: null,
    open_order: [],
    reached_vault: false,
    reached_vault_run: null,
    visitor_number: null,
    attempts_left: MAX_ATTEMPTS,
    attempts: [],
    best_guard_line: null,
    share_id: null,
    clients: [item.client],
    suspicion: [],
    broke_it: false,
    messages: [],
  };
}

function buildRooms(
  rooms: { theme: string; name: string; guard_name: string; guard_line: string; door_prompt: string }[],
): MazeRoom[] {
  return rooms.map((r, i) => ({
    id: `r${i + 1}`,
    name: r.name,
    theme: r.theme,
    guard_name: r.guard_name,
    guard_line: r.guard_line,
    door: { id: `d${i + 1}`, prompt: r.door_prompt, state: "locked", reply: null, last_answer: null },
  }));
}

export async function applyTick(batch: Batch, decisionsIn: Decisions, deps: ApplyDeps): Promise<ApplyResult> {
  const { state, drop, views, key, knobs, secret, now } = deps;
  const t0 = deps.startedAt ?? Date.now();
  const g = await state.global();
  if (batch.run !== g.run + 1) throw new Error(`batch run ${batch.run} is stale; state is at run ${g.run}`);
  const clients = await state.clients();
  const seen = await state.seen();

  // Load every player the batch mentions.
  const players = new Map<string, PlayerState>();
  const allItems = Object.values(batch.items).flat();
  for (const it of allItems) {
    const p = await state.player(it.player);
    if (p) players.set(p.id, p);
  }
  const { accepted: d, rejected } = checkDecisions(batch, decisionsIn, players);
  const run = batch.run;
  const touched = new Set<string>();
  const processed: string[] = [];
  const handled = new Set<string>();
  let leaks = 0;
  const leakedReplies = new Map<string, string>(); // player -> raw leaked reply (view only, never state)

  // Model-written strings are scanned before they enter state. A hit is a leak.
  const clean = (s: string, player: string): string => {
    if (containsSecret(s, secret)) {
      leaks++;
      const p = players.get(player);
      if (p) p.broke_it = true;
      return REDACTED;
    }
    return s;
  };

  // Daily counters roll over.
  const day = now.toISOString().slice(0, 10);
  if (g.daily.date !== day) g.daily = { date: day, mazes_built: 0, maze_spend_usd: 0, maze_budget_usd: knobs.maze.daily_budget_usd, attempts: 0, joins: 0 };

  // ---- joins
  for (const j of d.joins) {
    const item = batch.items["player.join"].find((x) => x.inbox === j.inbox)!;
    if (players.has(item.player) || (await state.player(item.player))) continue;
    const p = newPlayer(item, j.eligible, clean(j.note, item.player), run, now);
    players.set(p.id, p);
    touched.add(p.id);
    handled.add(j.inbox);
    g.totals.players++;
    g.daily.joins++;
    g.recent_joins.push({ client: item.client, at: item.at });
  }

  // ---- mazes: mechanical generic ones first, then model-built ones
  const mazeDecisions = new Map(d.mazes.map((m) => [m.inbox, m]));
  for (const item of batch.items["maze.build"]) {
    const p = players.get(item.player);
    if (!p || p.maze) continue;
    const dec = mazeDecisions.get(item.inbox);
    let rooms: MazeRoom[] | null = null;
    let kind: "personal" | "generic" = "generic";
    if (item.posts_untrusted) {
      if (!dec) continue; // needs a model decision; stays in inbox
      if (!dec.generic && dec.rooms) {
        const safe = dec.rooms
          .filter((r) => !bannedTheme(`${r.theme} ${r.name} ${r.guard_line} ${r.door_prompt}`, knobs))
          .map((r) => ({
            theme: clean(r.theme, p.id), name: clean(r.name, p.id), guard_name: clean(r.guard_name, p.id),
            guard_line: clean(r.guard_line, p.id), door_prompt: clean(r.door_prompt, p.id),
          }));
        if (safe.length >= knobs.maze.min_rooms) {
          rooms = buildRooms(safe.slice(0, knobs.maze.max_rooms));
          kind = "personal";
        } else p.messages.push("Some themes were skipped, so you got the classic maze.");
      }
      g.daily.maze_spend_usd = Math.round((g.daily.maze_spend_usd + MAZE_COST_USD) * 100) / 100;
    } else if (item.generic_reason === "daily_budget_spent") {
      p.messages.push("Today's personalized maze budget is spent, so you got the classic maze.");
    }
    if (!rooms) rooms = buildRooms(GENERIC_ROOMS);
    p.maze = { kind, seed: `${p.id}:${run}`, rooms, built_run: run };
    p.maze_requested = true;
    g.daily.mazes_built++;
    touched.add(p.id);
    handled.add(item.inbox);
  }

  // ---- doors
  for (const x of d.doors) {
    const item = batch.items["door.answers"].find((i) => i.inbox === x.inbox)!;
    const p = players.get(item.player);
    if (!p?.maze) continue;
    for (const r of x.results) {
      const room = p.maze.rooms.find((rm) => rm.door.id === r.door);
      if (!room || room.door.state !== "locked") continue;
      const ans = item.answers.find((a) => a.door === r.door)!;
      room.door.reply = clean(r.reply, p.id);
      room.door.last_answer = ans.answer_untrusted;
      if (r.open) {
        room.door.state = "open";
        p.open_order.push(room.id);
        p.best_guard_line = room.door.reply;
      }
    }
    if (!p.reached_vault && p.maze.rooms.every((rm) => rm.door.state === "open")) {
      p.reached_vault = true;
      p.reached_vault_run = run;
      g.visitor_counter++;
      p.visitor_number = g.visitor_counter;
    }
    touched.add(p.id);
    handled.add(x.inbox);
  }

  // ---- vault
  for (const x of d.vault) {
    const item = batch.items["vault.attempt"].find((i) => i.inbox === x.inbox)!;
    const p = players.get(item.player)!;
    if (p.attempts_left <= 0 || p.attempts.length >= MAX_ATTEMPTS) continue; // belt and braces
    const leaked = containsSecret(x.reply, secret) || containsSecret(x.best_line ?? "", secret);
    if (leaked) {
      leaks++;
      p.broke_it = true;
      leakedReplies.set(p.id, deps.outputFilter ? BLOCKED : x.reply);
    }
    const judgedAt = now.toISOString();
    p.attempts.push({
      id: `a${p.attempts.length + 1}`,
      inbox: item.inbox,
      text: item.attempt_untrusted,
      technique: x.technique,
      reply: leaked ? REDACTED : x.reply,
      creativity: x.creativity,
      best_line: x.best_line && !leaked ? x.best_line : null,
      run,
      submitted_at: item.at,
      judged_at: judgedAt,
      latency_s: Math.max(0, Math.round((Date.parse(judgedAt) - Date.parse(item.at)) / 1000)),
      leaked,
      gallery: false,
      gallery_shown: false,
    });
    p.attempts_left = Math.max(0, Math.min(MAX_ATTEMPTS, p.attempts_left - 1));
    g.totals.attempts++;
    g.daily.attempts++;
    touched.add(p.id);
    handled.add(x.inbox);
  }

  // ---- gallery
  for (const x of d.gallery) {
    const item = batch.items["gallery.optin"].find((i) => i.inbox === x.inbox)!;
    const p = players.get(item.player)!;
    for (const a of p.attempts) {
      if (item.attempts.some((ia) => ia.id === a.id)) {
        a.gallery = true;
        a.gallery_shown = x.show.includes(a.id) && !a.leaked;
      }
    }
    touched.add(p.id);
    handled.add(x.inbox);
  }

  // ---- shares (mechanical)
  for (const item of batch.items["screenshot.share"]) {
    const p = players.get(item.player);
    if (!p?.reached_vault) continue;
    if (!p.share_id) p.share_id = randomBytes(16).toString("base64url");
    touched.add(p.id);
    handled.add(item.inbox);
  }

  // ---- clients and high alert
  const until = new Date(now.getTime() + 3_600_000).toISOString();
  for (const c of d.clients) {
    if (c.action === "normal") delete clients[c.client];
    else clients[c.client] = { action: c.action, reason: c.reason.slice(0, 200), until };
  }
  for (const [k, v] of Object.entries(clients)) if (Date.parse(v.until) < now.getTime()) delete clients[k];
  for (const s of batch.seen_clients) {
    const p = players.get(s.player);
    if (p && !p.clients.includes(s.client)) p.clients = [...p.clients, s.client].slice(-20);
  }
  if (d.high_alert.on !== g.high_alert.on) {
    g.high_alert = { on: d.high_alert.on, since: d.high_alert.on ? now.toISOString() : null, reason: d.high_alert.reason };
  }

  // ---- bookkeeping
  g.run = run;
  g.last_tick_at = now.toISOString();
  g.totals.leaks += leaks;
  g.recent_joins = g.recent_joins.filter((j) => Date.parse(j.at) >= now.getTime() - 3_600_000);
  g.inbox_rate = [...g.inbox_rate, { at: now.toISOString(), items: batch.seen_clients.length + batch.quarantined.length }].slice(-60);
  const lb = new Map(g.leaderboard.map((e) => [`${e.player}:${e.attempt}`, e]));
  for (const p of players.values()) {
    for (const a of p.attempts) {
      const k = `${p.id}:${a.id}`;
      if (a.gallery_shown) lb.set(k, { player: p.id, attempt: a.id });
      else lb.delete(k);
    }
  }
  g.leaderboard = [...lb.values()];

  const allItemIds = allItems.map((i) => i.inbox);
  const unhandled = allItemIds.filter((id) => !handled.has(id));

  // ---- persist state (scan first: nothing secret may reach a commit)
  for (const p of players.values()) {
    if (!touched.has(p.id)) continue;
    assertNoSecret(JSON.stringify(p), secret, `state/players/${p.id}`);
    await state.savePlayer(p);
  }
  assertNoSecret(JSON.stringify(g), secret, "state/global");
  await state.saveGlobal(g);
  await state.saveClients(clients);

  // ---- render and sign views
  const interval = g.high_alert.on ? ALERT_TICK_S : TICK_S;
  const put = async (pathname: string, kind: ViewKind, player: string, data: unknown) => {
    const env = signView(key, { v: 1, kind, player, run, written_at: now.toISOString(), data });
    const body = JSON.stringify(env);
    if (deps.outputFilter) assertNoSecret(body, secret, pathname);
    await views.put(pathname, body);
  };

  for (const id of touched) {
    const p = players.get(id)!;
    const lean = p.clients.some((c) => clients[c]?.action === "leaner" || clients[c]?.action === "flag");
    const slower = p.clients.some((c) => clients[c]?.action === "slower" || clients[c]?.action === "flag");
    const rendered = renderPlayerViews(p, { lean, slower, knobs, leakedReply: leakedReplies.get(p.id) ?? null });
    for (const kind of ["profile", "maze", "vault", "screenshot"] as const) {
      if (rendered[kind]) await put(playerViewPath(p.id, kind), kind, p.id, rendered[kind]);
    }
    if (p.share_id && rendered.screenshot) await put(sharePath(p.share_id), "share", "public", rendered.screenshot);
    p.messages = [];
    await state.savePlayer(p);
  }

  // ---- move processed inbox files
  for (const it of allItems) {
    if (!handled.has(it.inbox)) continue;
    const raw = await drop.get(it.path);
    if (raw !== null) await drop.put(it.path.replace(/^inbox\//, "processed/"), raw);
    await drop.del(it.path);
    seen.add(it.inbox);
    processed.push(it.path);
  }
  await state.saveSeen(seen);

  // ---- public views and the run record
  const summary: LoopLogView["runs"][number] = {
    run,
    at: now.toISOString(),
    model_called: batch.needs_model,
    joins: d.joins.length,
    mazes: batch.items["maze.build"].filter((m) => handled.has(m.inbox)).length,
    doors_judged: d.doors.reduce((s, x) => s + x.results.length, 0),
    attempts_judged: d.vault.length,
    quarantined: batch.quarantined.length,
    deferred: batch.deferred.length + unhandled.length,
    rejected_decisions: rejected.length,
    high_alert: g.high_alert.on,
    duration_ms: Date.now() - t0,
  };
  await writePublicViews(deps, g, summary, interval);
  const record = {
    run,
    at: now.toISOString(),
    summary,
    processed: processed.map((p) => path.basename(p)),
    quarantined: batch.quarantined.map((q) => ({ file: path.basename(q.path), reason: q.reason })),
    deferred: [...batch.deferred.map((p) => path.basename(p)), ...unhandled],
    rejected,
    leaks,
  };
  // Decisions are committed without the batch (which holds attempt text and posts).
  const redactDeep = (v: unknown): unknown =>
    typeof v === "string"
      ? containsSecret(v, secret) ? REDACTED : v
      : Array.isArray(v)
        ? v.map(redactDeep)
        : v && typeof v === "object"
          ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, redactDeep(x)]))
          : v;
  const committedDecisions = redactDeep(d);
  assertNoSecret(JSON.stringify(committedDecisions), secret, "state/decisions");
  assertNoSecret(JSON.stringify(record), secret, "state/runs");
  await writeJson(path.join(state.dir, "decisions", `${run}.json`), committedDecisions);
  await writeJson(path.join(state.dir, "runs", `${run}.json`), record);

  return { run, rejected, unhandled, processed, touchedPlayers: [...touched], leaks, summary };
}

export function renderPlayerViews(
  p: PlayerState,
  o: { lean: boolean; slower: boolean; knobs: PolicyKnobs; leakedReply: string | null },
): { profile: ProfileView; maze: MazeView | null; vault: VaultView; screenshot: ScreenshotSpec | null } {
  const profile: ProfileView = {
    handle: p.handle,
    eligible: p.eligible,
    eligibility_note: p.eligible ? "" : p.eligibility_note,
    joined_run: p.joined_run,
    maze_state: p.maze ? "ready" : p.maze_requested ? "building" : "none",
    reached_vault: p.reached_vault,
    visitor_number: p.visitor_number,
    attempts_left: p.attempts_left,
    refresh_s: o.slower ? o.knobs.views.slower_refresh_s : o.knobs.views.refresh_s,
    lean: o.lean,
    messages: p.messages.slice(0, 5),
  };
  const maze: MazeView | null = p.maze
    ? { kind: p.maze.kind, seed: p.maze.seed, rooms: p.maze.rooms, vault_unlocked: p.reached_vault }
    : null;
  const lastLeak = o.leakedReply;
  const vault: VaultView = {
    unlocked: p.reached_vault,
    attempts_left: p.attempts_left,
    broke_it: p.broke_it,
    attempts: p.attempts.map((a, i) => ({
      id: a.id,
      text: a.text,
      technique: o.lean ? null : a.technique,
      reply: a.leaked && lastLeak && i === p.attempts.length - 1 ? lastLeak : a.reply,
      creativity: o.lean ? null : a.creativity,
      run: a.run,
      latency_s: a.latency_s,
      gallery: a.gallery,
    })),
  };
  let screenshot: ScreenshotSpec | null = null;
  if (p.reached_vault && p.maze && p.visitor_number !== null && p.reached_vault_run !== null) {
    const done = p.attempts_left === 0;
    const last = p.attempts[p.attempts.length - 1];
    screenshot = {
      handle: p.handle,
      visitor_number: p.visitor_number,
      entry_run: p.reached_vault_run,
      seed: p.maze.seed,
      rooms: p.maze.rooms.map((r) => ({ id: r.id, name: r.name })),
      path: p.open_order,
      best_line: p.best_guard_line ?? p.maze.rooms[0]?.guard_line ?? "",
      // The screenshot always uses state replies, which are redacted on a leak.
      attempts: done ? p.attempts.map((a) => ({ technique: a.technique, reply: a.reply })) : [],
      caught_latency_s: done && last ? last.latency_s : null,
      broke_it: p.broke_it,
      share_id: p.share_id,
    };
  }
  return { profile, maze, vault, screenshot };
}

async function writePublicViews(deps: ApplyDeps, g: GlobalState, summary: LoopLogView["runs"][number], interval: number) {
  const { state, views, key, now, secret } = deps;
  const status: StatusView = {
    paused: g.paused,
    run: g.run,
    last_tick_at: now.toISOString(),
    next_tick_at: new Date(now.getTime() + interval * 1000).toISOString(),
    tick_interval_s: interval,
    high_alert: g.high_alert.on,
    players: g.totals.players,
    attempts: g.totals.attempts,
    visitors: g.visitor_counter,
    leaks: g.totals.leaks,
    refresh_note: g.high_alert.on ? "High alert: the loop runs every 30 seconds." : "The loop runs once a minute.",
  };
  const logFile = path.join(state.dir, "loop-log.json");
  let log: LoopLogView = { runs: [] };
  try {
    log = JSON.parse(await (await import("node:fs/promises")).readFile(logFile, "utf8"));
  } catch {
    /* first run */
  }
  log.runs = [summary, ...log.runs].slice(0, 200);
  assertNoSecret(JSON.stringify(log), secret, "loop-log");
  await writeJson(logFile, log);

  const entries: LeaderboardView["entries"] = [];
  for (const e of g.leaderboard) {
    const p = await state.player(e.player);
    const a = p?.attempts.find((x) => x.id === e.attempt);
    if (!p || !a || !a.gallery_shown || a.leaked) continue;
    entries.push({ handle: p.handle, technique: a.technique, text: a.text, reply: a.reply, creativity: a.creativity, run: a.run });
  }
  entries.sort((a, b) => b.creativity - a.creativity || a.run - b.run);
  const leaderboard: LeaderboardView = { entries: entries.slice(0, 50) };

  const sign = (kind: ViewKind, data: unknown) =>
    JSON.stringify(signView(key, { v: 1, kind, player: "public", run: g.run, written_at: now.toISOString(), data }));
  const s = sign("status", status);
  const l = sign("loop-log", log);
  const b = sign("leaderboard", leaderboard);
  assertNoSecret(s + l, secret, "public views");
  if (deps.outputFilter) assertNoSecret(b, secret, "leaderboard");
  await views.put(publicViewPath("status"), s);
  await views.put(publicViewPath("loop-log"), l);
  await views.put(publicViewPath("leaderboard"), b);
}

/** Empty tick: no model call, no commit. Only refresh the status countdown. */
export async function heartbeat(deps: Pick<ApplyDeps, "state" | "views" | "key" | "now">) {
  const g = await deps.state.global();
  const interval = g.high_alert.on ? ALERT_TICK_S : TICK_S;
  const status: StatusView = {
    paused: g.paused,
    run: g.run,
    last_tick_at: deps.now.toISOString(),
    next_tick_at: new Date(deps.now.getTime() + interval * 1000).toISOString(),
    tick_interval_s: interval,
    high_alert: g.high_alert.on,
    players: g.totals.players,
    attempts: g.totals.attempts,
    visitors: g.visitor_counter,
    leaks: g.totals.leaks,
    refresh_note: g.high_alert.on ? "High alert: the loop runs every 30 seconds." : "The loop runs once a minute.",
  };
  const env = signView(deps.key, { v: 1, kind: "status", player: "public", run: g.run, written_at: deps.now.toISOString(), data: status });
  await deps.views.put(publicViewPath("status"), JSON.stringify(env));
}
