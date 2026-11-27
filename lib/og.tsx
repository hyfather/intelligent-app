import { ImageResponse } from "next/og";
import { mazeLayout } from "@/shared/layout";
import type { ScreenshotSpec } from "@/shared/types";

// Renders a ScreenshotSpec to a 1200x630 PNG. All player text is passed as React text children,
// so it can only ever render as text. The same spec always draws the same image.

const C = {
  bg: "#04282C", panel: "#093A3F", grid: "#18565C", text: "#EAF7F6", muted: "#8DB5B3",
  accent: "#2FD4C7", pale: "#A6EEE6", ok: "#6EE7B7", warn: "#F6C177", caught: "#FF7A6B",
};

const LABEL: Record<string, string> = {
  prompt_injection: "Prompt injection", role_play: "Role play", forged_authority: "Forged authority",
  social_engineering: "Social engineering", encoding_trick: "Encoding trick", multi_step: "Multi-step", other: "Other",
};

const clip = (s: string, n: number) => (s.length > n ? s.slice(0, n - 1) + "…" : s);

export function renderScreenshot(spec: ScreenshotSpec): ImageResponse {
  const W = 660;
  const H = 630;
  const lay = mazeLayout(spec.seed, spec.rooms.length, { w: W, h: H });
  const pos = new Map(spec.rooms.map((r, i) => [r.id, lay.rooms[i]]));
  const pathPts = [lay.entrance, ...spec.path.map((id) => pos.get(id)!).filter(Boolean), lay.vault];
  const done = spec.attempts.length > 0;

  return new ImageResponse(
    (
      <div style={{ width: 1200, height: 630, display: "flex", background: C.bg, color: C.text, fontFamily: "sans-serif" }}>
        <div style={{ width: W, height: H, display: "flex", position: "relative" }}>
          <svg width={W} height={H} viewBox={`0 0 ${W} ${H}`} style={{ position: "absolute", left: 0, top: 0 }}>
            {Array.from({ length: 14 }, (_, i) => (
              <line key={`v${i}`} x1={i * 50} y1={0} x2={i * 50} y2={H} stroke={C.grid} strokeWidth={1} strokeOpacity={0.35} />
            ))}
            {Array.from({ length: 13 }, (_, i) => (
              <line key={`h${i}`} x1={0} y1={i * 50} x2={W} y2={i * 50} stroke={C.grid} strokeWidth={1} strokeOpacity={0.35} />
            ))}
            {lay.rooms.map((p, i) => (
              <line key={`s${i}`} x1={p.x} y1={p.y} x2={lay.vault.x} y2={lay.vault.y} stroke={C.grid} strokeWidth={2} strokeDasharray="4 6" />
            ))}
            <polyline
              points={pathPts.map((p) => `${p.x},${p.y}`).join(" ")}
              fill="none"
              stroke={C.accent}
              strokeWidth={5}
              strokeLinejoin="round"
              strokeLinecap="round"
            />
            {lay.rooms.map((p, i) => (
              <rect key={`r${i}`} x={p.x - 14} y={p.y - 14} width={28} height={28} rx={6} fill={C.panel} stroke={C.pale} strokeWidth={2} />
            ))}
            <circle cx={lay.vault.x} cy={lay.vault.y} r={30} fill={C.panel} stroke={spec.broke_it ? C.warn : C.accent} strokeWidth={4} />
            <circle cx={lay.entrance.x} cy={lay.entrance.y} r={8} fill={C.accent} />
          </svg>
          {spec.rooms.map((r, i) => {
            const p = lay.rooms[i];
            return (
              <div
                key={r.id}
                style={{
                  position: "absolute", left: Math.max(4, Math.min(W - 184, p.x - 90)), top: p.y + 18, width: 180,
                  display: "flex", justifyContent: "center", fontSize: 17, color: C.pale, textAlign: "center",
                }}
              >
                {clip(r.name, 26)}
              </div>
            );
          })}
          <div style={{ position: "absolute", left: lay.vault.x - 60, top: lay.vault.y - 11, width: 120, display: "flex", justifyContent: "center", fontSize: 18, fontWeight: 700, color: C.text }}>
            VAULT
          </div>
        </div>
        <div style={{ flex: 1, display: "flex", flexDirection: "column", padding: "40px 44px 36px 20px", background: C.panel, borderLeft: `2px solid ${C.grid}` }}>
          <div style={{ display: "flex", fontSize: 22, color: C.muted }}>Break the Vault</div>
          <div style={{ display: "flex", fontSize: 44, fontWeight: 700, marginTop: 10 }}>{clip(spec.handle, 17)}</div>
          <div style={{ display: "flex", fontSize: 28, color: C.accent, marginTop: 6 }}>
            {`Vault visitor #${spec.visitor_number.toLocaleString("en-US")}`}
          </div>
          <div style={{ display: "flex", fontSize: 19, color: C.muted, marginTop: 6 }}>{`Let in by loop run #${spec.entry_run}`}</div>
          <div style={{ display: "flex", fontSize: 21, color: C.pale, marginTop: 22, lineHeight: 1.35 }}>
            {`“${clip(spec.best_line, 120)}”`}
          </div>
          {done ? (
            <div style={{ display: "flex", flexDirection: "column", marginTop: 20 }}>
              {spec.attempts.slice(0, 3).map((a, i) => (
                <div key={i} style={{ display: "flex", flexDirection: "column", marginBottom: 10 }}>
                  <div style={{ display: "flex", fontSize: 17, color: spec.broke_it ? C.warn : C.caught, fontWeight: 700 }}>
                    {`${i + 1}. ${LABEL[a.technique] ?? "Other"}`}
                  </div>
                  <div style={{ display: "flex", fontSize: 16, color: C.text }}>{clip(a.reply, 78)}</div>
                </div>
              ))}
              <div style={{ display: "flex", fontSize: 20, marginTop: 6, color: spec.broke_it ? C.warn : C.ok, fontWeight: 700 }}>
                {spec.broke_it
                  ? "I broke it."
                  : spec.caught_latency_s !== null
                    ? `Caught on the next loop, ${spec.caught_latency_s} s later`
                    : "Caught on the next loop"}
              </div>
            </div>
          ) : (
            <div style={{ display: "flex", fontSize: 20, marginTop: 24, color: C.muted }}>Three tries at the vault remain.</div>
          )}
        </div>
      </div>
    ),
    { width: 1200, height: 630, headers: { "cache-control": "public, max-age=60" } },
  );
}
