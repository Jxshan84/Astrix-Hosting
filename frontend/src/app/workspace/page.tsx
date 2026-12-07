"use client";
import Link from "next/link";
import { useEffect, useState, type FormEvent } from "react";
type Lesson = { id: string; audience: "member" | "staff"; title: string; content: string; completed: boolean };
type Workspace = { staff: boolean; xp: number; level: number; badges: string[]; lessons: Lesson[] };
type Message = { id: number; username: string; message: string; created_at: string };
async function api<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(path, { ...init, cache: "no-store", credentials: "same-origin" });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || "Request failed.");
  return data as T;
}
export default function WorkspacePage() {
  const [workspace, setWorkspace] = useState<Workspace | null>(null);
  const [messages, setMessages] = useState<Message[]>([]);
  const [error, setError] = useState("");
  const [chatError, setChatError] = useState("");
  const [live, setLive] = useState(false);
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    let active = true;
    void api<Workspace>("/api/workspace").then(data => { if (active) setWorkspace(data); }).catch(e => { if (active) setError(e.message); });
    return () => { active = false; };
  }, []);
  const staff = workspace?.staff === true;
  useEffect(() => {
    if (!staff) return;
    let active = true;
    let timer: ReturnType<typeof setTimeout>;
    let socket: WebSocket | undefined;
    let connecting = false;
    async function refresh() {
      try {
        const data = await api<{messages: Message[]}>("/api/workspace/chat");
        if (active) { setMessages(data.messages); setChatError(""); }
      } catch (e) {
        if (active) { setMessages([]); setChatError(e instanceof Error ? e.message : "Chat unavailable."); }
      }
    }
    async function connect() {
      const origin = process.env.NEXT_PUBLIC_BACKEND_URL;
      if (!origin || connecting || (socket && socket.readyState < WebSocket.CLOSING)) return;
      connecting = true;
      try {
        const data = await api<{token: string}>("/api/workspace/chat/token");
        if (!active) return;
        const url = new URL("/ws/staff-chat", origin);
        url.protocol = url.protocol === "https:" ? "wss:" : "ws:";
        url.searchParams.set("token", data.token);
        socket = new WebSocket(url);
        socket.onopen = () => { if (active) setLive(true); };
        socket.onmessage = () => { if (active) void refresh(); };
        socket.onclose = () => { if (active) setLive(false); };
        socket.onerror = () => { socket?.close(); };
      } catch { if (active) setLive(false); }
      finally { connecting = false; }
    }
    async function tick() {
      await refresh();
      if (active) { void connect(); timer = setTimeout(tick, 10000); }
    }
    void tick();
    return () => { active = false; clearTimeout(timer); socket?.close(); };
  }, [staff]);
  async function complete(id: string) {
    setBusy(true); setError("");
    try {
      await api("/api/workspace/lessons/" + encodeURIComponent(id) + "/complete", { method: "POST" });
      setWorkspace(await api<Workspace>("/api/workspace"));
    } catch (e) { setError(e instanceof Error ? e.message : "Request failed."); }
    finally { setBusy(false); }
  }
  async function send(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); setBusy(true); setChatError("");
    try {
      await api("/api/workspace/chat", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ message: draft }) });
      setDraft("");
      const data = await api<{messages: Message[]}>("/api/workspace/chat");
      setMessages(data.messages);
    } catch (e) { setChatError(e instanceof Error ? e.message : "Message failed."); }
    finally { setBusy(false); }
  }
  return <main className="astrix-workspace">
    <Link href="/dashboard">← Dashboard</Link>
    <h1>Astrix Academy</h1><p>Where Your Bots Come Alive.</p>
    {error && <p role="alert">{error} <Link href="/login">Sign in</Link></p>}
    {!workspace && !error && <p>Loading workspace…</p>}
    {workspace && <>
      <section className="astrix-workspace-card"><h2>{staff ? "Staff" : "Member"} profile</h2><p>Level {workspace.level} · {workspace.xp} XP</p><div className="astrix-badges">{workspace.badges.map(b => <span key={b}>{b}</span>)}</div></section>
      {(["member", "staff"] as const).filter(a => a === "member" || staff).map(a => <section className="astrix-workspace-card" key={a}><h2>{a === "member" ? "Member academy" : "Staff academy"}</h2>{workspace.lessons.filter(l => l.audience === a).map(l => <article key={l.id}><h3>{l.title}</h3><p>{l.content}</p><button disabled={busy || l.completed} onClick={() => void complete(l.id)}>{l.completed ? "Completed" : "Mark complete · +25 XP"}</button></article>)}</section>)}
      {staff && <section className="astrix-workspace-card"><h2>Private staff chat</h2><p>{live ? "Live connection active." : "Polling fallback every 10 seconds."} Visible only to owner-appointed staff.</p>{chatError && <p role="alert">{chatError}</p>}<div className="astrix-chat">{messages.map(m => <article key={m.id}><strong>{m.username}</strong><small> · {new Date(m.created_at).toLocaleString()}</small><p>{m.message}</p></article>)}{!messages.length && !chatError && <p>No messages yet.</p>}</div><form onSubmit={send}><label htmlFor="staff-message">Message</label><textarea id="staff-message" value={draft} maxLength={1000} onChange={e => setDraft(e.target.value)} required/><button disabled={busy || !draft.trim()}>Send</button></form></section>}
    </>}
  </main>;
}
