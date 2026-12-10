const assert=require("node:assert/strict");
const {execFileSync}=require("node:child_process");
const {randomUUID}=require("node:crypto");
const {mkdtempSync,writeFileSync,readFileSync,existsSync,rmSync}=require("node:fs");
const {isIP}=require("node:net");
const {tmpdir}=require("node:os");
const path=require("node:path");
const {db}=require("../backend/dist/db/database.js");
const {createServer,removeServer}=require("../backend/dist/services/dockerService.js");
const {startWorkload,readWorkload,workloadLogs,stopWorkload,changeWorkloadCredential}=require("../backend/dist/services/workload.js");
const id=randomUUID(),network="astrix-egress-ci",dir=mkdtempSync(path.join(tmpdir(),"astrix-bot-"));
const token="synthetic-ci-token-never-valid",fixtureName="astrix-ci-network-fixture";
const docker=(...args)=>execFileSync("docker",args,{encoding:"utf8",timeout:90000});
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
async function awaitExit(){for(let i=0;i<30;i++){const data=await readWorkload(id,false);if(data.state&&!data.state.running)return data;await sleep(1000);}throw Error("Workload did not exit");}
async function main(){
 const now=new Date().toISOString();
 await db.prepare("INSERT INTO users(id,email,username,password_hash,plan,role,created_at,updated_at) VALUES (1,'ci@example.test','ci','fixture','free','user',?,?)").run(now,now);
 await db.prepare("INSERT INTO servers(id,owner_user_id,name,type,container_name,created_at) VALUES (?,1,'CI bot','node',?,?)").run(id,"astrix-"+id,now);
 const source={id,type:"node",allocated_memory_mb:512,allocated_cpu_cores:1};
 try{
   await createServer(id,"node",{memoryMb:512,cpuCores:1,maxServers:1});
   docker("network","create",network);
   docker("run","-d","--name",fixtureName,"--network",network,"--entrypoint","node","node:22-alpine","-e","require(\"node:http\").createServer((req,res)=>res.end(\"astrix-network-ok\")).listen(8080,\"0.0.0.0\")");
   const fixtureIp=docker("inspect","--format","{{range .NetworkSettings.Networks}}{{.IPAddress}}{{end}}",fixtureName).trim();
   assert.match(fixtureIp,/^\d+\.\d+\.\d+\.\d+$/);
   await sleep(1000);
   writeFileSync(path.join(dir,"index.js"),[
     "async function main(){",
     "if(process.env.DISCORD_TOKEN!=='synthetic-ci-token-never-valid')throw Error('credential injection failed');",
     "console.log('credential present',process.env.DISCORD_TOKEN);",
     "try{const r=await fetch('http://"+fixtureIp+":8080',{signal:AbortSignal.timeout(5000)});if(await r.text()==='astrix-network-ok')console.log('controlled endpoint reachable');}catch{console.log('controlled endpoint unavailable');}",
     "try{const r=await fetch('https://discord.com/api/v10/gateway',{signal:AbortSignal.timeout(10000)});console.log('gateway status',r.status);if(r.ok)console.log('gateway reachable');}catch(e){console.log('gateway network error',e.cause?.code||e.name);}",
     "process.exitCode=7;",
     "}main().catch(e=>{console.error(e.message);process.exitCode=8;});"
   ].join("\n"),{mode:0o644});
   docker("run","--rm","--mount","type=bind,source="+dir+",target=/seed,readonly","--mount","type=volume,source=astrix-data-"+id+",target=/data","--entrypoint","sh","node:22-alpine","-c","cp /seed/index.js /data/index.js && chmod 644 /data/index.js");
   await changeWorkloadCredential(id,token);
   process.env.ASTRIX_WORKLOAD_NETWORK="none";
   await startWorkload(source);
   const isolated=await awaitExit(),logs=await workloadLogs(id);
   assert.equal(isolated.state.exitCode,7);
   assert.ok(logs.includes("controlled endpoint unavailable")&&!logs.includes("gateway reachable"));
   console.log("PASS: real isolated process, no-network isolation, token injection/redaction and persisted crash notification");
   assert.ok(!logs.includes(token)&&logs.includes("[REDACTED BOT TOKEN]"));
   assert.ok(isolated.alerts.length);
   assert.ok(await db.prepare("SELECT 1 FROM notifications WHERE user_id=1 AND title='Application crashed'").get());
   const hostResolvers=readFileSync(existsSync("/run/systemd/resolve/resolv.conf")?"/run/systemd/resolve/resolv.conf":"/etc/resolv.conf","utf8").split(/\r?\n/).map(l=>/^nameserver\s+(\S+)$/.exec(l.trim())?.[1]).filter(ip=>ip&&isIP(ip)===4&&!/^(127\.|0\.)/.test(ip)).slice(0,3);
   assert.ok(hostResolvers.length,"CI host has no reachable resolver configuration");
   const resolver=path.join(dir,"resolv.conf");
   writeFileSync(resolver,hostResolvers.map(ip=>"nameserver "+ip).join("\n")+"\n",{mode:0o644});
   process.env.ASTRIX_WORKLOAD_RESOLV_CONF=resolver;
   process.env.ASTRIX_WORKLOAD_NETWORK=network;
   await startWorkload(source);
   const egress=await awaitExit(),out=await workloadLogs(id);
   assert.equal(egress.state.exitCode,7);
   assert.ok(out.includes("controlled endpoint reachable"),"Named network cannot reach controlled Docker endpoint");
   console.log("PASS: real isolated workload reached controlled named-network endpoint");
   console.log("Sandbox Discord diagnostic:",out.split("\n").filter(l=>l.startsWith("gateway ")).join("; "));
   try{
     const host=await fetch("https://discord.com/api/v10/gateway",{signal:AbortSignal.timeout(10000)});
     console.log("CI host Discord gateway HTTP",host.status);
   }catch(e){console.log("CI host Discord gateway unavailable",e.cause?.code||e.name);}
   // Keep external Discord reachability as a separate explicit release blocker.
   assert.ok(out.includes("gateway reachable"),"Public Discord gateway not reachable from isolated CI container");
   console.log("PASS: isolated container reached public Discord HTTPS gateway (not authenticated bot login)");
 }finally{await stopWorkload(id).catch(()=>{});await removeServer(id).catch(()=>{});try{docker("rm","-f",fixtureName);}catch{}try{docker("network","rm",network);}catch{}db.close();rmSync(dir,{recursive:true,force:true});}
}
main().catch(e=>{console.error(e.message);process.exitCode=1;});
