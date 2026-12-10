import "dotenv/config";
import { AsyncLocalStorage } from "node:async_hooks";
import { Pool, types, type PoolClient } from "pg";
import type SQLite from "better-sqlite3";

const connection = process.env.DATABASE_URL?.trim();
const production = process.env.NODE_ENV === "production";
if(production&&process.env.RENDER==="true"&&!connection)throw Error("Render production requires DATABASE_URL; refusing ephemeral SQLite fallback.");
export const databaseEngine = connection ? "postgresql" : "sqlite";
const sqlite: SQLite.Database | undefined = connection ? undefined : require("./sqlite.js").db;
const lockKey = 1095980114;
const schema = process.env.ASTRIX_DATABASE_SCHEMA?.trim() || "astrix_app";
if(!/^astrix_[a-z0-9_]{1,40}$/.test(schema))throw Error("Invalid private PostgreSQL schema name");
const identities = new Set(["users","tickets","ticket_messages","support_staff","announcements","staff_chat_messages","announcement_deliveries","notifications","account_restrictions","appeal_attachments","security_incidents","bot_outbox","ticket_events"]);
const expectedTables = "support_staff site_settings announcements users tickets ticket_messages servers workspace_progress staff_chat_messages staff_profiles billing_coupons billing_orders workload_credentials workload_state workload_alerts schema_migrations staff_permissions audit_log announcement_deliveries notifications account_restrictions appeals appeal_attachments security_settings user_action_windows security_exemptions security_incidents login_attempts bot_outbox plan_limits server_allocations welcome_campaign welcome_reward_claims ticket_attachments ticket_events ticket_reads support_rate_windows".split(" ");

function safeInteger(value:string) {
  const number = Number(value);
  if (!Number.isSafeInteger(number)) throw new Error("Database integer exceeds safe application range");
  return number;
}
types.setTypeParser(20, safeInteger);
types.setTypeParser(1700, value => {
  const number=Number(value);
  if(!Number.isFinite(number)) throw Error("Invalid database numeric value");
  return number;
});

function createPool() {
  if (!connection) return undefined;
  let url: URL;
  try { url = new URL(connection); } catch { throw Error("Invalid DATABASE_URL"); }
  if (!["postgres:","postgresql:"].includes(url.protocol) || !url.hostname || !url.username || !url.pathname.slice(1)) throw Error("Invalid DATABASE_URL");
  const local = !production && ["127.0.0.1","localhost","[::1]"].includes(url.hostname) && process.env.ASTRIX_CI_POSTGRES === "1";
  if (production && ["127.0.0.1","localhost","[::1]"].includes(url.hostname)) throw Error("Production requires a remote PostgreSQL endpoint");
  url.searchParams.delete("sslmode");
  url.searchParams.delete("ssl");
  url.searchParams.delete("sslcert");
  url.searchParams.delete("sslkey");
  url.searchParams.delete("sslrootcert");
  url.searchParams.delete("options");
  // Preserve the provider's hostname and validate its TLS certificate; no insecure production bypass.
  const pool = new Pool({
    connectionString:url.toString(),
    ssl:local ? false : {rejectUnauthorized:true},
    max:5, idleTimeoutMillis:30000, connectionTimeoutMillis:15000,
    statement_timeout:20000, idle_in_transaction_session_timeout:30000,
    options:"-c search_path="+schema+",pg_catalog",
    application_name:"astrix-api"
  });
  pool.on("error",()=>console.error("Idle PostgreSQL connection failed."));
  return pool;
}
const pool = createPool();

type Context = { client?: PoolClient; active:boolean; depth:number };
const context = new AsyncLocalStorage<Context>();
let queue:Promise<void> = Promise.resolve();
function serialized<T>(fn:()=>Promise<T>):Promise<T> {
  const work=queue.then(fn,fn);
  queue=work.then(()=>undefined,()=>undefined);
  return work;
}
function txContext() {
  const current=context.getStore();
  if(current&&!current.active) throw Error("Database transaction has already completed");
  return current;
}

let initialization:Promise<void>|undefined;
export function initializeDatabase():Promise<void> {
  if (!pool) return Promise.resolve();
  if(!initialization) initialization=(async()=>{
    const client=await pool.connect();
    try {
      await client.query("BEGIN");
      await client.query("SELECT pg_advisory_xact_lock($1)",[lockKey]);
      const found=await client.query("SELECT table_name FROM information_schema.tables WHERE table_schema=$1 AND table_type='BASE TABLE'",[schema]);
      const names=new Set(found.rows.map(row=>row.table_name));
      if(!expectedTables.every(name=>names.has(name))) throw Error("Astrix PostgreSQL schema is incomplete");
      const triggerRows=await client.query("SELECT t.tgname FROM pg_catalog.pg_trigger t JOIN pg_catalog.pg_class c ON c.oid=t.tgrelid JOIN pg_catalog.pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname=$1 AND NOT t.tgisinternal AND t.tgenabled IN ('O','A')",[schema]);
      const triggers=new Set(triggerRows.rows.map(row=>row.tgname));
      for(const name of ["audit_log_no_update","audit_log_no_delete","security_incident_evidence_immutable","security_incident_no_delete","clear_revoked_support_assignments"]){if(!triggers.has(name))throw Error("Required PostgreSQL security trigger is missing or disabled");}
      if(production){
        const owner=process.env.OWNER_USER_ID?.trim()||"";
        if(!/^[1-9]\d*$/.test(owner)||!Number.isSafeInteger(Number(owner)))throw Error("Production owner identity must be explicitly verified before launch");
        const ownerRow=await client.query("SELECT id FROM users WHERE id=$1",[owner]);
        if(ownerRow.rowCount!==1)throw Error("Configured production owner does not exist; refusing first-registration owner takeover");
      }
      const now=new Date().toISOString();
      await client.query("INSERT INTO site_settings(id,support_enabled,work_start,work_end,timezone) VALUES (1,1,'09:00','21:00','Asia/Kolkata') ON CONFLICT DO NOTHING");
      await client.query("INSERT INTO security_settings(id,updated_at) VALUES (1,$1) ON CONFLICT DO NOTHING",[now]);
      await client.query("INSERT INTO welcome_campaign(id,enabled,percentage,updated_at) VALUES (1,1,10,$1) ON CONFLICT DO NOTHING",[now]);
      for(const [plan,slots,memory,cpu] of [["free",1,512,.5],["starter",2,1024,1],["pro",5,4096,2],["premium",10,8192,4]]){
        await client.query("INSERT INTO plan_limits(plan,max_servers,memory_mb,cpu_cores,updated_at) VALUES ($1,$2,$3,$4,$5) ON CONFLICT DO NOTHING",[plan,slots,memory,cpu,now]);
      }
      for(let version=1;version<=6;version++)await client.query("INSERT INTO schema_migrations(version,applied_at) VALUES ($1,$2) ON CONFLICT DO NOTHING",[version,now]);
      await client.query("COMMIT");
    }catch(error){await client.query("ROLLBACK").catch(()=>{});throw error;}finally{client.release();}
  })();
  return initialization;
}

// All SQL comes from application source; values are bound, never interpolated.
export function postgresSql(sql:string, insertId=false) {
  let text=sql.trim().replace(/;\s*$/,"");
  const ignore=/^INSERT\s+OR\s+IGNORE\s+INTO\b/i.test(text);
  if(ignore)text=text.replace(/^INSERT\s+OR\s+IGNORE\s+INTO\b/i,"INSERT INTO")+" ON CONFLICT DO NOTHING";
  text=text.replace(/json_extract\(bo\.payload_json,\s*'\$\.announcementId'\)/g,"(bo.payload_json::jsonb ->> 'announcementId')::bigint");
  text=text.replace(/\binstr\s*\(/gi,"strpos(");
  text=text.replace(/MAX\(last_event,\s*excluded\.last_event\)/gi,"GREATEST(ticket_reads.last_event,excluded.last_event)");
  text=text.replace(/WHEN bucket=excluded\.bucket THEN count\+1/g,"WHEN support_rate_windows.bucket=excluded.bucket THEN support_rate_windows.count+1");
  const table=/^INSERT\s+INTO\s+([a-z_][a-z_0-9]*)\b/i.exec(text)?.[1].toLowerCase();
  if(insertId&&table&&identities.has(table)&&!/\bRETURNING\b/i.test(text))text+=" RETURNING id";
  let result="",quote="",n=0;
  for(let i=0;i<text.length;i++){
    const ch=text[i];
    if(quote){
      result+=ch;
      if(ch===quote){if(text[i+1]===quote){result+=text[++i];}else quote="";}
    }else if(ch==="'"||ch==='"'){quote=ch;result+=ch;}
    else if(ch==="?"){result+="$"+(++n);}
    else result+=ch;
  }
  return {text:result,parameters:n};
}
function values(params:unknown[]) {
  return params.map(value=>value===undefined?null:value);
}
type WriteResult = { changes:number;lastInsertRowid:number|bigint };
type Mode = "get"|"all"|"run";
async function operation(sql:string,params:unknown[],mode:Mode):Promise<any> {
  const active=txContext();
  if(sqlite){
    const execute=async()=> {
      const statement=sqlite.prepare(sql);
      return statement[mode](...params);
    };
    return active?execute():serialized(execute);
  }
  await initializeDatabase();
  const translated=postgresSql(sql,mode==="run");
  if(translated.parameters!==params.length)throw Error("Database parameter count mismatch");
  const execute=async(client:PoolClient|Pool)=>{
    let result;
    try { result=await client.query(translated.text,values(params)); }
    catch(error){
      const code=typeof error==="object"&&error&&"code" in error?String(error.code):"DB_ERROR";
      throw Object.assign(new Error(code==="23514"?"Database constraint or immutable record violation":code==="23505"?"Database unique constraint violation":"Database operation failed"),{code});
    }
    if(mode==="get")return result.rows[0];
    if(mode==="all")return result.rows;
    return {changes:result.rowCount??0,lastInsertRowid:result.rows[0]?.id??0};
  };
  if(active?.client)return execute(active.client);
  if(mode==="run")return transaction(async()=>execute(txContext()!.client!))();
  return execute(pool!);
}

function transaction<A extends unknown[],T>(fn:(...args:A)=>T|Promise<T>) {
  const call=async(...args:A):Promise<Awaited<T>>=>{
    const parent=txContext();
    if(parent){
      const name="astrix_nested_"+(++parent.depth);
      const query=async(sql:string)=>parent.client?parent.client.query(sql):sqlite!.exec(sql);
      await query("SAVEPOINT "+name);
      try{const result=await fn(...args);await query("RELEASE SAVEPOINT "+name);return result as Awaited<T>;}
      catch(error){await query("ROLLBACK TO SAVEPOINT "+name);await query("RELEASE SAVEPOINT "+name);throw error;}
    }
    if(sqlite)return await serialized(async()=>{
      sqlite.exec("BEGIN IMMEDIATE");
      const current:Context={active:true,depth:0};
      try{const result=await context.run(current,()=>fn(...args));sqlite.exec("COMMIT");return result as Awaited<T>;}
      catch(error){if(sqlite.inTransaction)sqlite.exec("ROLLBACK");throw error;}
      finally{current.active=false;}
    }) as Awaited<T>;
    await initializeDatabase();
    const client=await pool!.connect();
    const current:Context={client,active:true,depth:0};
    try{
      await client.query("BEGIN");
      // Serialize writer transactions across API processes; readers remain concurrent.
      await client.query("SELECT pg_advisory_xact_lock($1)",[lockKey]);
      const result=await context.run(current,()=>fn(...args));
      await client.query("COMMIT");return result as Awaited<T>;
    }catch(error){await client.query("ROLLBACK").catch(()=>{});throw error;}
    finally{current.active=false;client.release();}
  };
  return Object.assign(call,{immediate:call,deferred:call,exclusive:call});
}
export const db={
  prepare(sql:string){
    return {
      get:(...params:unknown[]):Promise<any>=>operation(sql,params,"get"),
      all:(...params:unknown[]):Promise<any[]>=>operation(sql,params,"all"),
      run:(...params:unknown[]):Promise<WriteResult>=>operation(sql,params,"run")
    };
  },
  transaction,
  initialize:initializeDatabase,
  async close(){if(pool)await pool.end();else await serialized(async()=>sqlite!.close());}
};
