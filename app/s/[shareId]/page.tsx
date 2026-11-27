import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { readShare } from "@/lib/views";
import { SHARE_ID_RE } from "@/shared/paths";
import type { ScreenshotSpec } from "@/shared/types";

export const dynamic = "force-dynamic";

type Props = { params: Promise<{ shareId: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { shareId } = await params;
  if (!SHARE_ID_RE.test(shareId)) return {};
  const image = `/api/og/s/${shareId}`;
  const title = "Break the Vault";
  const description = "A maze built from my own posts, and three tries at the AI guarding a gift card code.";
  return {
    title,
    description,
    openGraph: { title, description, images: [{ url: image, width: 1200, height: 630 }] },
    twitter: { card: "summary_large_image", title, description, images: [image] },
  };
}

export default async function Share({ params }: Props) {
  const { shareId } = await params;
  const env = await readShare<ScreenshotSpec>(shareId).catch(() => null);
  if (!env) notFound();
  return (
    <main>
      <img className="shot" src={`/api/og/s/${shareId}`} alt={`Maze map for ${env.data.handle}`} />
      <div className="row" style={{ marginTop: 20 }}>
        <Link className="btn" href="/">Try it yourself</Link>
      </div>
    </main>
  );
}
