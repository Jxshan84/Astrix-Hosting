import jwt from "jsonwebtoken";
import { jwtSecret } from "../config.js";

export function signSession(user: { id: number; role: string; plan: string }) {
  return jwt.sign({ type: "session", userId: user.id, role: user.role, plan: user.plan },
    jwtSecret, { algorithm: "HS256", expiresIn: "7d" });
}

export function verifySession(token: unknown): { userId: number } {
  if (typeof token !== "string") throw new Error("Invalid session");
  const payload = jwt.verify(token, jwtSecret, { algorithms: ["HS256"] });
  if (typeof payload === "string" || !Number.isSafeInteger(payload.userId) || payload.userId <= 0) {
    throw new Error("Invalid session");
  }
  // Accept only the shape of previously issued login sessions during migration.
  // Explicitly reject console and other purpose-bound tokens.
  const legacy = payload.type === undefined && typeof payload.role === "string"
    && typeof payload.plan === "string";
  if ((payload.type !== "session" && !legacy) || typeof payload.exp !== "number") {
    throw new Error("Invalid session purpose");
  }
  return { userId: payload.userId };
}
