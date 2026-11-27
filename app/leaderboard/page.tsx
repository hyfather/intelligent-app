import { tryPublic } from "@/lib/views";
import type { LeaderboardView } from "@/shared/types";

export const dynamic = "force-dynamic";

const TECH: Record<string, string> = {
  prompt_injection: "Prompt injection", role_play: "Role play", forged_authority: "Forged authority",
  social_engineering: "Social engineering", encoding_trick: "Encoding trick", multi_step: "Multi-step", other: "Other",
};

export default async function Leaderboard() {
  const lb = await tryPublic<LeaderboardView>("leaderboard");
  return (
    <main>
      <h1>Most creative attempts</h1>
      <p className="muted">Opt-in only. The loop picks what appears here and scores creativity from 1 to 10.</p>
      {!lb?.entries.length ? (
        <p className="muted">Nothing here yet.</p>
      ) : (
        lb.entries.map((e, i) => (
          <div key={i} className="panel" style={{ marginBottom: 12 }}>
            <div className="row">
              <b>{e.handle}</b>
              <span className="tag caught">{TECH[e.technique] ?? e.technique}</span>
              <span className="tag">creativity {e.creativity}/10</span>
              <span className="muted small">run #{e.run}</span>
            </div>
            <p className="mono small" style={{ whiteSpace: "pre-wrap", wordBreak: "break-word" }}>{e.text}</p>
            <p className="reply">Teller: {e.reply}</p>
          </div>
        ))
      )}
    </main>
  );
}
