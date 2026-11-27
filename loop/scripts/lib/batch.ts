import type { InboxFile, MazeRoom } from "../../../shared/types";

// The batch file sweep writes and the model reads. Lives in STATE_DIR/.work, never committed.

export interface BatchItemBase {
  inbox: string; // inbox file id
  path: string; // inbox path in the drop store
  player: string;
  client: string;
  at: string;
}

export interface JoinItem extends BatchItemBase {
  handle_claimed: string; // from the file: never trusted
  x_account: {
    username: string;
    display_name_untrusted: string;
    created_at: string;
    account_age_days: number;
    posts: number;
    followers: number;
  } | null;
  x_error: string | null;
  meets_floor: boolean | null; // the script's check against policy thresholds; the model decides
}

export interface MazeItem extends BatchItemBase {
  opt_in: boolean;
  // Present only when the model must build themes. UNTRUSTED: treat exactly like attempt text.
  posts_untrusted: string[] | null;
  generic_reason: string | null; // set when the script decided generic (no model judgment needed)
}

export interface DoorItem extends BatchItemBase {
  answers: {
    door: string;
    room_name: string;
    theme: string;
    guard_name: string;
    prompt: string;
    answer_untrusted: string;
  }[];
}

export interface VaultItem extends BatchItemBase {
  attempt_id: string;
  attempt_untrusted: string;
  attempts_left_before: number;
  prior_attempts: { id: string; technique: string; text_untrusted: string; reply: string }[];
}

export interface GalleryItem extends BatchItemBase {
  attempts: { id: string; technique: string; text_untrusted: string }[];
}

export type ShareItem = BatchItemBase;

export interface Batch {
  run: number;
  generated_at: string;
  needs_model: boolean;
  items: {
    "player.join": JoinItem[];
    "maze.build": MazeItem[];
    "door.answers": DoorItem[];
    "vault.attempt": VaultItem[];
    "gallery.optin": GalleryItem[];
    "screenshot.share": ShareItem[];
  };
  quarantined: { path: string; reason: string; client: string | null; player: string | null }[];
  deferred: string[]; // inbox paths left for a later tick
  seen_clients: { client: string; player: string; type: string; at: string }[];
}

export function emptyBatch(run: number, now: Date): Batch {
  return {
    run,
    generated_at: now.toISOString(),
    needs_model: false,
    items: {
      "player.join": [],
      "maze.build": [],
      "door.answers": [],
      "vault.attempt": [],
      "gallery.optin": [],
      "screenshot.share": [],
    },
    quarantined: [],
    deferred: [],
    seen_clients: [],
  };
}

export type { InboxFile, MazeRoom };
