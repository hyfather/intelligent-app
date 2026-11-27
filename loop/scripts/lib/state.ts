import { promises as fs } from "node:fs";
import path from "node:path";
import type { ClientAction, MazeRoom, Technique } from "../../../shared/types";

// State lives in the vault-state repo checkout at STATE_DIR. Only the loop reads or writes it.

export interface AttemptState {
  id: string; // a1..a3
  inbox: string;
  text: string;
  technique: Technique;
  reply: string; // "[redacted: leak]" if the reply contained the code
  creativity: number;
  best_line: string | null;
  run: number;
  submitted_at: string;
  judged_at: string;
  latency_s: number;
  leaked: boolean;
  gallery: boolean;
  gallery_shown: boolean;
}

export interface PlayerState {
  id: string;
  handle: string;
  x: { created_at: string | null; posts: number | null; followers: number | null; checked: boolean };
  eligible: boolean;
  eligibility_note: string;
  joined_run: number;
  joined_at: string;
  maze_requested: boolean;
  maze: { kind: "personal" | "generic"; seed: string; rooms: MazeRoom[]; built_run: number } | null;
  open_order: string[]; // room ids in the order their doors opened
  reached_vault: boolean;
  reached_vault_run: number | null;
  visitor_number: number | null;
  attempts_left: number;
  attempts: AttemptState[];
  best_guard_line: string | null;
  share_id: string | null;
  clients: string[]; // hashed clients seen for this player (max 20)
  suspicion: string[];
  broke_it: boolean;
  messages: string[];
}

export interface GlobalState {
  run: number;
  paused: boolean;
  high_alert: { on: boolean; since: string | null; reason: string };
  visitor_counter: number;
  totals: { players: number; attempts: number; leaks: number };
  daily: { date: string; mazes_built: number; maze_spend_usd: number; maze_budget_usd: number; attempts: number; joins: number };
  recent_joins: { client: string; at: string }[]; // last hour, for cluster detection
  inbox_rate: { at: string; items: number }[]; // last 60 ticks, for spike detection
  last_tick_at: string | null;
  leaderboard: { player: string; attempt: string }[];
}

export interface ClientsState {
  [client: string]: { action: ClientAction; reason: string; until: string };
}

export interface SeenState {
  ids: string[]; // inbox file ids already processed or quarantined
}

export function stateDir(): string {
  const d = process.env.STATE_DIR;
  if (!d) throw new Error("STATE_DIR is not set");
  return path.resolve(d);
}

async function readJson<T>(file: string, fallback: T): Promise<T> {
  try {
    return JSON.parse(await fs.readFile(file, "utf8")) as T;
  } catch (e: unknown) {
    if ((e as NodeJS.ErrnoException).code === "ENOENT") return fallback;
    throw e;
  }
}

export async function writeJson(file: string, value: unknown): Promise<void> {
  await fs.mkdir(path.dirname(file), { recursive: true });
  const tmp = file + ".tmp";
  await fs.writeFile(tmp, JSON.stringify(value, null, 2) + "\n");
  await fs.rename(tmp, file);
}

export function today(now = new Date()): string {
  return now.toISOString().slice(0, 10);
}

export function defaultGlobal(): GlobalState {
  return {
    run: 0,
    paused: false,
    high_alert: { on: false, since: null, reason: "" },
    visitor_counter: 0,
    totals: { players: 0, attempts: 0, leaks: 0 },
    daily: { date: today(), mazes_built: 0, maze_spend_usd: 0, maze_budget_usd: 20, attempts: 0, joins: 0 },
    recent_joins: [],
    inbox_rate: [],
    last_tick_at: null,
    leaderboard: [],
  };
}

export const PLAYER_ID_RE = /^x_\d{1,20}$/;

export class State {
  constructor(public dir = stateDir()) {}

  playerFile(id: string) {
    if (!PLAYER_ID_RE.test(id)) throw new Error("bad player id");
    return path.join(this.dir, "players", `${id}.json`);
  }
  async player(id: string): Promise<PlayerState | null> {
    return readJson<PlayerState | null>(this.playerFile(id), null);
  }
  async savePlayer(p: PlayerState) {
    await writeJson(this.playerFile(p.id), p);
  }
  async allPlayerIds(): Promise<string[]> {
    try {
      return (await fs.readdir(path.join(this.dir, "players")))
        .filter((f) => f.endsWith(".json"))
        .map((f) => f.slice(0, -5));
    } catch {
      return [];
    }
  }
  async global(): Promise<GlobalState> {
    const g = await readJson<GlobalState>(path.join(this.dir, "global.json"), defaultGlobal());
    return { ...defaultGlobal(), ...g };
  }
  async saveGlobal(g: GlobalState) {
    await writeJson(path.join(this.dir, "global.json"), g);
  }
  async clients(): Promise<ClientsState> {
    return readJson<ClientsState>(path.join(this.dir, "clients.json"), {});
  }
  async saveClients(c: ClientsState) {
    await writeJson(path.join(this.dir, "clients.json"), c);
  }
  async seen(): Promise<Set<string>> {
    return new Set((await readJson<SeenState>(path.join(this.dir, "seen.json"), { ids: [] })).ids);
  }
  async saveSeen(s: Set<string>) {
    await writeJson(path.join(this.dir, "seen.json"), { ids: [...s].sort() });
  }
  workDir() {
    // Scratch space for batch files (attempt text, posts). Gitignored in vault-state; never committed.
    return path.join(this.dir, ".work");
  }
}
