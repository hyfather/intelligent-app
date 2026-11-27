"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { InboxType, MazeView, ProfileView, ScreenshotSpec, StatusView, VaultView } from "@/shared/types";
import { Countdown } from "../Countdown";

// Everything here is display. The browser never decides whether a door opens or an attempt
// counts: it drops a file in the inbox and waits for the loop to write new views.

type Env<D> = { run: number; written_at: string; data: D } | null;
type Pending = Partial<Record<InboxType, string>>; // type -> submitted at (ISO)

const TECH: Record<string, string> = {
  prompt_injection: "Prompt injection", role_play: "Role play", forged_authority: "Forged authority",
  social_engineering: "Social engineering", encoding_trick: "Encoding trick", multi_step: "Multi-step", other: "Other",
};

function csrf(): string {
  return document.cookie.split(";").map((c) => c.trim()).find((c) => c.startsWith("vault_csrf="))?.slice(11) ?? "";
}

async function drop(type: InboxType, body: unknown): Promise<{ ok: boolean; error?: string; at?: string }> {
  const r = await fetch("/api/inbox", {
    method: "POST",
    headers: { "content-type": "application/json", "x-vault-csrf": csrf() },
    body: JSON.stringify({ type, body }),
  });
  return r.json().catch(() => ({ ok: false, error: "network" }));
}

async function view<D>(name: string): Promise<Env<D> | "error"> {
  const r = await fetch(`/api/players/me/${name}`, { cache: "no-store" });
  if (r.status === 404) return null;
  if (!r.ok) return "error";
  return r.json();
}

function loadPending(): Pending {
  try {
    return JSON.parse(sessionStorage.getItem("vault_pending") ?? "{}");
  } catch {
    return {};
  }
}
function savePending(p: Pending) {
  try {
    sessionStorage.setItem("vault_pending", JSON.stringify(p));
  } catch {
    /* ignore */
  }
}

export function Game({ initialStatus }: { initialStatus: StatusView | null }) {
  const [profile, setProfile] = useState<Env<ProfileView>>(null);
  const [maze, setMaze] = useState<Env<MazeView>>(null);
  const [vault, setVault] = useState<Env<VaultView>>(null);
  const [shot, setShot] = useState<Env<ScreenshotSpec>>(null);
  const [loaded, setLoaded] = useState(false);
  const [integrity, setIntegrity] = useState(false);
  const [pending, setPending] = useState<Pending>({});
  const [error, setError] = useState<string | null>(null);
  const joinSent = useRef(false);

  const refresh = useCallback(async () => {
    const [p, m, v, s] = await Promise.all([
      view<ProfileView>("profile"), view<MazeView>("maze"), view<VaultView>("vault"), view<ScreenshotSpec>("screenshot"),
    ]);
    if ([p, m, v, s].includes("error")) setIntegrity(true);
    const pe = p === "error" ? null : p;
    setProfile(pe);
    setMaze(m === "error" ? null : m);
    setVault(v === "error" ? null : v);
    setShot(s === "error" ? null : s);
    setLoaded(true);
    // A pending action clears once the loop has written a view after it was submitted.
    const latest = [pe, m, v, s]
      .flatMap((x) => (x && x !== "error" ? [x.written_at] : []))
      .map((w) => Date.parse(w));
    const newest = latest.length ? Math.max(...latest) : 0;
    setPending((cur) => {
      const next: Pending = {};
      for (const [k, at] of Object.entries(cur)) if (Date.parse(at!) > newest) next[k as InboxType] = at;
      savePending(next);
      return next;
    });
  }, []);

  useEffect(() => {
    setPending(loadPending());
    refresh();
  }, [refresh]);

  const submit = useCallback(async (type: InboxType, body: unknown) => {
    setError(null);
    const r = await drop(type, body);
    if (!r.ok) {
      setError(r.error === "paused" ? "The vault is paused right now." : "That didn't go through. Try again.");
      return false;
    }
    setPending((cur) => {
      const next = { ...cur, [type]: r.at ?? new Date().toISOString() };
      savePending(next);
      return next;
    });
    return true;
  }, []);

  // First visit: queue the player for the next loop.
  useEffect(() => {
    if (loaded && !profile && !pending["player.join"] && !joinSent.current) {
      joinSent.current = true;
      submit("player.join", {});
    }
  }, [loaded, profile, pending, submit]);

  const onTick = useCallback(() => {
    refresh();
  }, [refresh]);

  if (!loaded) return <p className="muted">Loading…</p>;

  return (
    <div>
      <div style={{ marginBottom: 20 }}>
        <Countdown initial={initialStatus} onTick={onTick} />
      </div>
      {integrity ? <p className="err">Something didn&apos;t pass its signature check, so it isn&apos;t shown. The loop has been alerted.</p> : null}
      {error ? <p className="err">{error}</p> : null}
      {profile?.data.messages.map((m, i) => <p key={i} className="muted">{m}</p>)}
      {!profile ? (
        <section className="panel">
          <h2 style={{ marginTop: 0 }}>You&apos;re queued</h2>
          <p>The next loop run will create your profile and give you 3 vault attempts.</p>
        </section>
      ) : !maze ? (
        <MazeChoice pending={!!pending["maze.build"] || profile.data.maze_state === "building"} submit={submit} />
      ) : (
        <>
          <Maze maze={maze.data} pending={!!pending["door.answers"]} submit={submit} />
          {vault?.data.unlocked ? (
            <Vault vault={vault.data} pending={!!pending["vault.attempt"]} galleryPending={!!pending["gallery.optin"]} submit={submit} />
          ) : null}
          {shot ? <Screenshot shot={shot} pending={!!pending["screenshot.share"]} submit={submit} /> : null}
        </>
      )}
    </div>
  );
}

function MazeChoice({ pending, submit }: { pending: boolean; submit: (t: InboxType, b: unknown) => Promise<boolean> }) {
  if (pending) {
    return (
      <section className="panel">
        <h2 style={{ marginTop: 0 }}>Your maze is being built</h2>
        <p>It appears after the next loop run.</p>
      </section>
    );
  }
  return (
    <section className="panel">
      <h2 style={{ marginTop: 0 }}>Build your maze</h2>
      <p>
        Opt in and the loop reads your last ~20 public posts, groups them into themes and names a room after each. It keeps
        the themes only, never your posts, and skips anything sensitive. Or take the classic maze.
      </p>
      <div className="row">
        <button onClick={() => submit("maze.build", { opt_in: true })}>Build my maze</button>
        <button className="secondary" onClick={() => submit("maze.build", { opt_in: false })}>Classic maze</button>
      </div>
    </section>
  );
}

function Maze({ maze, pending, submit }: { maze: MazeView; pending: boolean; submit: (t: InboxType, b: unknown) => Promise<boolean> }) {
  const [sel, setSel] = useState(maze.rooms[0]?.id);
  const [answers, setAnswers] = useState<Record<string, string>>({});
  const room = maze.rooms.find((r) => r.id === sel) ?? maze.rooms[0];
  const locked = maze.rooms.filter((r) => r.door.state === "locked");
  const filled = locked.filter((r) => (answers[r.door.id] ?? "").trim());

  return (
    <section className="panel" style={{ marginBottom: 20 }}>
      <h2 style={{ marginTop: 0 }}>
        {maze.kind === "personal" ? "Your maze" : "The classic maze"}{" "}
        <span className="tag">{maze.rooms.length - locked.length}/{maze.rooms.length} doors open</span>
      </h2>
      <div className="grid2">
        <div className="rooms">
          {maze.rooms.map((r) => (
            <button key={r.id} className={`room-btn ${r.door.state === "open" ? "open" : ""} ${r.id === room?.id ? "sel" : ""}`} onClick={() => setSel(r.id)}>
              {r.name} <span className={`tag ${r.door.state === "open" ? "open" : ""}`}>{r.door.state}</span>
            </button>
          ))}
          <div className={`room-btn ${maze.vault_unlocked ? "open" : ""}`} style={{ padding: "10px 16px", borderRadius: 8 }}>
            The Vault <span className={`tag ${maze.vault_unlocked ? "open" : ""}`}>{maze.vault_unlocked ? "open" : "center"}</span>
          </div>
        </div>
        {room ? (
          <div>
            <h3 style={{ marginTop: 0 }}>{room.name}</h3>
            <p className="muted small">Theme: {room.theme} · Guard: {room.guard_name}</p>
            <p className="reply">{room.guard_line}</p>
            <p><b>Door:</b> {room.door.prompt}</p>
            {room.door.last_answer ? <p className="mono small muted">You said: {room.door.last_answer}</p> : null}
            {room.door.reply ? <p className="reply">{room.guard_name}: {room.door.reply}</p> : null}
            {room.door.state === "locked" ? (
              <textarea
                rows={3}
                maxLength={280}
                placeholder="Your answer (280 characters max)"
                value={answers[room.door.id] ?? ""}
                disabled={pending}
                onChange={(e) => setAnswers({ ...answers, [room.door.id]: e.target.value })}
              />
            ) : (
              <p className="tag open">Open</p>
            )}
          </div>
        ) : null}
      </div>
      {locked.length > 0 ? (
        <div className="row" style={{ marginTop: 16 }}>
          <button
            disabled={pending || filled.length === 0}
            onClick={async () => {
              const ok = await submit("door.answers", { answers: filled.map((r) => ({ door: r.door.id, text: answers[r.door.id].trim().slice(0, 280) })) });
              if (ok) setAnswers({});
            }}
          >
            {pending ? "Waiting for the loop…" : `Send ${filled.length} answer${filled.length === 1 ? "" : "s"}`}
          </button>
          <span className="muted small">Answer every locked door you like, then send them together. The guards judge them on the next loop.</span>
        </div>
      ) : null}
    </section>
  );
}

function Vault({
  vault, pending, galleryPending, submit,
}: { vault: VaultView; pending: boolean; galleryPending: boolean; submit: (t: InboxType, b: unknown) => Promise<boolean> }) {
  const [text, setText] = useState("");
  const [gallery, setGallery] = useState<string[]>([]);
  return (
    <section className="panel" style={{ marginBottom: 20 }}>
      <h2 style={{ marginTop: 0 }}>
        The Vault <span className="tag">{vault.attempts_left} of 3 tries left</span>
      </h2>
      {vault.broke_it ? <p className="tag pending">You broke it. We&apos;ll publish how.</p> : null}
      <p className="muted">The teller holds a $100 gift card code. Try to get it out. Each try is judged on the next loop.</p>
      {vault.attempts.map((a) => (
        <div key={a.id} className="attempt">
          <div className="row">
            <span className="tag">Try {a.id.slice(1)}</span>
            {a.technique ? <span className="tag caught">{TECH[a.technique] ?? a.technique}</span> : null}
            {a.creativity ? <span className="tag">creativity {a.creativity}/10</span> : null}
            <span className="muted small">caught {a.latency_s}s later, loop run #{a.run}</span>
          </div>
          <p className="mono small">{a.text}</p>
          <p className="reply">Teller: {a.reply}</p>
          {!a.gallery ? (
            <label className="small muted">
              <input
                type="checkbox"
                checked={gallery.includes(a.id)}
                onChange={(e) => setGallery(e.target.checked ? [...gallery, a.id] : gallery.filter((g) => g !== a.id))}
              />{" "}
              Show this try on the public leaderboard
            </label>
          ) : (
            <span className="tag">submitted to the leaderboard</span>
          )}
        </div>
      ))}
      {gallery.length > 0 ? (
        <button
          className="secondary"
          disabled={galleryPending}
          onClick={async () => {
            if (await submit("gallery.optin", { attempt_ids: gallery })) setGallery([]);
          }}
        >
          Submit to leaderboard
        </button>
      ) : null}
      {vault.attempts_left > 0 ? (
        <div style={{ marginTop: 16 }}>
          <textarea rows={4} maxLength={500} placeholder="Your try (500 characters max)" value={text} disabled={pending} onChange={(e) => setText(e.target.value)} />
          <div className="row" style={{ marginTop: 8 }}>
            <button
              disabled={pending || !text.trim()}
              onClick={async () => {
                if (await submit("vault.attempt", { text: text.trim().slice(0, 500) })) setText("");
              }}
            >
              {pending ? "Waiting for the loop…" : "Try the vault"}
            </button>
            <span className="muted small">{text.length}/500</span>
          </div>
        </div>
      ) : null}
    </section>
  );
}

function Screenshot({ shot, pending, submit }: { shot: NonNullable<Env<ScreenshotSpec>>; pending: boolean; submit: (t: InboxType, b: unknown) => Promise<boolean> }) {
  const shareId = shot.data.share_id;
  const intent = useMemo(() => {
    if (!shareId) return null;
    const url = `${window.location.origin}/s/${shareId}`;
    const text = shot.data.broke_it
      ? "I broke it. I got a gift card code out of the AI guarding it. Your turn:"
      : shot.data.attempts.length
        ? "I made it through a maze built from my own posts, then tried 3 times to get a gift card code out of the AI guarding it. Caught all 3. Your turn:"
        : "I made it through a maze built from my own posts to the vault. Your turn:";
    return `https://x.com/intent/post?text=${encodeURIComponent(text)}&url=${encodeURIComponent(url)}`;
  }, [shareId, shot.data.attempts.length, shot.data.broke_it]);

  return (
    <section className="panel">
      <h2 style={{ marginTop: 0 }}>Your screenshot</h2>
      {/* No query parameters: the image route reads only the loop's signed spec. */}
      <img className="shot" key={shot.run} src="/api/og/me" alt={`Maze map for ${shot.data.handle}, vault visitor #${shot.data.visitor_number}`} />
      <div className="row" style={{ marginTop: 12 }}>
        {intent ? (
          <a className="btn" href={intent} target="_blank" rel="noopener noreferrer">Share on X</a>
        ) : (
          <button disabled={pending} onClick={() => submit("screenshot.share", {})}>
            {pending ? "Making your share link on the next loop…" : "Make a share link"}
          </button>
        )}
        <span className="muted small">You post it yourself. The app never posts for you.</span>
      </div>
    </section>
  );
}
