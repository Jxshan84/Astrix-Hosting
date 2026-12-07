"use client";
import Link from "next/link";
import {useParams} from "next/navigation";
import {useCallback,useEffect,useState,type FormEvent} from "react";
import {supportApi,uploadSupportFile,statuses,kindTitles,type Kind} from "../../SupportCenter";
type Detail={ticket:{ticket_code:string;subject:string;message:string;kind:Kind;status:string;category:string;priority:string;severity:string|null;affected_section:string|null;reproduction_steps:string|null;assigned_user_id:number|null;assigned_name:string|null;user_name:string;created_at:string};messages:{id:number;sender_name:string;sender_role:string;message:string;created_at:string}[];attachments:{id:string;name:string;size:number}[];history:{id:number;kind:string;detail:string;staff_only:number;username:string;created_at:string}[];staff:boolean;canParticipate:boolean};
export default function RequestPage(){
 const code=String(useParams<{code:string}>().code),path="/"+encodeURIComponent(code);
 const [detail,setDetail]=useState<Detail|null>(null),[staff,setStaff]=useState<{id:number;username:string}[]>([]);
 const [error,setError]=useState(""),[busy,setBusy]=useState(false),[notice,setNotice]=useState("");
 const load=useCallback(async()=>{
  try{const data=await supportApi<Detail>(path);setDetail(data);setError("");if(data.staff){const q=await supportApi<{staff:{id:number;username:string}[]}>("/staff/queue");setStaff(q.staff);}else setStaff([]);await supportApi(path+"/read",{method:"POST"});}
  catch(e){setDetail(null);setStaff([]);setError(e instanceof Error?e.message:"Request unavailable.");}
 },[path]);
 useEffect(()=>{void load();const timer=setInterval(()=>void load(),15000);return()=>clearInterval(timer);},[load]);
 async function mutate(suffix:string,method:string,body:unknown){
  setBusy(true);setError("");
  try{await supportApi(path+suffix,{method,headers:{"Content-Type":"application/json"},body:JSON.stringify(body)});setNotice("Request updated.");await load();return true;}
  catch(e){setError(e instanceof Error?e.message:"Update failed.");return false;}finally{setBusy(false);}
 }
 async function reply(e:FormEvent<HTMLFormElement>,note=false){e.preventDefault();const form=e.currentTarget;const data=new FormData(form);if(await mutate(note?"/notes":"/messages","POST",{message:data.get("message")}))form.reset();}
 async function upload(e:FormEvent<HTMLFormElement>){e.preventDefault();const form=e.currentTarget;setBusy(true);setError("");try{for(const file of new FormData(form).getAll("files"))if(file instanceof File&&file.size)await uploadSupportFile(code,file);form.reset();await load();}catch(err){setError(err instanceof Error?err.message:"Upload failed.");}finally{setBusy(false);}}
 const t=detail?.ticket,closed=t?["closed","resolved"].includes(t.status):false;
 return <main className="obsidian-shell support-hub"><nav className="obsidian-tabs"><Link href="/support">← Support</Link>{detail?.staff&&<Link href="/support/dashboard">Staff queue</Link>}</nav>{error&&<p role="alert" className="obsidian-alert">{error}</p>}{notice&&<p role="status">{notice}</p>}
 {!detail&&!error&&<p className="obsidian-loading">Loading request…</p>}
 {detail&&t&&<><header className="obsidian-heading"><div><span className="obsidian-kicker">{kindTitles[t.kind]} / {t.ticket_code}</span><h1>{t.subject}</h1><p>{t.user_name} · {t.category} · {t.status}</p></div><span className="obsidian-pill">{t.priority==="priority"?"Priority":t.status}</span></header>
 <div className="obsidian-detail-grid"><div><section className="obsidian-panel"><h2>Description</h2><p className="obsidian-message">{t.message}</p>{t.kind==="bug"&&<><p>Severity: {t.severity} · Section: {t.affected_section}</p><h3>Steps to reproduce</h3><p className="obsidian-message">{t.reproduction_steps}</p></>}</section>
 <section className="obsidian-panel"><h2>Conversation</h2>{detail.messages.map(m=><article className="obsidian-conversation" key={m.id}><strong>{m.sender_name}</strong><small> · {m.sender_role} · {new Date(m.created_at).toLocaleString()}</small><p className="obsidian-message">{m.message}</p></article>)}{!detail.messages.length&&<p>No replies yet.</p>}
 {!detail.canParticipate?<p>Read-only history. Active Premium membership is required to continue this priority request.</p>:closed?<button disabled={busy} onClick={()=>void mutate("/status","PATCH",{status:"open"})}>Reopen request</button>:<form className="obsidian-form" onSubmit={e=>void reply(e)}><label>Reply<textarea name="message" rows={4} maxLength={10000} required/></label><button disabled={busy}>Send reply</button></form>}</section>
 <section className="obsidian-panel"><h2>Attachments</h2>{detail.attachments.map(f=><p key={f.id}><a href={"/api/support/tickets"+path+"/attachments/"+encodeURIComponent(f.id)} download>{f.name} · {Math.ceil(f.size/1024)} KB</a></p>)}{!detail.attachments.length&&<p>No attachments.</p>}{!closed&&detail.canParticipate&&<form className="obsidian-form" onSubmit={upload}><label>Upload files<input type="file" name="files" multiple accept="image/png,image/jpeg,image/webp,application/pdf" required/></label><button disabled={busy}>Upload</button></form>}</section></div>
 <aside><section className="obsidian-panel"><h2>Request details</h2><p>Assigned to: {t.assigned_name??"Unassigned"}</p><p>Created {new Date(t.created_at).toLocaleString()}</p>{detail.staff&&<div className="obsidian-form"><label>Status<select value={t.status} disabled={busy} onChange={e=>void mutate("/status","PATCH",{status:e.target.value})}>{statuses.map(x=><option key={x}>{x}</option>)}</select></label><label>Assign staff<select value={t.assigned_user_id??""} disabled={busy} onChange={e=>void mutate("/assignment","PATCH",{userId:e.target.value?Number(e.target.value):null})}><option value="">Unassigned</option>{staff.map(s=><option value={s.id} key={s.id}>{s.username}</option>)}</select></label><form className="obsidian-form" onSubmit={e=>void reply(e,true)}><label>Private staff note<textarea name="message" rows={3} maxLength={5000} required/></label><button disabled={busy}>Save internal note</button></form></div>}</section>
 <section className="obsidian-panel"><h2>Activity history</h2>{detail.history.map(h=><article key={h.id} className="obsidian-conversation"><small>{new Date(h.created_at).toLocaleString()} · {h.username}{h.staff_only?" · Staff only":""}</small><p className="obsidian-message">{h.detail}</p></article>)}</section></aside></div></>}
 </main>;
}
