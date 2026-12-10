import { Router, type Response, type NextFunction } from "express";
import jwt from "jsonwebtoken";
import { jwtSecret } from "../config.js";
import { broadcastStaffChat, canUseStaffChat } from "../services/staffChat.js";
import { db } from "../db/database.js";
import { recordAudit } from "../services/audit.js";
import { requireAuth, requireOwner, requireUnrestrictedAccount, isOwner, userPermissions, type AuthRequest } from "../middleware/auth.js";

const router = Router();
const lessons = [
  { id: "member-start", audience: "member", title: "Getting started", content: "Create a server within your plan limits, upload your application files, and check provider status before starting. A running container is not proof that your bot is running." },
  { id: "member-secrets", audience: "member", title: "Protect your bot credentials", content: "Never publish bot tokens, passwords, or API keys in source code, screenshots, console logs, or support messages. Rotate any exposed credentials." },
  { id: "staff-safety", audience: "staff", title: "Least privilege", content: "Use only the permissions appointed by the owner. Never share another member’s private information. Escalate uncertain cases to the owner." },
  { id: "staff-support", audience: "staff", title: "Incident response", content: "Record the facts, verify evidence, and follow the existing restriction and appeal process. Never promise uptime or resolution before verification." },
] as const;

 async function isStaff(userId: number) {
  return isOwner(userId) || (await userPermissions(userId)).length > 0;
}
 async function requireStaff(req: AuthRequest, res: Response, next: NextFunction) {
  if (!req.userId || !(await isStaff(req.userId))) return res.status(403).json({ error: "Staff access required." });
  return next();
}

router.use(requireAuth, requireUnrestrictedAccount);
router.use((_req, res, next) => { res.set("Cache-Control", "no-store"); next(); });
router.get("/",  async (req: AuthRequest, res) => {
  const userId = req.userId!;
  const staff = (await isStaff(userId));
  const visible = lessons.filter(lesson => lesson.audience === "member" || staff);
  const completed = new Set(((await db.prepare("SELECT lesson_id FROM workspace_progress WHERE user_id = ?").all(userId)) as {lesson_id: string}[]).map(row => row.lesson_id));
  const count = visible.filter(lesson => completed.has(lesson.id)).length;
  const xp = count * 25;
  const profile = (await db.prepare("SELECT u.username, p.title, p.perks FROM users u LEFT JOIN staff_profiles p ON p.user_id=u.id WHERE u.id=?").get(userId));
  return res.json({ owner: isOwner(userId), profile, staff, xp, level: 1 + Math.floor(xp / 50), badges: count ? ["Academy learner", ...(count >= 2 ? ["Academy explorer"] : [])] : [], lessons: visible.map(lesson => ({ ...lesson, completed: completed.has(lesson.id) })) });
});
router.post("/lessons/:lessonId/complete",  async (req: AuthRequest, res) => {
  const userId = req.userId!;
  const staff = (await isStaff(userId));
  const lesson = lessons.find(item => item.id === req.params.lessonId && (item.audience === "member" || staff));
  if (!lesson) return res.status(404).json({ error: "Lesson not found." });
  (await db.prepare("INSERT OR IGNORE INTO workspace_progress(user_id, lesson_id, completed_at) VALUES (?, ?, ?)").run(userId, lesson.id, new Date().toISOString()));
  return res.json({ completed: true });
});
router.get("/profiles", requireStaff,  async (_req, res) => {
  const rows = (await db.prepare(`SELECT u.id, u.username, p.title, p.perks,
    (SELECT COUNT(*) FROM workspace_progress w WHERE w.user_id=u.id) * 25 AS xp
    FROM users u LEFT JOIN staff_profiles p ON p.user_id=u.id
    WHERE EXISTS(SELECT 1 FROM staff_permissions s WHERE s.user_id=u.id)
    ORDER BY u.username LIMIT 100`).all());
  return res.json({profiles:rows});
});
router.put("/profiles/:userId", requireOwner,  async (req: AuthRequest,res)=>{
  const id=Number(req.params.userId),title=req.body?.title,perks=req.body?.perks;
  if(!Number.isSafeInteger(id)||id<1||!(await isStaff(id))||typeof title!=="string"||!title.trim()||title.length>60||typeof perks!=="string"||perks.length>250)return res.status(400).json({error:"Invalid staff profile."});
  (await db.prepare("INSERT INTO staff_profiles(user_id,title,perks,updated_at) VALUES (?,?,?,?) ON CONFLICT(user_id) DO UPDATE SET title=excluded.title,perks=excluded.perks,updated_at=excluded.updated_at").run(id,title.trim(),perks.trim(),new Date().toISOString()));
  (await recordAudit("staff.profile_updated",req.userId??null,id,{}));
  return res.json({saved:true});
});
router.get("/chat/token", requireStaff,  async (req: AuthRequest, res) => {
  if (!(await canUseStaffChat(req.userId!))) return res.status(403).json({ error: "Staff access required." });
  return res.json({ token: jwt.sign({ type: "staff-chat", userId: req.userId }, jwtSecret, { algorithm: "HS256", expiresIn: "60s" }) });
});
router.get("/chat", requireStaff,  async (_req, res) => {
  const rows = (await db.prepare(`SELECT m.id, u.username, m.message, m.created_at
    FROM staff_chat_messages m JOIN users u ON u.id = m.user_id
    ORDER BY m.id DESC LIMIT 50`).all());
  return res.json({ messages: rows.reverse() });
});
router.post("/chat", requireStaff,  async (req: AuthRequest, res) => {
  const userId = req.userId!;
  const message = typeof req.body?.message === "string" ? req.body.message.trim() : "";
  if (!message || message.length > 1000) return res.status(400).json({ error: "Message must contain 1–1000 characters." });
  const send = db.transaction(async () => {
    if(!await canUseStaffChat(userId))return "forbidden" as const;
    const last = (await db.prepare("SELECT created_at FROM staff_chat_messages WHERE user_id = ? ORDER BY id DESC LIMIT 1").get(userId)) as {created_at: string} | undefined;
    if (last && Date.now() - Date.parse(last.created_at) < 2000) return null;
    return (await db.prepare("INSERT INTO staff_chat_messages(user_id, message, created_at) VALUES (?, ?, ?)").run(userId, message, new Date().toISOString()));
  });
  const result = (await send());
  if (result==="forbidden")return res.status(403).json({error:"Staff access required."});
  if (!result) return res.status(429).json({ error: "Please wait before sending another message." });
  (await broadcastStaffChat());
  return res.status(201).json({ id: Number(result.lastInsertRowid) });
});
export default router;
