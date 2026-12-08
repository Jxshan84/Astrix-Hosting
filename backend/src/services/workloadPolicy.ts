import {isIP} from "node:net";
import {readFileSync,lstatSync} from "node:fs";
import path from "node:path";
export function workloadName(id: string) {
  if (!/^[a-f0-9-]{36}$/.test(id)) throw new Error("Invalid server ID");
  return "astrix-app-" + id;
}
export function isolatedRuntime() { return process.env.ASTRIX_ISOLATED_RUNTIME === "runsc"; }
export function runtimeNetwork(value = process.env.ASTRIX_WORKLOAD_NETWORK || "none") {
  if (value !== "none" && !/^astrix-egress-[a-z0-9-]{1,40}$/.test(value)) throw new Error("Invalid isolated workload network");
  return value;
}
// Docker's embedded DNS is unreachable from gVisor's isolated network stack.
export function runtimeDnsArgs(network:string, filename=process.env.ASTRIX_WORKLOAD_RESOLV_CONF) {
  if(runtimeNetwork(network)==="none")return [];
  if(!filename||!path.isAbsolute(filename)||/[:,\r\n]/.test(filename))throw Error("Named workload network requires an approved absolute resolver file path");
  const info=lstatSync(filename);
  if(!info.isFile()||info.isSymbolicLink()||info.size>1024||(info.mode&0o022)!==0)throw Error("Resolver must be a small operator-managed regular file");
  const lines=readFileSync(filename,"utf8").split(/\r?\n/).map(l=>l.trim()).filter(l=>l&&!l.startsWith("#"));
  if(!lines.length||lines.length>3||lines.some(l=>{
    const m=/^nameserver\s+(\S+)$/.exec(l);if(!m||!isIP(m[1]))return true;
    return /^(127\.|0\.|::|fe80:)/i.test(m[1]);
  }))throw Error("Resolver file must contain one to three reachable non-loopback nameservers only");
  return ["--mount","type=bind,source="+filename+",target=/etc/resolv.conf,readonly"];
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
