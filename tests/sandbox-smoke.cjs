const assert=require("node:assert/strict");
const {execFileSync}=require("node:child_process");
const {randomUUID}=require("node:crypto");
const {mkdtempSync,writeFileSync,rmSync}=require("node:fs");
const {tmpdir}=require("node:os");
const path=require("node:path");
const {db}=require("../backend/dist/db/database.js");
const {createServer,removeServer}=require("../backend/dist/services/dockerService.js");
const {startWorkload,readWorkload,workloadLogs,stopWorkload,changeWorkloadCredential}=require("../backend/dist/services/workload.js");
const id=randomUUID(),network="astrix-egress-ci",dir=mkdtempSync(path.join(tmpdir(),"astrix-bot-"));
const token="synthetic-ci-token-never-valid";
const docker=(...args)=>execFileSync("docker",args,{encoding:"utf8",timeout:90000});
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
async function awaitExit(){for(let i=0;i<30;i++){const data=await readWorkload(id,false);if(data.state&&!data.state.running)return data;await sleep(1000);}throw Error("Workload did not exit");}
async function main(){
 const now=new Date().toISOString();
 db.prepare("INSERT INTO users(id,email,username,password_hash,plan,role,created_at,updated_at) VALUES (1,'ci@example.test','ci','fixture','free','user',?,?)").run(now,now);
 db.prepare("INSERT INTO servers(id,owner_user_id,name,type,container_name,created_at) VALUES (?,1,'CI bot','node',?,?)").run(id,"astrix-"+id,now);
 const source={id,type:"node",allocated_memory_mb:512,allocated_cpu_cores:1};
 try{
   await createServer(id,"node",{memoryMb:512,cpuCores:1,maxServers:1});
   writeFileSync(path.join(dir,"index.js"),[
     "async function main(){",
     "if(process.env.DISCORD_TOKEN!=='synthetic-ci-token-never-valid')throw Error('credential injection failed');",
     "console.log('credential present',process.env.DISCORD_TOKEN);",
     "try{const r=await fetch('https://discord.com/api/v10/gateway',{signal:AbortSignal.timeout(10000)});console.log('gateway status',r.status);if(r.ok)console.log('gateway reachable');}catch{console.log('network unavailable');}",
     "process.exitCode=7;",
     "}main().catch(e=>{console.error(e.message);process.exitCode=8;});"
   ].join("\n"),{mode:0o644});
   docker("run","--rm","--mount","type=bind,source="+dir+",target=/seed,readonly","--mount","type=volume,source=astrix-data-"+id+",target=/data","--entrypoint","sh","node:22-alpine","-c","cp /seed/index.js /data/index.js && chmod 644 /data/index.js");
   await changeWorkloadCredential(id,token);
   process.env.ASTRIX_WORKLOAD_NETWORK="none";
   await startWorkload(source);
   const isolated=await awaitExit(),logs=await workloadLogs(id);
   assert.equal(isolated.state.exitCode,7);
   assert.ok(logs.includes("network unavailable"));
   assert.ok(!logs.includes(token)&&logs.includes("[REDACTED BOT TOKEN]"));
   assert.ok(isolated.alerts.length);
   assert.ok(db.prepare("SELECT 1 FROM notifications WHERE user_id=1 AND title='Application crashed'").get());
   docker("network","create",network);
   process.env.ASTRIX_WORKLOAD_NETWORK=network;
   await startWorkload(source);
   const egress=await awaitExit(),out=await workloadLogs(id);
   assert.equal(egress.state.exitCode,7);
   assert.ok(out.includes("gateway reachable"),"Public Discord gateway not reachable from isolated CI container");
   console.log("PASS: actual runsc process, credential injection/redaction, no-network isolation, named-network Discord HTTPS reachability, persisted crash notification");
 }finally{await stopWorkload(id).catch(()=>{});await removeServer(id).catch(()=>{});try{docker("network","rm",network);}catch{}db.close();rmSync(dir,{recursive:true,force:true});}
}
main().catch(e=>{console.error(e.message);process.exitCode=1;});
