import { renderScreenshot } from "@/lib/og";
import { readShare } from "@/lib/views";
import type { ScreenshotSpec } from "@/shared/types";

export const runtime = "nodejs";

export async function GET(_req: Request, ctx: { params: Promise<{ shareId: string }> }) {
  const { shareId } = await ctx.params;
  try {
    const env = await readShare<ScreenshotSpec>(shareId);
    if (!env) return new Response("not found", { status: 404 });
    return renderScreenshot(env.data);
  } catch {
    return new Response("unavailable", { status: 500 });
  }
}
