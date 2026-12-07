import { Router, type Response, type NextFunction } from "express";
import jwt from "jsonwebtoken";
import { jwtSecret } from "../config.js";
import { broadcastStaffChat, canUseStaffChat } from "../services/staffChat.js";
import { db } from "../db/database.js";
import { requireAuth, requireUnrestrictedAccount, isOwner, userPermissions, type AuthRequest } from "../middleware/auth.js";

const router = Router();
const lessons = [
  { id: "member-start", audience: "member", title: "Getting started", content: "Create a server within your plan limits, upload your application files, and check provider status before starting. A running container is not proof that your bot is running." },
  { id: "member-secrets", audience: "member", title: "Protect your bot credentials", content: "Never publish bot tokens, passwords, or API keys in source code, screenshots, console logs, or support messages. Rotate any exposed credentials." },
  { id: "staff-safety", audience: "staff", title: "Least privilege", content: "Use only the permissions appointed by the owner. Never share another member’s private information. Escalate uncertain cases to the owner." },
  { id: "staff-support", audience: "staff", title: "Incident response", content: "Record the facts, verify evidence, and follow the existing restriction and appeal process. Never promise uptime or resolution before verification." },
] as const;

function isStaff(userId: number) {
  return isOwner(userId) || userPermissions(userId).length > 0;
}
function requireStaff(req: AuthRequest, res: Response, next: NextFunction) {
  if (!req.userId || !isStaff(req.userId)) return res.status(403).json({ error: "Staff access required." });
  return next();
}

router.use(requireAuth, requireUnrestrictedAccount);
router.use((_req, res, next) => { res.set("Cache-Control", "no-store"); next(); });
router.get("/", (req: AuthRequest, res) => {
  const userId = req.userId!;
  const staff = isStaff(userId);
  const visible = lessons.filter(lesson => lesson.audience === "member" || staff);
  const completed = new Set((db.prepare("SELECT lesson_id FROM workspace_progress WHERE user_id = ?").all(userId) as {lesson_id: string}[]).map(row => row.lesson_id));
  const count = visible.filter(lesson => completed.has(lesson.id)).length;
  const xp = count * 25;
  return res.json({ staff, xp, level: 1 + Math.floor(xp / 50), badges: count ? ["Academy learner", ...(count >= 2 ? ["Academy explorer"] : [])] : [], lessons: visible.map(lesson => ({ ...lesson, completed: completed.has(lesson.id) })) });
});
router.post("/lessons/:lessonId/complete", (req: AuthRequest, res) => {
  const userId = req.userId!;
  const lesson = lessons.find(item => item.id === req.params.lessonId && (item.audience === "member" || isStaff(userId)));
  if (!lesson) return res.status(404).json({ error: "Lesson not found." });
  db.prepare("INSERT OR IGNORE INTO workspace_progress(user_id, lesson_id, completed_at) VALUES (?, ?, ?)").run(userId, lesson.id, new Date().toISOString());
  return res.json({ completed: true });
});
router.get("/chat/token", requireStaff, (req: AuthRequest, res) => {
  if (!canUseStaffChat(req.userId!)) return res.status(403).json({ error: "Staff access required." });
  return res.json({ token: jwt.sign({ type: "staff-chat", userId: req.userId }, jwtSecret, { algorithm: "HS256", expiresIn: "60s" }) });
});
router.get("/chat", requireStaff, (_req, res) => {
  const rows = db.prepare(`SELECT m.id, u.username, m.message, m.created_at
    FROM staff_chat_messages m JOIN users u ON u.id = m.user_id
    ORDER BY m.id DESC LIMIT 50`).all();
  return res.json({ messages: rows.reverse() });
});
router.post("/chat", requireStaff, (req: AuthRequest, res) => {
  const userId = req.userId!;
  const message = typeof req.body?.message === "string" ? req.body.message.trim() : "";
  if (!message || message.length > 1000) return res.status(400).json({ error: "Message must contain 1–1000 characters." });
  const send = db.transaction(() => {
    const last = db.prepare("SELECT created_at FROM staff_chat_messages WHERE user_id = ? ORDER BY id DESC LIMIT 1").get(userId) as {created_at: string} | undefined;
    if (last && Date.now() - Date.parse(last.created_at) < 2000) return null;
    return db.prepare("INSERT INTO staff_chat_messages(user_id, message, created_at) VALUES (?, ?, ?)").run(userId, message, new Date().toISOString());
  });
  const result = send();
  if (!result) return res.status(429).json({ error: "Please wait before sending another message." });
  broadcastStaffChat();
  return res.status(201).json({ id: Number(result.lastInsertRowid) });
});
export default router;
