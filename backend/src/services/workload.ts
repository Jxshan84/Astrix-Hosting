import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { db } from "../db/database.js";
import {readCredential,storeCredential,deleteCredential} from "./credentials.js";
import {redactCredential} from "./credentialPolicy.js";
import { isolationArgs, isolatedRuntime, runtimeCommand, runtimeNetwork, runtimeDnsArgs, workloadName, withWorkloadLock } from "./workloadPolicy.js";
const exec = promisify(execFile);
async function docker(args: string[], env = process.env) { return exec("docker", args, { timeout: 30000, maxBuffer: 512 * 1024, env }); }
type State = { Status: string; Running: boolean; ExitCode: number; OOMKilled: boolean; FinishedAt: string; StartedAt: string };
export async function inspectWorkload(id: string): Promise<State | null> {
  if (!/^[a-f0-9-]{36}$/.test(id)) return null;
  try {
    const result = await docker(["container","inspect","--format","{{json .State}}",workloadName(id)]);
    return JSON.parse(result.stdout) as State;
  } catch (error) {
    const detail = error instanceof Error && "stderr" in error ? String(error.stderr) : "";
    if (/no such (object|container)/i.test(detail)) return null;
    throw error;
  }
}
export async function assertWorkspaceMayStart(id: string) {
  if ((await inspectWorkload(id))?.Running) throw new Error("Stop the running application before starting its file workspace");
}
export async function removeWorkload(id: string) {
  if (await inspectWorkload(id)) await docker(["rm","-f",workloadName(id)]);
}
export async function changeWorkloadCredential(id:string,value:string|null){
  return withWorkloadLock(id,async()=>{
    const state=await inspectWorkload(id);
    if(state?.Running)throw Error("Stop the application first");
    // Remove the stopped container before replacing its credential, including its old logs.
    if(state){await readWorkload(id,false);await removeWorkload(id);}
    if(value===null)(await deleteCredential(id));else (await storeCredential(id,value));
  });
}
type Record = { id: string; type: string; allocated_memory_mb: number; allocated_cpu_cores: number };
export async function startWorkload(server: Record) {
  return withWorkloadLock(server.id, async () => {
    if (!isolatedRuntime()) throw new Error("Isolated runtime not configured");
    const command = runtimeCommand(server.type);
    if (!command) throw new Error("This runtime is not supported by isolated execution");
    const workspace = await docker(["container","inspect","--format","{{.HostConfig.Runtime}}|{{.State.Running}}","astrix-"+server.id]);
    if (workspace.stdout.trim() !== "runsc|false") throw new Error("A stopped, sandboxed file workspace is required");
    if ((await inspectWorkload(server.id))?.Running) throw new Error("Application already running");
    await readWorkload(server.id);
    await removeWorkload(server.id);
    const name = workloadName(server.id);
    const network=runtimeNetwork(), dnsArgs=runtimeDnsArgs(network);
    const botToken=(await readCredential(server.id));
    const launchEnv={...process.env};
    delete launchEnv.DISCORD_TOKEN;
    delete launchEnv.DISCORD_BOT_TOKEN;
    if(botToken)launchEnv.DISCORD_TOKEN=botToken;
    await docker(["create","--name",name,...isolationArgs(network),...dnsArgs,...(botToken?["--env","DISCORD_TOKEN"]:[]),"--user","1000:1000","--memory",server.allocated_memory_mb+"m","--memory-swap",server.allocated_memory_mb+"m","--cpus",String(server.allocated_cpu_cores),"--init","--mount","type=volume,source=astrix-data-"+server.id+",target=/home/container,readonly","--workdir","/home/container","--entrypoint",command.executable,command.image,...command.args],launchEnv);
    (await db.prepare("INSERT INTO workload_state(server_id, desired_running) VALUES (?,1) ON CONFLICT(server_id) DO UPDATE SET desired_running=1").run(server.id));
    try { await docker(["start",name]); }
    catch (error) { (await db.prepare("UPDATE workload_state SET desired_running=0 WHERE server_id=?").run(server.id)); throw error; }
    return (await readWorkload(server.id));
  });
}
export async function stopWorkload(id: string) {
  return withWorkloadLock(id, async () => {
    const state = await inspectWorkload(id);
    if (!state?.Running) return (await readWorkload(id));
    await docker(["stop","-t","10",workloadName(id)]);
    (await db.prepare("UPDATE workload_state SET desired_running=0 WHERE server_id=?").run(id));
    return (await readWorkload(id));
  });
}
export async function readWorkload(id: string, includeStats = true) {
  const state = await inspectWorkload(id);
  if (state && !state.Running && ["exited","dead"].includes(state.Status)) {
    const desired = (await db.prepare("SELECT desired_running FROM workload_state WHERE server_id=?").get(id)) as {desired_running:number}|undefined;
    if (desired?.desired_running) (await db.transaction( async () => {
      if (state.ExitCode !== 0 || state.OOMKilled) {
        const inserted=(await db.prepare("INSERT OR IGNORE INTO workload_alerts(server_id,finished_at,exit_code,oom) VALUES (?,?,?,?)").run(id,state.FinishedAt,state.ExitCode,state.OOMKilled?1:0));
        if(inserted.changes){
          const owner=(await db.prepare("SELECT owner_user_id,name FROM servers WHERE id=?").get(id)) as {owner_user_id:number;name:string}|undefined;
          if(owner)(await db.prepare("INSERT INTO notifications(user_id,title,message,created_at) VALUES (?,?,?,?)").run(owner.owner_user_id,"Application crashed",owner.name+" exited with code "+state.ExitCode+(state.OOMKilled?" (out of memory)":""),new Date().toISOString()));
        }
      }
      (await db.prepare("UPDATE workload_state SET desired_running=0 WHERE server_id=?").run(id));
    })());
  }
  let stats: {cpu:string;memory:string}|null = null;
  if (state?.Running && includeStats) {
    try { const {stdout}=await docker(["stats","--no-stream","--format","{{.CPUPerc}}|{{.MemUsage}}",workloadName(id)]); const [cpu,memory]=stdout.trim().split("|"); if(cpu&&memory) stats={cpu,memory}; } catch { /* no synthetic metrics */ }
  }
  return { configured: isolatedRuntime(), state: state ? { status: state.Status, running: state.Running, exitCode: state.ExitCode, oomKilled: state.OOMKilled, startedAt: state.StartedAt, finishedAt: state.FinishedAt } : null, stats, alerts: (await db.prepare("SELECT finished_at,exit_code,oom FROM workload_alerts WHERE server_id=? ORDER BY finished_at DESC LIMIT 20").all(id)) };
}
export async function workloadLogs(id: string) {
  if (!await inspectWorkload(id)) return "";
  const {stdout,stderr} = await docker(["logs","--tail","200",workloadName(id)]);
  return redactCredential(stdout + stderr,(await readCredential(id))).slice(-65536);
}
export function startWorkloadMonitor() {
  let active = false;
  let stopped = false;
  const timer = setInterval(async () => {
    if (stopped || active || !isolatedRuntime()) return;
    active = true;
    try {
      const rows = (await db.prepare("SELECT server_id FROM workload_state WHERE desired_running=1").all()) as {server_id:string}[];
      for (const row of rows) { if (stopped) break; try { await withWorkloadLock(row.server_id,  async () => (await readWorkload(row.server_id, false))); } catch { /* retry next scan */ } }
    } catch { /* retry next scan unless shutting down */ } finally { active = false; }
  }, 15000);
  timer.unref();
  return () => { stopped = true; clearInterval(timer); };
}
