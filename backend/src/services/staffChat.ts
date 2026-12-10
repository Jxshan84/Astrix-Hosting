import type { WebSocket } from "ws";
import { db } from "../db/database.js";
import { isOwner, userPermissions } from "../middleware/auth.js";

const clients = new Map<WebSocket, number>();
export  async function canUseStaffChat(userId: number) {
  return Boolean((await db.prepare("SELECT 1 FROM users WHERE id = ?").get(userId)))
    && (isOwner(userId) || (await userPermissions(userId)).length > 0)
    && !(await db.prepare(`SELECT 1 FROM account_restrictions WHERE user_id = ? AND revoked_at IS NULL
      AND (restriction_type = 'permanent' OR expires_at > ?) LIMIT 1`).get(userId, new Date().toISOString()));
}
 async function send(ws: WebSocket, userId: number) {
  if (ws.readyState !== ws.OPEN) return;
  if (!(await canUseStaffChat(userId))) { ws.close(1008, "Staff access revoked"); return; }
  if (ws.bufferedAmount > 256 * 1024) { ws.close(1013, "Slow connection"); return; }
  ws.send(JSON.stringify({ type: "refresh" }));
}
export  async function broadcastStaffChat() {
  for (const [ws, userId] of clients) {
    try { (await send(ws, userId)); } catch { ws.close(1011, "Chat unavailable"); }
  }
}
export  async function attachStaffChat(ws: WebSocket, userId: number) {
  if (clients.size >= 200 || [...clients.values()].filter(id => id === userId).length >= 3) {
    ws.close(1013, "Connection limit"); return;
  }
  clients.set(ws, userId);
  const timer = setInterval( async () => {
    try { if (!(await canUseStaffChat(userId))) ws.close(1008, "Staff access revoked"); else ws.ping(); }
    catch { ws.close(1011, "Chat unavailable"); }
  }, 15000);
  const cleanup = () => { clearInterval(timer); clients.delete(ws); };
  ws.on("close", cleanup); ws.on("error", cleanup);
  ws.on("message", () => ws.close(1008, "Use the authenticated message API"));
  (await send(ws, userId));
}
