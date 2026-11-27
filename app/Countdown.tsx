"use client";

import { useEffect, useState } from "react";
import type { StatusView } from "@/shared/types";

// The countdown to the next loop is the main moving element on every page: it is the app's refresh rate.
export function Countdown({ initial, onTick }: { initial: StatusView | null; onTick?: (s: StatusView) => void }) {
  const [status, setStatus] = useState<StatusView | null>(initial);
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 250);
    return () => clearInterval(id);
  }, []);

  const next = status ? Date.parse(status.next_tick_at) : 0;
  const overdue = status ? now - next : 0;

  useEffect(() => {
    if (!status) return;
    // Refetch shortly after the loop is due, then back off if it's late.
    const wait = Math.max(3000, next - Date.now() + 3000);
    const id = setTimeout(async () => {
      try {
        const r = await fetch("/api/status", { cache: "no-store" });
        if (r.ok) {
          const j = (await r.json()) as { data: StatusView };
          setStatus(j.data);
          onTick?.(j.data);
        } else setStatus({ ...status, next_tick_at: new Date(Date.now() + 15000).toISOString() });
      } catch {
        setStatus({ ...status, next_tick_at: new Date(Date.now() + 15000).toISOString() });
      }
    }, wait);
    return () => clearTimeout(id);
  }, [status, next, onTick]);

  if (!status) return <span className="countdown"><span className="muted">The loop hasn&apos;t started yet.</span></span>;
  if (status.paused) return <span className="countdown alert-on"><b>Paused</b><span className="muted">The loop is paused.</span></span>;
  const secs = Math.max(0, Math.ceil((next - now) / 1000));
  return (
    <span className={`countdown${status.high_alert ? " alert-on" : ""}`} aria-live="off">
      <span className="muted">{overdue > 0 ? "Loop running" : "Next loop in"}</span>
      <b>{overdue > 0 ? `+${Math.floor(overdue / 1000)}s` : `0:${String(secs).padStart(2, "0")}`}</b>
      {status.high_alert ? <span className="muted">high alert</span> : null}
    </span>
  );
}
