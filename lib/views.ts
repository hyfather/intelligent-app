import "server-only";
import { playerViewPath, publicViewPath, sharePath, SHARE_ID_RE } from "@/shared/paths";
import { verifyView, ViewIntegrityError } from "@/shared/sign";
import type { PlayerViewKind, ViewEnvelope, ViewKind } from "@/shared/types";
import { alert } from "./access-log";
import { viewsPublicKey, viewsReader } from "./server";

export { ViewIntegrityError };

async function read<D>(pathname: string, kind: ViewKind, player: string): Promise<ViewEnvelope<D> | null> {
  const raw = await viewsReader().get(pathname);
  if (raw === null) return null;
  try {
    return verifyView<D>(viewsPublicKey(), raw, { kind, player });
  } catch (e) {
    if (e instanceof ViewIntegrityError) alert("view_integrity", { path: pathname, reason: e.reason });
    throw e;
  }
}

export const readPlayerView = <D>(player: string, kind: PlayerViewKind) =>
  read<D>(playerViewPath(player, kind), kind, player);

export const readPublicView = <D>(kind: "status" | "leaderboard" | "loop-log") =>
  read<D>(publicViewPath(kind), kind, "public");

export async function readShare<D>(shareId: string) {
  if (!SHARE_ID_RE.test(shareId)) return null;
  return read<D>(sharePath(shareId), "share", "public");
}

/** For pages: null when the loop hasn't written it yet or storage isn't configured. Integrity errors still throw. */
export async function tryPublic<D>(kind: "status" | "leaderboard" | "loop-log"): Promise<D | null> {
  try {
    return (await readPublicView<D>(kind))?.data ?? null;
  } catch (e) {
    if (e instanceof ViewIntegrityError) throw e;
    return null;
  }
}
