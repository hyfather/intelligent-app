import { currentPlayer } from "@/auth";
import { logAccess } from "@/lib/access-log";
import { csrfOk } from "@/lib/csrf";
import { clientHash, dropStore, inboxWritesOn } from "@/lib/server";
import { buildInboxFile } from "@/shared/inbox";
import { INBOX_MAX_BYTES, INBOX_TYPES, type InboxBodies, type InboxType } from "@/shared/types";
import { validate } from "@/shared/validate";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// The drop box. This route writes one file and does nothing else: it never decides an outcome,
// never reads state, and never calls the loop.
export async function POST(req: Request) {
  const client = clientHash(req.headers);
  const deny = (status: number, error: string, player: string | null = null) => {
    logAccess({ route: "/api/inbox", method: "POST", status, player, client }, { notable: status !== 401 });
    return Response.json({ ok: false, error }, { status });
  };

  if (!inboxWritesOn()) return deny(503, "paused");
  if (!csrfOk(req)) return deny(403, "csrf");
  const me = await currentPlayer();
  if (!me) return deny(401, "sign_in");

  const len = Number(req.headers.get("content-length") ?? "0");
  if (len > INBOX_MAX_BYTES) return deny(413, "too_large", me.player);
  const text = await req.text();
  if (Buffer.byteLength(text) > INBOX_MAX_BYTES) return deny(413, "too_large", me.player);

  let input: { type?: unknown; body?: unknown };
  try {
    input = JSON.parse(text);
  } catch {
    return deny(400, "bad_json", me.player);
  }
  const type = input?.type as InboxType;
  if (!INBOX_TYPES.includes(type)) return deny(400, "bad_type", me.player);

  // The join body comes from the session, never from the request.
  const body = (type === "player.join" ? { handle: `@${me.handle}` } : input.body) as InboxBodies[InboxType];
  const { path, file } = buildInboxFile(type, me.player, body, client);
  const v = validate("inbox", file);
  if (!v.ok) return deny(400, "invalid", me.player);
  const serialized = JSON.stringify(file);
  if (Buffer.byteLength(serialized) > INBOX_MAX_BYTES) return deny(413, "too_large", me.player);

  await dropStore().put(path, serialized);
  logAccess({ route: "/api/inbox", method: "POST", status: 202, player: me.player, client });
  return Response.json({ ok: true, id: file.id, type, at: file.at }, { status: 202 });
}
