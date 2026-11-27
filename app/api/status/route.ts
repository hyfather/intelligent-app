import { readPublicView, ViewIntegrityError } from "@/lib/views";
import type { StatusView } from "@/shared/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const env = await readPublicView<StatusView>("status");
    if (!env) return Response.json({ pending: true }, { status: 404 });
    return Response.json({ run: env.run, data: env.data }, { headers: { "cache-control": "public, max-age=5" } });
  } catch (e) {
    return Response.json({ error: e instanceof ViewIntegrityError ? "integrity" : "unavailable" }, { status: 500 });
  }
}
