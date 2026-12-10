"use client";
import Link from "next/link";
import {useCallback,useEffect,useRef,useState,type FormEvent} from "react";
import SupportContacts from "./contacts";
export type Kind="standard"|"bug"|"premium";
type Ticket={id:number;ticket_code:string;subject:string;user_name:string;kind:Kind;category:string;priority:string;status:string;assigned_user_id:number|null;assigned_name:string|null;unread:number;updated_at:string;severity:string|null};
type Cap={staff:boolean;owner:boolean;premium:boolean};
export async function supportApi<T>(path:string,init?:RequestInit):Promise<T>{
 const r=await fetch("/api/support/tickets"+path,{...init,cache:"no-store",credentials:"same-origin"});
 const d=await r.json();if(!r.ok)throw Error(d.error||"Support unavailable.");return d as T;
}
export const kindTitles={standard:"Support tickets",bug:"Bug reports",premium:"Premium support"};
export const statuses=["open","pending","in-progress","resolved","closed"];
const categories=["general","hosting","billing","technical","account"];
const sections=["homepage","auth","dashboard","server","console","files","support","billing","staff","other"];
export async function uploadSupportFile(code:string,file:File){
 if(file.size>2*1024*1024)throw Error("Each attachment must be at most 2 MB.");
 await supportApi("/"+encodeURIComponent(code)+"/attachments",{method:"POST",headers:{"Content-Type":file.type,"X-File-Name":file.name},body:file});
}
export default function SupportCenter({kind="standard",staffMode=false}:{kind?:Kind;staffMode?:boolean}){
 const [cap,setCap]=useState<Cap|null>(null),[tickets,setTickets]=useState<Ticket[]>([]);
 const [error,setError]=useState(""),[notice,setNotice]=useState(""),[loading,setLoading]=useState(true),[busy,setBusy]=useState(false);
 const [filter,setFilter]=useState(staffMode?"":"all"),[status,setStatus]=useState(""),[assignment,setAssignment]=useState(""),[query,setQuery]=useState("");
 const requestId=useRef(0);
 const load=useCallback(async()=>{
   const current=++requestId.current;
   try{
    const c=await supportApi<Cap>("/capabilities");if(current!==requestId.current)return;setCap(c);
    if(staffMode&&!c.staff){setTickets([]);throw Error("Support staff permission required.");}
    const path=staffMode?"/staff/queue?"+new URLSearchParams({kind:filter,status,assignment,q:query}):"?kind="+kind;
    const data=await supportApi<{tickets:Ticket[]}>(path);if(current!==requestId.current)return;setTickets(data.tickets);setError("");
   }catch(e){if(current!==requestId.current)return;setTickets([]);setError(e instanceof Error?e.message:"Support unavailable.");}
   finally{if(current===requestId.current)setLoading(false);}
 },[staffMode,kind,filter,status,assignment,query]);
 useEffect(()=>{void load();const timer=setInterval(()=>void load(),15000);return()=>{clearInterval(timer);requestId.current++;};},[load]);
 async function create(e:FormEvent<HTMLFormElement>){
  e.preventDefault();setBusy(true);setError("");setNotice("");
  const form=e.currentTarget,data=new FormData(form);
  try{
   const result=await supportApi<{ticket:{ticketCode:string}}>("/",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({kind,subject:data.get("subject"),message:data.get("message"),category:data.get("category")||"technical",severity:data.get("severity"),affectedSection:data.get("affectedSection"),steps:data.get("steps")})});
   const code=result.ticket.ticketCode;setNotice("Created "+code);
   let uploadError="";
   for(const file of data.getAll("attachments")){if(file instanceof File&&file.size){try{await uploadSupportFile(code,file);}catch(err){uploadError="Request created, but an attachment failed: "+(err instanceof Error?err.message:"Upload failed");break;}}}
   form.reset();await load();if(uploadError)setNotice("Created "+code+". "+uploadError+" Open the request to retry the upload.");
  }catch(err){setError(err instanceof Error?err.message:"Creation failed.");}finally{setBusy(false);}
 }
 return <main className="obsidian-shell support-hub">
  <div className="obsidian-kicker">ASTRIX OBSIDIAN / {staffMode?"STAFF OPERATIONS":"SUPPORT CENTER"}</div>
  <header className="obsidian-heading"><div><h1>{staffMode?"Support operations":kindTitles[kind]}</h1><p>{staffMode?"Manage the request queue and private case histories.":"Your requests, replies and updates — directly inside Astrix."}</p></div><Link className="obsidian-button secondary" href={staffMode?"/workspace":"/dashboard"}>← {staffMode?"Staff portal":"Dashboard"}</Link></header>
  {!staffMode&&<><nav className="obsidian-tabs" aria-label="Support channels"><Link href="/support" aria-current={kind==="standard"?"page":undefined}>Tickets</Link><Link href="/support/bugs" aria-current={kind==="bug"?"page":undefined}>Bug reports</Link><Link href="/support/premium" aria-current={kind==="premium"?"page":undefined}>Premium support</Link>{cap?.staff&&<Link href="/support/dashboard">Staff queue</Link>}</nav><section className="obsidian-panel"><h2>Other contact options</h2><SupportContacts/></section></>}
  {staffMode&&cap?.staff&&<nav className="obsidian-tabs"><Link href="/support/appeals">Appeal review</Link>{cap.owner&&<Link href="/owner">Owner controls</Link>}</nav>}
  {loading&&<p className="obsidian-loading" role="status">Loading support workspace…</p>}
  {error&&<p className="obsidian-alert" role="alert">{error} {!cap&&<Link href="/login">Sign in</Link>}</p>}
  {notice&&<p role="status">{notice}</p>}
  {cap&&!staffMode&&(kind!=="premium"||cap.premium)&&<section className="obsidian-panel"><h2>{kind==="bug"?"Report a bug":kind==="premium"?"Create priority request":"Create a support ticket"}</h2>{kind==="premium"&&<span className="obsidian-pill">Verified Premium member</span>}
  <form className="obsidian-form" onSubmit={create}>
   <label>{kind==="bug"?"Bug title":"Subject"}<input name="subject" maxLength={160} required/></label>
   {kind==="bug"?<><div className="obsidian-form-grid"><label>Severity<select name="severity">{["low","medium","high","critical"].map(x=><option key={x}>{x}</option>)}</select></label><label>Affected section<select name="affectedSection">{sections.map(x=><option key={x}>{x}</option>)}</select></label></div><label>Steps to reproduce<textarea name="steps" maxLength={5000} required rows={4}/></label></>:<label>Category<select name="category">{categories.map(x=><option key={x}>{x}</option>)}</select></label>}
   <label>Description<textarea name="message" maxLength={10000} required rows={5}/></label>
   <label>Screenshots or attachments (PNG, JPEG, WebP, PDF; 2 MB each)<input name="attachments" type="file" multiple accept="image/png,image/jpeg,image/webp,application/pdf"/></label>
   <button className="obsidian-button" disabled={busy}>{busy?"Submitting…":"Submit request"}</button>
  </form></section>}
  {cap&&!staffMode&&kind==="premium"&&!cap.premium&&<section className="obsidian-panel"><h2>Premium members only</h2><p>Active Premium membership is required for new priority requests. Existing requests remain available in read-only history.</p><Link href="/billing">View billing</Link> · <Link href="/support">Standard support</Link></section>}
  {cap&&(!staffMode||cap.staff)&&<section className="obsidian-panel"><div className="obsidian-heading"><h2>{staffMode?"Request queue":"Your request history"}</h2><button onClick={()=>void load()}>Refresh</button></div>
  {staffMode&&<div className="obsidian-form-grid"><label>Search<input value={query} onChange={e=>setQuery(e.target.value)} placeholder="ID, subject or user"/></label><label>Type<select value={filter} onChange={e=>setFilter(e.target.value)}><option value="">All types</option>{Object.entries(kindTitles).map(([k,v])=><option key={k} value={k}>{v}</option>)}</select></label><label>Status<select value={status} onChange={e=>setStatus(e.target.value)}><option value="">All statuses</option>{statuses.map(x=><option key={x}>{x}</option>)}</select></label><label>Assignment<select value={assignment} onChange={e=>setAssignment(e.target.value)}><option value="">All</option><option value="mine">Assigned to me</option><option value="unassigned">Unassigned</option></select></label></div>}
  <div className="obsidian-request-list">{tickets.map(t=><Link className="obsidian-request" href={"/support/request/"+encodeURIComponent(t.ticket_code)} key={t.id}><div><span className="obsidian-kicker">{t.kind} · {t.category}</span><h3>{t.subject}</h3><small>{t.ticket_code}</small>{staffMode&&<p>{t.user_name} · {t.assigned_name??"Unassigned"}</p>}</div><div className="obsidian-request-meta"><span className="obsidian-pill">{t.status}</span>{t.priority==="priority"&&<span className="obsidian-pill premium">Priority</span>}{t.unread>0&&<span className="obsidian-pill">{t.unread} unread</span>}{t.severity&&<span>{t.severity} severity</span>}</div></Link>)}</div>
  {!tickets.length&&!loading&&!error&&<p>No requests yet.</p>}</section>}
 </main>;
}
