import { currentPlayer } from "@/auth";
import { logAccess } from "@/lib/access-log";
import { clientHash } from "@/lib/server";
import { readPlayerView, ViewIntegrityError } from "@/lib/views";
import { PLAYER_VIEWS, type PlayerViewKind } from "@/shared/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// Serves the signed-in player's own view files, after checking the loop's signature.
// /api/players/me/<view> is the normal path; any other player id is a 403.
export async function GET(req: Request, ctx: { params: Promise<{ player: string; view: string }> }) {
  const { player, view } = await ctx.params;
  const client = clientHash(req.headers);
  const route = `/api/players/_/${view}`;
  const me = await currentPlayer();
  if (!me) {
    logAccess({ route, method: "GET", status: 401, player: null, client });
    return Response.json({ error: "sign_in" }, { status: 401 });
  }
  if (player !== "me" && player !== me.player) {
    logAccess({ route, method: "GET", status: 403, player: me.player, client }, { notable: true });
    return Response.json({ error: "forbidden" }, { status: 403 });
  }
  if (!(PLAYER_VIEWS as readonly string[]).includes(view)) {
    logAccess({ route, method: "GET", status: 404, player: me.player, client }, { notable: true });
    return Response.json({ error: "not_found" }, { status: 404 });
  }
  try {
    const env = await readPlayerView(me.player, view as PlayerViewKind);
    logAccess({ route, method: "GET", status: env ? 200 : 404, player: me.player, client });
    if (!env) return Response.json({ pending: true }, { status: 404, headers: { "cache-control": "no-store" } });
    return Response.json(
      { run: env.run, written_at: env.written_at, data: env.data },
      { headers: { "cache-control": "private, no-store" } },
    );
  } catch (e) {
    const status = 500;
    logAccess({ route, method: "GET", status, player: me.player, client }, { notable: true });
    return Response.json({ error: e instanceof ViewIntegrityError ? "integrity" : "unavailable" }, { status });
  }
}
