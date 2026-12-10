import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import type { WebSocket } from "ws";

export function attachConsole(ws: WebSocket, container: string, authorize: () => boolean | Promise<boolean> = () => false) {
  const process: ChildProcessWithoutNullStreams = spawn(
    "docker",
    ["exec", "-i", container, "sh"],
    {
      stdio: ["pipe", "pipe", "pipe"],
    }
  );

  process.stdout.on("data", (data) => {
    if (ws.readyState === ws.OPEN) {
      ws.send(data.toString());
    }
  });

  process.stderr.on("data", (data) => {
    if (ws.readyState === ws.OPEN) {
      ws.send(data.toString());
    }
  });

  async function checkAccess() {
    try { if (await authorize()) return true; } catch { /* fail closed */ }
    ws.close(1008, "Console access revoked");
    if (!process.killed) process.kill();
    return false;
  }
  const timer = setInterval(checkAccess, 15000);
  ws.on("close", () => clearInterval(timer));
  ws.on("error", () => clearInterval(timer));
  ws.on("message", async (message) => {
    if (!await checkAccess()) return;
    if (!process.stdin.destroyed && process.stdin.writable) {
      process.stdin.write(message.toString());
    }
  });

  ws.on("error", () => {
    if (!process.killed) process.kill();
  });

  ws.on("close", () => {
    if (!process.killed) process.kill();
  });

  process.on("error", (error) => {
    console.error("Console provider process could not start.", error);
    if (ws.readyState === ws.OPEN) {
      ws.send("Console unavailable: the server provider could not start the shell.\n");
      ws.close(1011, "Server provider unavailable");
    }
  });

  process.on("close", () => {
    if (ws.readyState === ws.OPEN) {
      ws.close(1000, "Console process ended");
    }
  });

  ws.send("Connected to Astrix server console.\n");
}
