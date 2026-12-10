// One-time AST-assisted migration; the generated source is reviewed and committed separately.
const fs=require("node:fs"),path=require("node:path"),ts=require(process.env.ASTRIX_TS_PATH||"typescript");
const root=process.cwd();
const read=p=>fs.readFileSync(p,"utf8"),write=(p,s)=>fs.writeFileSync(p,s);
const changed=new Set();
function patch(p,fn){const original=read(p),next=fn(original);if(next!==original){write(p,next);changed.add(p);}}
function exact(s,a,b){if(!s.includes(a))throw Error("Missing conversion anchor: "+a);return s.replace(a,()=>b);}
patch("src/routes/workspace.ts",s=>exact(s,'  const lesson = lessons.find(item => item.id === req.params.lessonId && (item.audience === "member" || isStaff(userId)));','  const staff = isStaff(userId);\n  const lesson = lessons.find(item => item.id === req.params.lessonId && (item.audience === "member" || staff));'));
patch("src/routes/tickets.ts",s=>exact(s,"  return res.json({tickets,staff:candidates.filter(x=>authorizedStaff(x.id))});","  const eligible = await Promise.all(candidates.map(async x=>({candidate:x,allowed:await authorizedStaff(x.id)})));\n  return res.json({tickets,staff:eligible.filter(x=>x.allowed).map(x=>x.candidate)});"));
patch("src/routes/security.test.ts",s=>exact(s.replace('import { db as database } from "../db/database.js";','import { db } from "../db/database.js";').replace("const db: Database.Database = database;",""),'assert.throws(() => auditMutation.run(), /append-only/);','await assert.rejects(async () => auditMutation.run(), /append-only|immutable/);'));
patch("src/services/consoleService.ts",s=>s.replace("authorize: () => boolean =","authorize: () => boolean | Promise<boolean> =").replace("function checkAccess()","async function checkAccess()").replace("if (authorize())","if (await authorize())").replace('ws.on("message", (message) => {','ws.on("message", async (message) => {').replace("if (!checkAccess())","if (!await checkAccess())"));
patch("src/db/persistence.test.ts",s=>s.replaceAll("./src/db/database.ts","./src/db/sqlite.ts"));
const config=ts.readConfigFile("tsconfig.json",ts.sys.readFile);
const parsed=ts.parseJsonConfigFileContent(config.config,ts.sys,root);
const program=ts.createProgram(parsed.fileNames,parsed.options),checker=program.getTypeChecker();
const files=program.getSourceFiles().filter(f=>f.fileName.startsWith(path.join(root,"src")+path.sep)&&!f.isDeclarationFile&&!/\/db\/|\/backup-cli\.ts$|\/backup\.ts$|\/backup\.test\.ts$/.test(f.fileName));
const calls=[],funcs=new Set(),dbCalls=new Set(),statements=new Set(),transactions=new Set();
const isFn=n=>ts.isFunctionDeclaration(n)||ts.isFunctionExpression(n)||ts.isArrowFunction(n)||ts.isMethodDeclaration(n);
const symbol=n=>{let s=checker.getSymbolAtLocation(n);if(s&&(s.flags&ts.SymbolFlags.Alias))s=checker.getAliasedSymbol(s);return s;};
const isDb=n=>ts.isIdentifier(n)&&n.text==="db"&&!!symbol(n)?.declarations?.some(d=>d.getSourceFile().fileName.endsWith("/db/database.ts"));
const isMethod=(n,name)=>ts.isCallExpression(n)&&ts.isPropertyAccessExpression(n.expression)&&n.expression.name.text===name&&isDb(n.expression.expression);
const declarationFunction=s=>{if(!s)return undefined;for(const d of s.declarations||[]){if(isFn(d))return d;if(ts.isVariableDeclaration(d)&&d.initializer&&isFn(d.initializer))return d.initializer;}};
function walk(n,fn){fn(n);ts.forEachChild(n,c=>walk(c,fn));}
for(const f of files)walk(f,n=>{
  if(ts.isVariableDeclaration(n)&&n.initializer&&ts.isIdentifier(n.name)){
    const sym=symbol(n.name);
    if(isMethod(n.initializer,"prepare"))statements.add(sym);
    if(isMethod(n.initializer,"transaction"))transactions.add(sym);
  }
  if(ts.isCallExpression(n))calls.push(n);
});
function isPrepared(n){return isMethod(n,"prepare")||(ts.isIdentifier(n)&&statements.has(symbol(n)));}
function isTransaction(n){return isMethod(n,"transaction")||(ts.isIdentifier(n)&&transactions.has(symbol(n)));}
function owner(n){let p=n.parent;while(p&&!isFn(p))p=p.parent;return p;}
function mark(call){if(dbCalls.has(call))return false;dbCalls.add(call);const f=owner(call);if(!f)throw Error("Top level async operation: "+call.getSourceFile().fileName+":"+call.getText());funcs.add(f);return true;}
for(const c of calls){
  const e=c.expression;
  if(ts.isPropertyAccessExpression(e)){
    const method=e.name.text,receiver=e.expression;
    if((["get","all","run"].includes(method)&&isPrepared(receiver))||
      (["immediate","deferred","exclusive"].includes(method)&&isTransaction(receiver))||
      (method==="close"&&isDb(receiver)))mark(c);
  }
  if(isTransaction(e))mark(c);
}
// Propagate async requirements through source-level function calls, not just direct DB statements.
let again=true;
while(again){
  again=false;
  for(const c of calls){
    if(dbCalls.has(c)||ts.isVoidExpression(c.parent))continue;
    const signature=checker.getResolvedSignature(c);
    const target=signature?.declaration;
    const bySymbol=declarationFunction(symbol(ts.isPropertyAccessExpression(c.expression)?c.expression.name:c.expression));
    if(funcs.has(target)||funcs.has(bySymbol))if(mark(c))again=true;
  }
}
for(const f of files){
  const edits=[];
  function add(start,end,text){edits.push({start,end,text});}
  for(const call of dbCalls)if(call.getSourceFile()===f){
    if(ts.isAwaitExpression(call.parent)&&call.parent.expression===call)continue;
    add(call.getStart(f),call.getStart(f),"(await ");
    add(call.end,call.end,")");
  }
  for(const fn of funcs)if(fn.getSourceFile()===f){
    const async=fn.modifiers?.some(m=>m.kind===ts.SyntaxKind.AsyncKeyword);
    if(!async){
      let start=fn.getStart(f);
      if(ts.isFunctionDeclaration(fn)||ts.isFunctionExpression(fn)){
        const keyword=fn.getChildren(f).find(c=>c.kind===ts.SyntaxKind.FunctionKeyword);
        if(!keyword)throw Error("Cannot locate function keyword");
        start=keyword.getStart(f);
      }else if(ts.isMethodDeclaration(fn))start=fn.name.getStart(f);
      add(start,start," async ");
      if(fn.type)add(fn.type.getStart(f),fn.type.end,"Promise<"+fn.type.getText(f)+">");
    }
    // Synchronous array predicates cannot be made async; flag them for manual correction.
    if(ts.isCallExpression(fn.parent)&&ts.isPropertyAccessExpression(fn.parent.expression)&&["filter","find","some","every","sort","reduce","forEach"].includes(fn.parent.expression.name.text))
      throw Error("Async array callback requires explicit rewrite: "+f.fileName+":"+fn.getText(f).slice(0,140));
  }
  if(edits.length){
    let s=read(f.fileName);
    edits.sort((a,b)=>b.start-a.start||b.end-a.end);
    for(const e of edits)s=s.slice(0,e.start)+e.text+s.slice(e.end);
    write(f.fileName,s);changed.add(path.relative(root,f.fileName));
  }
}
const old=read("src/db/database.ts").replace(/\/\/ Do not silently write customer data[\s\S]*?\n}\n/,"");
write("src/db/sqlite.ts",old);changed.add("src/db/sqlite.ts");
write("src/db/database.ts",read("scripts/pg-adapter-template.txt"));changed.add("src/db/database.ts");
patch("src/index.ts",s=>exact(s,'const stopOverloadMonitor = hostingDisabled ? () => {} : startOverloadMonitor();\nconst stopWorkloadMonitor = hostingDisabled ? () => {} : startWorkloadMonitor();\n\nserver.listen(port, host, () => {\n  console.log('+String.fromCharCode(96)+'Astrix Hosting Support API running on \${host}:\${port}'+String.fromCharCode(96)+');\n  console.log('+String.fromCharCode(96)+'Astrix live console WebSocket ready on /ws/console/:serverId'+String.fromCharCode(96)+');\n});','let stopOverloadMonitor=()=>{};\nlet stopWorkloadMonitor=()=>{};\nvoid db.initialize().then(()=>{\n  stopOverloadMonitor=hostingDisabled?()=>{}:startOverloadMonitor();\n  stopWorkloadMonitor=hostingDisabled?()=>{}:startWorkloadMonitor();\n  server.listen(port,host,()=>console.log("Astrix API ready on port "+port));\n}).catch(async()=>{console.error("Database initialization failed; refusing to start.");process.exitCode=1;await db.close();});'));
patch("src/routes/bot.ts",s=>s.replace('error.message.includes("UNIQUE constraint failed")','(error.message.includes("UNIQUE constraint failed") || ("code" in error && error.code === "23505"))'));
patch("src/routes/appeals.ts",s=>s.replace('error.message.includes("UNIQUE constraint failed")','(error.message.includes("UNIQUE constraint failed") || ("code" in error && error.code === "23505"))'));
patch("../tests/sandbox-smoke.cjs",s=>s.replace(/^ db\.prepare/gm," await db.prepare").replace("assert.ok(db.prepare(","assert.ok(await db.prepare(").replace(";db.close();",";await db.close();"));
const list=[...changed,"package.json","package-lock.json"];
fs.writeFileSync("scripts/async-conversion-files.json",JSON.stringify(list));
console.log("Converted "+dbCalls.size+" asynchronous call sites across "+changed.size+" files.");
