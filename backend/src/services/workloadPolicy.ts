export function workloadName(id: string) {
  if (!/^[a-f0-9-]{36}$/.test(id)) throw new Error("Invalid server ID");
  return "astrix-app-" + id;
}
export function isolatedRuntime() { return process.env.ASTRIX_ISOLATED_RUNTIME === "runsc"; }
export function runtimeNetwork(value = process.env.ASTRIX_WORKLOAD_NETWORK || "none") {
  if (value !== "none" && !/^astrix-egress-[a-z0-9-]{1,40}$/.test(value)) throw new Error("Invalid isolated workload network");
  return value;
}
export function runtimeCommand(type: string): { image: string; executable: string; args: string[] } | null {
  if (type === "node") return { image: "node:22-alpine", executable: "node", args: ["index.js"] };
  if (type === "python") return { image: "python:3.13-alpine", executable: "python", args: ["-u", "index.py"] };
  return null;
}
export function isolationArgs(network: string) {
  return ["--runtime", "runsc", "--network", runtimeNetwork(network), "--cap-drop", "ALL", "--security-opt", "no-new-privileges", "--pids-limit", "128", "--read-only", "--tmpfs", "/tmp:rw,noexec,nosuid,nodev,size=64m", "--log-driver", "local", "--log-opt", "max-size=5m", "--log-opt", "max-file=2"];
}
const locked = new Set<string>();
export async function withWorkloadLock<T>(id: string, fn: () => Promise<T>): Promise<T> {
  if (locked.has(id)) throw new Error("Another server operation is in progress");
  locked.add(id);
  try { return await fn(); } finally { locked.delete(id); }
}
