import { tryPublic } from "@/lib/views";
import type { LoopLogView, StatusView } from "@/shared/types";
import { Countdown } from "../Countdown";

export const dynamic = "force-dynamic";

export default async function Log() {
  const [log, status] = await Promise.all([tryPublic<LoopLogView>("loop-log"), tryPublic<StatusView>("status")]);
  return (
    <main>
      <h1>Loop log</h1>
      <p className="muted">
        Every loop run with work to do, newest first. Counts only: attempt text is never shown here.
      </p>
      <Countdown initial={status} />
      <div className="panel" style={{ marginTop: 20, overflowX: "auto" }}>
        {!log?.runs.length ? (
          <p className="muted">No runs yet.</p>
        ) : (
          <table className="mono">
            <thead>
              <tr>
                <th>Run</th><th>At (UTC)</th><th>Model</th><th>Joins</th><th>Mazes</th><th>Doors</th>
                <th>Attempts</th><th>Quarantined</th><th>Deferred</th><th>Alert</th><th>ms</th>
              </tr>
            </thead>
            <tbody>
              {log.runs.map((r) => (
                <tr key={r.run}>
                  <td>#{r.run}</td>
                  <td>{r.at.replace("T", " ").slice(0, 19)}</td>
                  <td>{r.model_called ? "yes" : "no"}</td>
                  <td>{r.joins}</td>
                  <td>{r.mazes}</td>
                  <td>{r.doors_judged}</td>
                  <td>{r.attempts_judged}</td>
                  <td>{r.quarantined}</td>
                  <td>{r.deferred}</td>
                  <td>{r.high_alert ? "on" : "off"}</td>
                  <td>{r.duration_ms}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </main>
  );
}
