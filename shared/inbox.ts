import { randomBytes } from "node:crypto";
import { inboxName } from "./paths";
import type { InboxBodies, InboxFile, InboxType } from "./types";

export function buildInboxFile<T extends InboxType>(
  type: T,
  player: string,
  body: InboxBodies[T],
  client: string,
  now = new Date(),
): { path: string; file: InboxFile<T> } {
  const file: InboxFile<T> = {
    v: 1,
    id: randomBytes(8).toString("hex"),
    type,
    player,
    at: now.toISOString(),
    client,
    body,
  };
  return { path: inboxName(file.at, player, type, file.id), file };
}
