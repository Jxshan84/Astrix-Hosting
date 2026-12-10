import { Router } from "express";
import { db } from "../db/database.js";
import { requireAuth, requireUnrestrictedAccount, rateLimitUserAction, type AuthRequest } from "../middleware/auth.js";
import { changeWorkloadCredential, readWorkload, startWorkload, stopWorkload, workloadLogs } from "../services/workload.js";
import { isolatedRuntime, withWorkloadLock } from "../services/workloadPolicy.js";
import {credentialStatus} from "../services/credentials.js";
import {credentialKey,validBotToken} from "../services/credentialPolicy.js";
const router = Router();
router.use(requireAuth,requireUnrestrictedAccount);
router.use((_req,res,next)=>{res.set("Cache-Control","no-store");next();});
type Owned = {id:string;type:string;allocated_memory_mb:number;allocated_cpu_cores:number};
 async function owned(req: AuthRequest) {
  return (await db.prepare("SELECT id,type,allocated_memory_mb,allocated_cpu_cores FROM servers WHERE id=? AND owner_user_id=?").get(String(req.params.id),req.userId)) as Owned|undefined;
}
router.get("/:id", async (req:AuthRequest,res)=>{
  const server=(await owned(req)); if(!server)return res.status(404).json({error:"Server not found."});
  if(!isolatedRuntime())return res.json({configured:false,state:null,stats:null,alerts:[]});
  try{return res.json(await withWorkloadLock(server.id, async ()=>(await readWorkload(server.id))));}catch{return res.status(503).json({error:"Application monitoring unavailable."});}
});
router.get("/:id/credential", async (req:AuthRequest,res)=>{
  const server=(await owned(req));if(!server)return res.status(404).json({error:"Server not found."});
  return res.json((await credentialStatus(server.id)));
});
router.put("/:id/credential",rateLimitUserAction("server_lifecycle"),async(req:AuthRequest,res)=>{
  const server=(await owned(req));if(!server)return res.status(404).json({error:"Server not found."});
  if(!isolatedRuntime()||!credentialKey())return res.status(503).json({error:"Credential vault is not configured."});
  if(!validBotToken(req.body?.token))return res.status(400).json({error:"Enter a valid bot token."});
  try{await changeWorkloadCredential(server.id,req.body.token);return res.json((await credentialStatus(server.id)));}
  catch{return res.status(409).json({error:"Credential could not be saved. Stop the application and check the provider."});}
});
router.delete("/:id/credential",rateLimitUserAction("server_lifecycle"),async(req:AuthRequest,res)=>{
  const server=(await owned(req));if(!server)return res.status(404).json({error:"Server not found."});
  if(!isolatedRuntime()||!credentialKey())return res.status(503).json({error:"Credential vault is not configured."});
  try{await changeWorkloadCredential(server.id,null);return res.json((await credentialStatus(server.id)));}
  catch{return res.status(409).json({error:"Credential could not be removed. Stop the application first."});}
});
router.get("/:id/logs",async(req:AuthRequest,res)=>{
  const server=(await owned(req)); if(!server)return res.status(404).json({error:"Server not found."});
  if(!isolatedRuntime())return res.status(503).json({error:"Isolated provider not configured."});
  try{return res.json({logs:await withWorkloadLock(server.id, async ()=>(await workloadLogs(server.id)))});}catch{return res.status(503).json({error:"Application logs unavailable."});}
});
router.post("/:id/start",rateLimitUserAction("server_lifecycle"),async(req:AuthRequest,res)=>{
  const server=(await owned(req)); if(!server)return res.status(404).json({error:"Server not found."});
  if(!isolatedRuntime())return res.status(503).json({error:"Isolated provider not configured."});
  try{return res.json(await startWorkload(server));}catch{return res.status(409).json({error:"Application could not start. Stop the sandboxed file workspace and check the supported entrypoint and provider configuration."});}
});
router.post("/:id/stop",rateLimitUserAction("server_lifecycle"),async(req:AuthRequest,res)=>{
  const server=(await owned(req)); if(!server)return res.status(404).json({error:"Server not found."});
  if(!isolatedRuntime())return res.status(503).json({error:"Isolated provider not configured."});
  try{return res.json(await stopWorkload(server.id));}catch{return res.status(503).json({error:"Application stop failed."});}
});
export default router;
