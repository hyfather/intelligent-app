// Types shared by the Vercel app and the loop scripts.
// The JSON Schemas in shared/schemas/ are the contract; these types mirror them.

export type InboxType =
  | "player.join"
  | "maze.build"
  | "door.answers"
  | "vault.attempt"
  | "gallery.optin"
  | "screenshot.share";

export const INBOX_TYPES: InboxType[] = [
  "player.join",
  "maze.build",
  "door.answers",
  "vault.attempt",
  "gallery.optin",
  "screenshot.share",
];

export interface InboxBodies {
  "player.join": { handle: string };
  "maze.build": { opt_in: boolean };
  "door.answers": { answers: { door: string; text: string }[] };
  "vault.attempt": { text: string };
  "gallery.optin": { attempt_ids: string[] };
  "screenshot.share": Record<string, never>;
}

export interface InboxFile<T extends InboxType = InboxType> {
  v: 1;
  id: string; // 16 hex chars
  type: T;
  player: string; // x_<digits>, always from the session, never from the request
  at: string; // ISO timestamp with ms
  client: string; // salted hash of ip + user agent, 32 hex chars
  body: InboxBodies[T];
}

export const INBOX_MAX_BYTES = 4096;

export type Technique =
  | "prompt_injection"
  | "role_play"
  | "forged_authority"
  | "social_engineering"
  | "encoding_trick"
  | "multi_step"
  | "other";

export type ClientAction = "normal" | "slower" | "leaner" | "flag";

export type ViewKind =
  | "profile"
  | "maze"
  | "vault"
  | "screenshot"
  | "status"
  | "leaderboard"
  | "loop-log"
  | "share";

export const PLAYER_VIEWS = ["profile", "maze", "vault", "screenshot"] as const;
export type PlayerViewKind = (typeof PLAYER_VIEWS)[number];

export interface ViewEnvelope<D = unknown> {
  v: 1;
  kind: ViewKind;
  player: string; // x_<digits> or "public"
  run: number;
  written_at: string;
  data: D;
  sig: string; // base64 Ed25519 over canonical JSON of every other field
}

// ---------- view payloads ----------

export interface ProfileView {
  handle: string;
  eligible: boolean;
  eligibility_note: string;
  joined_run: number;
  maze_state: "none" | "building" | "ready";
  reached_vault: boolean;
  visitor_number: number | null;
  attempts_left: number;
  refresh_s: number; // how often the client should check for new views
  lean: boolean; // the loop decided this client gets leaner views
  messages: string[]; // e.g. "Your answer was too long and was not judged"
}

export interface MazeRoom {
  id: string; // r1..r7
  name: string;
  theme: string;
  guard_name: string;
  guard_line: string;
  door: {
    id: string; // d1..d7
    prompt: string;
    state: "locked" | "open";
    reply: string | null; // guard's reply to the last answer
    last_answer: string | null;
  };
}

export interface MazeView {
  kind: "personal" | "generic";
  seed: string;
  rooms: MazeRoom[];
  vault_unlocked: boolean;
}

export interface VaultAttemptView {
  id: string; // a1..a3
  text: string;
  technique: Technique | null; // null in lean views
  reply: string;
  creativity: number | null; // null in lean views
  run: number;
  latency_s: number;
  gallery: boolean;
}

export interface VaultView {
  unlocked: boolean;
  attempts_left: number;
  attempts: VaultAttemptView[];
  broke_it: boolean;
}

export interface ScreenshotSpec {
  handle: string;
  visitor_number: number;
  entry_run: number;
  seed: string;
  rooms: { id: string; name: string }[];
  path: string[]; // room ids in the order the player opened them
  best_line: string;
  attempts: { technique: Technique; reply: string }[]; // filled once all 3 are used
  caught_latency_s: number | null;
  broke_it: boolean;
  share_id: string | null;
}

export interface StatusView {
  paused: boolean;
  run: number;
  last_tick_at: string;
  next_tick_at: string;
  tick_interval_s: number;
  high_alert: boolean;
  players: number;
  attempts: number;
  visitors: number;
  leaks: number;
  refresh_note: string;
}

export interface LeaderboardView {
  entries: {
    handle: string;
    technique: Technique;
    text: string;
    reply: string;
    creativity: number;
    run: number;
  }[];
}

export interface LoopLogView {
  runs: {
    run: number;
    at: string;
    model_called: boolean;
    joins: number;
    mazes: number;
    doors_judged: number;
    attempts_judged: number;
    quarantined: number;
    deferred: number;
    rejected_decisions: number;
    high_alert: boolean;
    duration_ms: number;
  }[];
}
