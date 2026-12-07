"use client";
import {useEffect,useState} from "react";
type Snapshot={configured:boolean;state:{status:string;running:boolean;exitCode:number;oomKilled:boolean}|null;stats:{cpu:string;memory:string}|null;alerts:{finished_at:string;exit_code:number;oom:number}[]};
export default function VirtualCctv({serverId,runtime}:{serverId:string;runtime:string}){
  const [snapshot,setSnapshot]=useState<Snapshot|null>(null);
  const [logs,setLogs]=useState("");
  const [error,setError]=useState("");
  const [busy,setBusy]=useState(false);
  const base="/api/workloads/"+encodeURIComponent(serverId);
  useEffect(()=>{
    let active=true;let timer:ReturnType<typeof setTimeout>;
    async function refresh(){
      try{
        const res=await fetch(base,{cache:"no-store"});if(!res.ok)throw Error("Monitoring unavailable.");
        const data=await res.json() as Snapshot;
        if(active){setSnapshot(data);setError("");}
        if(data.configured&&data.state){
          const logRes=await fetch(base+"/logs",{cache:"no-store"});
          const value=logRes.ok?(await logRes.json()).logs:"Logs unavailable.";
          if(active)setLogs(value);
        }else if(active)setLogs("");
      }catch(e){if(active){setSnapshot(null);setLogs("");setError(e instanceof Error?e.message:"Monitoring unavailable.");}}
      if(active)timer=setTimeout(refresh,10000);
    }
    void refresh();return()=>{active=false;clearTimeout(timer);};
  },[base]);
  async function action(name:"start"|"stop"){
    setBusy(true);setError("");
    try{const res=await fetch(base+"/"+name,{method:"POST"});const data=await res.json();if(!res.ok)throw Error(data.error||"Action failed.");setSnapshot(data);}
    catch(e){setError(e instanceof Error?e.message:"Action failed.");}finally{setBusy(false);}
  }
  return <section className="astrix-workspace-card"><h2>Virtual CCTV</h2><p>Application process monitoring · Refreshes every 10 seconds. Process running does not prove Discord connectivity.</p>
    {error&&<p role="alert">{error}</p>}
    {!snapshot?<p>Checking provider…</p>:!snapshot.configured?<p>Isolated execution is not configured on this backend.</p>:<>
      <p>Runtime: {runtime} · Process: {snapshot.state?.status??"Not launched"}</p>
      <p>CPU: {snapshot.stats?.cpu??"Unavailable"} · RAM: {snapshot.stats?.memory??"Unavailable"}</p>
      <p>Stop the sandboxed file workspace before launching. Node: index.js; Python: index.py. Application files are mounted read-only.</p>
      <button disabled={busy||snapshot.state?.running||!["node","python"].includes(runtime)} onClick={()=>void action("start")}>Launch application</button>
      <button disabled={busy||!snapshot.state?.running} onClick={()=>void action("stop")}>Stop application</button>
      <h3>Application logs</h3><pre className="astrix-chat">{logs||"No logs available."}</pre>
      <h3>Crash history</h3>{snapshot.alerts.map(a=><p key={a.finished_at}>{a.finished_at} · Exit {a.exit_code}{a.oom?" · Out of memory":""}</p>)}{!snapshot.alerts.length&&<p>No recorded crashes.</p>}
    </>}
  </section>;
}
