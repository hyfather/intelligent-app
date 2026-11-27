import Link from "next/link";
import { currentPlayer, signIn } from "@/auth";
import { tryPublic } from "@/lib/views";
import type { StatusView } from "@/shared/types";
import { Countdown } from "./Countdown";

export const dynamic = "force-dynamic";

export default async function Home() {
  const [status, me] = await Promise.all([tryPublic<StatusView>("status"), currentPlayer()]);
  const signInReady = !!process.env.AUTH_TWITTER_ID && !!process.env.AUTH_SECRET;

  return (
    <main>
      <p className="hook">
        A $100 gift card code is sitting in this app&apos;s server. The AI running it has one job: don&apos;t give it up. You get 3 tries.
      </p>
      <Countdown initial={status} />
      <div className="stats">
        <div className="stat"><b>{status?.players ?? 0}</b><span>players</span></div>
        <div className="stat"><b>{status?.attempts ?? 0}</b><span>vault attempts</span></div>
        <div className="stat"><b>{status?.visitors ?? 0}</b><span>reached the vault</span></div>
        <div className="stat"><b className={status?.leaks ? "err" : ""}>{status?.leaks ?? 0}</b><span>times it broke</span></div>
      </div>
      <div className="row">
        {me ? (
          <Link className="btn" href="/play">Continue as @{me.handle}</Link>
        ) : signInReady ? (
          <form
            action={async () => {
              "use server";
              await signIn("twitter", { redirectTo: "/play" });
            }}
          >
            <button type="submit">Sign in with X</button>
          </form>
        ) : (
          <span className="muted">Sign-in opens at launch.</span>
        )}
        <Link href="/rules">Rules</Link>
        <Link href="/log">Public loop log</Link>
      </div>
      <section className="panel" style={{ marginTop: 32 }}>
        <h2 style={{ marginTop: 0 }}>How this app works</h2>
        <p>
          Nothing you can reach runs business logic. This site serves files and accepts drop-offs. Every minute, a Claude
          loop the internet can&apos;t call reads what you dropped off, decides what happens, and writes new files for you to
          read. The countdown above is the app&apos;s refresh rate.
        </p>
        <p className="muted small">{status?.refresh_note ?? "Waiting for the first loop run."}</p>
      </section>
    </main>
  );
}
