import { Router,raw,type Response,type NextFunction } from "express";
import { randomUUID } from "node:crypto";
import { db } from "../db/database.js";
import { isOwner,requireAuth,requireUnrestrictedAccount,userPermissions,type AuthRequest } from "../middleware/auth.js";
import { recordAudit } from "../services/audit.js";
import { categories,statuses,kinds,severities,sections,boundedText,attachmentType,safeFilename,maxAttachmentBytes } from "../services/supportPolicy.js";
const router=Router();
router.use(requireAuth,requireUnrestrictedAccount);
router.use((_req,res,next)=>{res.set("Cache-Control","no-store");next();});
type Ticket={id:number;ticket_code:string;user_id:string;kind:string;status:string;subject:string;assigned_user_id:number|null};
const staff= async (id:number|undefined)=>Boolean(id&&(isOwner(id)||(await userPermissions(id)).includes("support_review")));
 async function authorizedStaff(id:number){
  return (await staff(id))&&Boolean((await db.prepare("SELECT 1 FROM users WHERE id=?").get(id)))&&!(await db.prepare("SELECT 1 FROM account_restrictions WHERE user_id=? AND revoked_at IS NULL AND (restriction_type='permanent' OR expires_at>?)").get(id,new Date().toISOString()));
}
 async function requireStaff(req:AuthRequest,res:Response,next:NextFunction){if(!(await staff(req.userId)))return res.status(403).json({error:"Support staff permission required."});next();}
function limit(action:string,max:number){return async (req:AuthRequest,res:Response,next:NextFunction)=>{
  const bucket=Math.floor(Date.now()/60000);
  const count=(await db.transaction( async ()=>{
    (await db.prepare("INSERT INTO support_rate_windows VALUES (?,?,?,1) ON CONFLICT(user_id,action) DO UPDATE SET count=CASE WHEN bucket=excluded.bucket THEN count+1 ELSE 1 END,bucket=excluded.bucket").run(req.userId,action,bucket));
    return ((await db.prepare("SELECT count FROM support_rate_windows WHERE user_id=? AND action=?").get(req.userId,action)) as {count:number}).count;
  }).immediate());
  if(count>max)return res.status(429).json({error:"Too many support requests. Try again shortly."});next();
};}
 async function lookup(req:AuthRequest,res:Response){
  const ticket=(await db.prepare("SELECT * FROM tickets WHERE ticket_code=?").get(String(req.params.code))) as Ticket|undefined;
  if(!ticket||(!(await staff(req.userId))&&ticket.user_id!==String(req.userId))){res.status(404).json({error:"Request not found."});return null;}
  // Prior premium customers retain read-only access to their own history.
  return ticket;
}
 async function mayParticipate(req:AuthRequest,t:Ticket){return (await staff(req.userId))||t.kind!=="premium"||req.userPlan==="premium";}
 async function requireParticipation(req:AuthRequest,res:Response,t:Ticket){if((await mayParticipate(req,t)))return true;res.status(403).json({error:"Active Premium membership required to continue a priority request."});return false;}
 async function event(t:Ticket,actor:number,kind:string,detail:string,privateNote=false){
  (await db.prepare("INSERT INTO ticket_events(ticket_id,actor_id,kind,detail,staff_only,created_at) VALUES (?,?,?,?,?,?)").run(t.id,actor,kind,detail,privateNote?1:0,new Date().toISOString()));
  (await db.prepare("UPDATE tickets SET updated_at=? WHERE id=?").run(new Date().toISOString(),t.id));
  (await recordAudit("support."+kind,actor,Number(t.user_id),{ticketCode:t.ticket_code,kind:t.kind}));
}
 async function notify(t:Ticket,title:string,message:string){
  (await db.prepare("INSERT INTO notifications(user_id,title,message,created_at,ticket_code) VALUES (?,?,?,?,?)").run(Number(t.user_id),title,t.ticket_code+": "+message,new Date().toISOString(),t.ticket_code));
}
 async function markRead(t:Ticket,id:number,canStaff:boolean){
  const max=((await db.prepare("SELECT COALESCE(MAX(id),0) AS n FROM ticket_events WHERE ticket_id=? AND (staff_only=0 OR ?=1)").get(t.id,canStaff?1:0)) as {n:number}).n;
  (await db.prepare("INSERT INTO ticket_reads VALUES (?,?,?) ON CONFLICT(ticket_id,user_id) DO UPDATE SET last_event=MAX(last_event,excluded.last_event)").run(t.id,id,max));
  (await db.prepare("UPDATE notifications SET read_at=? WHERE user_id=? AND ticket_code=? AND read_at IS NULL").run(new Date().toISOString(),id,t.ticket_code));
}
const listSql=`SELECT t.id,t.ticket_code,t.user_name,t.plan,t.subject,t.category,t.kind,t.priority,t.status,t.assigned_user_id,t.created_at,t.updated_at,t.severity,
  (SELECT username FROM users WHERE id=t.assigned_user_id) AS assigned_name,
  (SELECT COUNT(*) FROM ticket_events e WHERE e.ticket_id=t.id AND e.actor_id!=? AND (e.staff_only=0 OR ?=1) AND e.id>COALESCE((SELECT last_event FROM ticket_reads WHERE ticket_id=t.id AND user_id=?),0)) AS unread
  FROM tickets t`;
router.get("/capabilities", async (req:AuthRequest,res)=>res.json({staff:(await staff(req.userId)),owner:isOwner(req.userId),premium:req.userPlan==="premium"}));
router.get("/unread", async (req:AuthRequest,res)=>{
  const result=(await db.prepare("SELECT COUNT(*) AS unread FROM ticket_events e JOIN tickets t ON t.id=e.ticket_id WHERE t.user_id=? AND e.staff_only=0 AND e.actor_id!=? AND e.id>COALESCE((SELECT last_event FROM ticket_reads WHERE ticket_id=t.id AND user_id=?),0)").get(String(req.userId),req.userId,req.userId));
  return res.json(result);
});
router.get("/staff/queue",requireStaff, async (req:AuthRequest,res)=>{
  const query=typeof req.query.q==="string"?req.query.q.trim().slice(0,100):"";
  const kind=String(req.query.kind||""),status=String(req.query.status||""),assignment=String(req.query.assignment||"");
  const terms:string[]=[];const params:(string|number)[]=[req.userId!,1,req.userId!];
  if(kinds.includes(kind as typeof kinds[number])){terms.push("t.kind=?");params.push(kind);}
  if(statuses.includes(status as typeof statuses[number])){terms.push("t.status=?");params.push(status);}
  if(assignment==="mine"){terms.push("t.assigned_user_id=?");params.push(req.userId!);}
  if(assignment==="unassigned")terms.push("t.assigned_user_id IS NULL");
  if(query){terms.push("(instr(lower(t.subject),lower(?))>0 OR instr(lower(t.ticket_code),lower(?))>0 OR instr(lower(t.user_name),lower(?))>0)");params.push(query,query,query);}
  const tickets=(await db.prepare(listSql+(terms.length?" WHERE "+terms.join(" AND "):"")+" ORDER BY CASE WHEN t.priority='priority' THEN 0 ELSE 1 END,t.updated_at DESC LIMIT 100").all(...params));
  const candidates=(await db.prepare("SELECT id,username FROM users WHERE id=? OR EXISTS(SELECT 1 FROM staff_permissions s WHERE s.user_id=users.id AND s.permission='support_review') ORDER BY username").all(Number(process.env.OWNER_USER_ID)||-1)) as {id:number;username:string}[];
  const eligible = await Promise.all(candidates.map(async x=>({candidate:x,allowed:await authorizedStaff(x.id)})));
  return res.json({tickets,staff:eligible.filter(x=>x.allowed).map(x=>x.candidate)});
});
router.get("/", async (req:AuthRequest,res)=>{
  const kind=String(req.query.kind||"");
  const params:(number|string)[]=[req.userId!,0,req.userId!,String(req.userId)];
  const where=kinds.includes(kind as typeof kinds[number])?" AND t.kind=?":"";
  if(where)params.push(kind);
  return res.json({tickets:(await db.prepare(listSql+" WHERE t.user_id=?"+where+" ORDER BY t.updated_at DESC LIMIT 100").all(...params))});
});
router.post("/",limit("create",8), async (req:AuthRequest,res)=>{
  const kind=req.body?.kind??"standard",subject=boundedText(req.body?.subject,160),message=boundedText(req.body?.message,10000),category=req.body?.category??"general";
  if(!kinds.includes(kind)||!subject||!message||!categories.includes(category))return res.status(400).json({error:"Invalid request details."});
  if(kind==="premium"&&req.userPlan!=="premium")return res.status(403).json({error:"Active Premium membership required."});
  const severity=kind==="bug"?req.body?.severity:null,section=kind==="bug"?req.body?.affectedSection:null,steps=kind==="bug"?boundedText(req.body?.steps,5000):null;
  if(kind==="bug"&&(!severities.includes(severity)||!sections.includes(section)||!steps))return res.status(400).json({error:"Bug severity, section and reproduction steps are required."});
  const user=(await db.prepare("SELECT username,plan FROM users WHERE id=?").get(req.userId)) as {username:string;plan:string};
  const now=new Date().toISOString(),code=(kind==="bug"?"BUG":kind==="premium"?"VIP":"AST")+"-"+randomUUID().toUpperCase();
  const priority=kind==="premium"||user.plan==="premium"?"priority":"normal";
  const id=(await db.transaction( async ()=>{
    const result=(await db.prepare("INSERT INTO tickets(ticket_code,user_id,user_name,plan,subject,category,message,priority,status,created_at,updated_at,kind,severity,affected_section,reproduction_steps) VALUES (?,?,?,?,?,?,?,?,'open',?,?,?,?,?,?)").run(code,String(req.userId),user.username,user.plan,subject,category,message,priority,now,now,kind,severity,section,steps));
    const id=Number(result.lastInsertRowid);(await event({id,ticket_code:code,user_id:String(req.userId),kind,status:"open",subject,assigned_user_id:null},req.userId!,"created","Request opened"));return id;
  }).immediate());
  return res.status(201).json({success:true,ticket:{id,ticketCode:code,priority,status:"open"}});
});
router.get("/:code", async (req:AuthRequest,res)=>{
  const t=(await lookup(req,res));if(!t)return;
  const canStaff=(await staff(req.userId));
  const ticket=(await db.prepare("SELECT t.*,u.username AS assigned_name FROM tickets t LEFT JOIN users u ON u.id=t.assigned_user_id WHERE t.id=?").get(t.id));
  const messages=(await db.prepare("SELECT * FROM ticket_messages WHERE ticket_id=? ORDER BY id DESC LIMIT 500").all(t.id));
  const attachments=(await db.prepare("SELECT id,name,mime,size,created_at FROM ticket_attachments WHERE ticket_id=? ORDER BY created_at").all(t.id));
  const history=(await db.prepare("SELECT e.id,e.kind,e.detail,e.staff_only,e.created_at,u.username FROM ticket_events e JOIN users u ON u.id=e.actor_id WHERE e.ticket_id=? AND (e.staff_only=0 OR ?=1) ORDER BY e.id DESC LIMIT 200").all(t.id,canStaff?1:0));
  return res.json({ticket,messages:messages.reverse(),attachments,history,staff:canStaff,canParticipate:(await mayParticipate(req,t))});
});
router.post("/:code/read",limit("read",60), async (req:AuthRequest,res)=>{const t=(await lookup(req,res));if(!t)return;(await markRead(t,req.userId!,(await staff(req.userId))));res.json({read:true});});
router.post("/:code/messages",limit("message",30), async (req:AuthRequest,res)=>{
  const t=(await lookup(req,res));if(!t||!(await requireParticipation(req,res,t)))return;
  if(["resolved","closed"].includes(t.status))return res.status(409).json({error:"Reopen this request before replying."});
  const message=boundedText(req.body?.message,10000);if(!message)return res.status(400).json({error:"Invalid message."});
  const user=(await db.prepare("SELECT username FROM users WHERE id=?").get(req.userId)) as {username:string};
  const canStaff=(await staff(req.userId))&&t.user_id!==String(req.userId);
  (await db.transaction( async ()=>{
    (await db.prepare("INSERT INTO ticket_messages(ticket_id,sender_id,sender_name,sender_role,message,created_at) VALUES (?,?,?,?,?,?)").run(t.id,String(req.userId),user.username,canStaff?"support":"user",message,new Date().toISOString()));
    (await event(t,req.userId!,"reply",canStaff?"Staff replied":"Member replied"));
    if(canStaff)(await notify(t,"Support reply","A support team member replied."));
  }).immediate());return res.status(201).json({success:true});
});
router.patch("/:code/status",limit("status",30), async (req:AuthRequest,res)=>{
  const t=(await lookup(req,res));if(!t||!(await requireParticipation(req,res,t)))return;
  const status=req.body?.status;
  if(!statuses.includes(status))return res.status(400).json({error:"Invalid status."});
  if(!(await staff(req.userId))&&!(t.user_id===String(req.userId)&&status==="open"&&["resolved","closed"].includes(t.status)))return res.status(403).json({error:"Staff permission required."});
  if(status===t.status)return res.json({success:true,status});
  (await db.transaction( async ()=>{
    (await db.prepare("UPDATE tickets SET status=? WHERE id=?").run(status,t.id));
    (await event(t,req.userId!,"status",t.status+" → "+status));
    if((await staff(req.userId))&&t.user_id!==String(req.userId))(await notify(t,t.kind==="bug"&&status==="resolved"?"Bug resolved":"Support status updated","Status changed to "+status+"."));
  }).immediate());return res.json({success:true,status});
});
router.patch("/:code/assignment",requireStaff,limit("assign",30), async (req:AuthRequest,res)=>{
  const t=(await lookup(req,res));if(!t)return;
  const assignee=req.body?.userId;
  if(assignee!==null&&(!Number.isSafeInteger(assignee)||!(await authorizedStaff(assignee))))return res.status(400).json({error:"Choose an authorized support staff member."});
  const assigned=await db.transaction(async()=>{
    if(!await authorizedStaff(req.userId!))return "forbidden";
    if(assignee!==null&&!await authorizedStaff(assignee))return "invalid";
    await db.prepare("UPDATE tickets SET assigned_user_id=? WHERE id=?").run(assignee,t.id);
    await event(t,req.userId!,"assignment",assignee===null?"Unassigned":"Assigned to staff #"+assignee,true);
    return "ok";
  }).immediate();
  if(assigned==="forbidden")return res.status(403).json({error:"Support staff permission required."});
  if(assigned==="invalid")return res.status(400).json({error:"Choose an authorized support staff member."});
  return res.json({success:true});
});
router.post("/:code/notes",requireStaff,limit("note",30), async (req:AuthRequest,res)=>{
  const t=(await lookup(req,res));if(!t)return;
  const note=boundedText(req.body?.message,5000);if(!note)return res.status(400).json({error:"Invalid internal note."});
  const saved=await db.transaction(async()=>{
    if(!await authorizedStaff(req.userId!))return false;
    await event(t,req.userId!,"note",note,true);return true;
  }).immediate();
  if(!saved)return res.status(403).json({error:"Support staff permission required."});
  return res.status(201).json({success:true});
});
router.post("/:code/attachments",limit("upload",10),raw({type:["image/png","image/jpeg","image/webp","application/pdf"],limit:maxAttachmentBytes}), async (req:AuthRequest,res)=>{
  const t=(await lookup(req,res));if(!t||!(await requireParticipation(req,res,t)))return;
  if(["resolved","closed"].includes(t.status))return res.status(409).json({error:"Reopen this request before uploading."});
  const name=safeFilename(req.header("x-file-name")),mime=req.header("content-type")?.split(";")[0]||"";
  if(!name||!Buffer.isBuffer(req.body)||!attachmentType(req.body,mime))return res.status(400).json({error:"Use PNG, JPEG, WebP or PDF up to 2 MB with a simple filename."});
  const data=req.body as Buffer;
  const id=randomUUID();
  const saved=(await db.transaction( async ()=>{
    const usage=(await db.prepare("SELECT COUNT(*) AS n,COALESCE(SUM(size),0) AS bytes FROM ticket_attachments WHERE ticket_id=?").get(t.id)) as {n:number;bytes:number};
    if(usage.n>=10||usage.bytes+data.length>10*1024*1024)return false;
    const global=(await db.prepare("SELECT COALESCE(SUM(size),0) AS bytes FROM ticket_attachments WHERE uploader_id=?").get(req.userId)) as {bytes:number};
    if(global.bytes+data.length>50*1024*1024)return false;
    (await db.prepare("INSERT INTO ticket_attachments VALUES (?,?,?,?,?,?,?,?)").run(id,t.id,req.userId,name,mime,data,data.length,new Date().toISOString()));
    (await event(t,req.userId!,"attachment","Attachment added: "+name));
    if((await staff(req.userId))&&t.user_id!==String(req.userId))(await notify(t,"Support attachment","A support team member attached a file."));
    return true;
  }).immediate());
  return saved?res.status(201).json({id}):res.status(409).json({error:"Attachment storage limit reached."});
});
router.get("/:code/attachments/:id", async (req:AuthRequest,res)=>{
  const t=(await lookup(req,res));if(!t)return;
  const file=(await db.prepare("SELECT name,mime,data,size FROM ticket_attachments WHERE ticket_id=? AND id=?").get(t.id,String(req.params.id))) as {name:string;mime:string;data:Buffer;size:number}|undefined;
  if(!file)return res.status(404).json({error:"Attachment not found."});
  res.set({"Content-Type":"application/octet-stream","Content-Disposition":'attachment; filename="'+file.name+'"',"X-Content-Type-Options":"nosniff","Content-Length":String(file.size)});
  return res.send(file.data);
});
export default router;
