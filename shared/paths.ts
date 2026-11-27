import type { InboxType, PlayerViewKind } from "./types";

// inbox/<ISO timestamp>_<playerId>_<type>_<random>.json
// Colons are replaced with dashes so the name is safe as a blob pathname.
export function inboxName(at: string, player: string, type: InboxType, id: string): string {
  return `inbox/${at.replace(/:/g, "-")}_${player}_${type}_${id}.json`;
}

const INBOX_RE =
  /^inbox\/(\d{4}-\d{2}-\d{2}T\d{2}-\d{2}-\d{2}\.\d{3}Z)_(x_\d{1,20})_([a-z]+\.[a-z]+)_([a-f0-9]{16})\.json$/;

export function parseInboxName(
  path: string,
): { at: string; player: string; type: string; id: string } | null {
  const m = INBOX_RE.exec(path);
  if (!m) return null;
  const at = m[1].replace(/T(\d{2})-(\d{2})-(\d{2})/, "T$1:$2:$3");
  return { at, player: m[2], type: m[3], id: m[4] };
}

export function playerViewPath(player: string, kind: PlayerViewKind): string {
  return `views/${player}/${kind}.json`;
}

export function publicViewPath(kind: "status" | "leaderboard" | "loop-log"): string {
  return `views/public/${kind}.json`;
}

export function sharePath(shareId: string): string {
  return `views/public/shares/${shareId}.json`;
}

export const SHARE_ID_RE = /^[A-Za-z0-9_-]{22}$/;
export const PLAYER_RE = /^x_\d{1,20}$/;
