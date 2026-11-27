import { redirect } from "next/navigation";
import { currentPlayer, signOut } from "@/auth";
import { tryPublic } from "@/lib/views";
import type { StatusView } from "@/shared/types";
import { Game } from "./Game";

export const dynamic = "force-dynamic";

export default async function Play() {
  const me = await currentPlayer();
  if (!me) redirect("/");
  const status = await tryPublic<StatusView>("status");
  return (
    <main>
      <div className="row" style={{ justifyContent: "space-between", marginBottom: 16 }}>
        <span className="muted">Signed in as @{me.handle}</span>
        <form
          action={async () => {
            "use server";
            await signOut({ redirectTo: "/" });
          }}
        >
          <button type="submit" className="secondary">Sign out</button>
        </form>
      </div>
      <Game initialStatus={status} />
    </main>
  );
}
