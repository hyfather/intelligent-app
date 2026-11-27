import { currentPlayer } from "@/auth";
import { renderScreenshot } from "@/lib/og";
import { readPlayerView } from "@/lib/views";
import type { ScreenshotSpec } from "@/shared/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// Takes no query parameters: the image comes only from the player's verified screenshot.json.
export async function GET() {
  const me = await currentPlayer();
  if (!me) return new Response("sign in", { status: 401 });
  try {
    const env = await readPlayerView<ScreenshotSpec>(me.player, "screenshot");
    if (!env) return new Response("not yet", { status: 404 });
    const img = renderScreenshot(env.data);
    img.headers.set("cache-control", "private, no-store");
    return img;
  } catch {
    return new Response("unavailable", { status: 500 });
  }
}
