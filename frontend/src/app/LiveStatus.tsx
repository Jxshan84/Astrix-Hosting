"use client";
import { useEffect, useState } from "react";
type Status = { api: string; database: string; hosting: string };
export default function LiveStatus() {
  const [status, setStatus] = useState<Status | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    async function refresh() {
      try {
        const response = await fetch("/api/status", { cache: "no-store", signal: controller.signal });
        const data = await response.json();
        if (!["operational", "degraded"].includes(data.api)) throw new Error("Invalid status");
        if (!controller.signal.aborted) { setStatus(data); setFailed(false); }
      } catch { if (!controller.signal.aborted) { setStatus(null); setFailed(true); } }
      if (!controller.signal.aborted) timer = setTimeout(refresh, 30000);
    }
    void refresh();
    return () => { controller.abort(); clearTimeout(timer); };
  }, []);
  const fallback = failed ? "Unable to verify" : "Checking…";
  const items = [["Hosting API", status?.api ?? fallback], ["Database", status?.database ?? fallback], ["Hosting provider", status?.hosting ?? fallback]];
  return <section id="status" className="site-section">
    <div className="section-heading"><span>ASTRIX STATUS</span><h2>Live service checks</h2><p>Provider connectivity does not confirm individual bot uptime.</p></div>
    <div className="status-grid" aria-live="polite">{items.map(([name, value]) => <div className="status-card" key={name}><div><strong>{name}</strong><small>{value}</small></div><span aria-hidden="true" className={["operational","reachable","connected"].includes(value) ? "status-dot" : "astrix-status-unknown"}/></div>)}</div>
  </section>;
}
