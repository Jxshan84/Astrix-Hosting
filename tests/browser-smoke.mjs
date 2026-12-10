import assert from "node:assert/strict";
const {chromium}=await import(process.env.PLAYWRIGHT_PACKAGE||"playwright");
const base="http://127.0.0.1:3000";
const backend="http://127.0.0.1:4000";
const browser=await chromium.launch({headless:true});
function diagnose(page,label){
  page.on("pageerror",e=>console.log(label+" JS error: "+e.message.slice(0,300)));
  page.on("requestfailed",r=>console.log(label+" request failed: "+new URL(r.url()).pathname+" "+r.failure()?.errorText));
  page.on("response",r=>{if(r.status()>=400&&r.url().startsWith(base+"/_next/"))console.log(label+" asset "+r.status()+" "+new URL(r.url()).pathname);});
}
const password="CI-only-example-password-123";
async function visible(locator){await locator.waitFor({state:"visible",timeout:30000});}
async function noOverflow(page,label){
  const width=await page.evaluate(()=>({viewport:document.documentElement.clientWidth,body:document.documentElement.scrollWidth}));
  assert.ok(width.body<=width.viewport+2,label+" overflow "+JSON.stringify(width));
}
async function register(context,username){
  const r=await context.request.post(base+"/api/auth/register",{data:{username,email:username+"@example.test",password,termsAccepted:true,privacyAccepted:true}});
  assert.equal(r.status(),201);
}
try{
  const owner=await browser.newContext({viewport:{width:1280,height:800}});
  await register(owner,"ci_owner");
  const member=await browser.newContext({viewport:{width:360,height:800},isMobile:true,hasTouch:true,reducedMotion:"reduce"});
  const page=await member.newPage();diagnose(page,"member");
  await page.goto(base);await visible(page.getByRole("heading",{name:"Where Your Bots Come Alive."}));
  await noOverflow(page,"mobile home");
  assert.equal(await page.locator('a[href="https://discord.gg/tSmbepQSc3"]').first().getAttribute("target"),"_blank");
  await page.goto(base+"/register");
  await page.getByPlaceholder("Username").fill("ci_member");
  await page.getByPlaceholder("Email address").fill("ci_member@example.test");
  await page.getByPlaceholder("Password (8+ characters)").fill(password);
  await page.getByRole("checkbox").check();
  const registrationResponse=page.waitForResponse(r=>r.url()===base+"/api/auth/register"&&r.request().method()==="POST",{timeout:30000});
  await page.getByRole("button",{name:"Create Account"}).click();
  const registration=await registrationResponse;
  assert.equal(registration.status(),201,"Registration API response");
  await page.waitForURL("**/dashboard",{timeout:30000});
  const identity=await member.request.get(base+"/api/auth/me");
  assert.equal(identity.status(),200,"Registration cookie survived proxy");
  const apiHealth=await fetch(backend+"/health/api");
  assert.equal(apiHealth.status,200);
  assert.equal((await apiHealth.json()).databaseEngine,process.env.DATABASE_URL?"postgresql":"sqlite");
  const readiness=await fetch(backend+"/health/ready");
  assert.equal(readiness.status,200);
  assert.equal((await readiness.json()).provider.disabled,true);
  const catalog=await member.request.get(base+"/api/servers/catalog");
  assert.equal(catalog.status(),200);
  assert.equal((await catalog.json()).provider.connected,false);
  assert.equal((await member.request.get(base+"/api/servers")).status(),200);
  assert.equal((await member.request.post(base+"/api/servers",{data:{name:"Must not provision",type:"node"}})).status(),503);
  console.log("PASS: API-only health, read-only server catalog and disabled workload creation");
  await page.goto(base+"/login");
  await page.getByPlaceholder("Email address").fill("ci_member@example.test");
  await page.getByPlaceholder("Password",{exact:true}).fill(password);
  const loginResponse=page.waitForResponse(r=>r.url()===base+"/api/auth/login"&&r.request().method()==="POST",{timeout:30000});
  await page.getByRole("button",{name:"Sign In",exact:true}).click();
  assert.equal((await loginResponse).status(),200);
  await page.waitForURL("**/dashboard",{timeout:30000});
  await page.goto(base+"/support");
  await visible(page.getByRole("heading",{name:"Create a support ticket"}));
  await noOverflow(page,"mobile support");
  assert.equal(await page.getByRole("link",{name:"Contact Support",exact:true}).getAttribute("href"),"mailto:sasukeuchicha46535@gmail.com");
  assert.equal(await page.getByRole("link",{name:/Support Discord/}).getAttribute("href"),"https://discord.gg/tSmbepQSc3");
  await page.getByLabel("Subject",{exact:true}).fill("CI mobile ticket");
  await page.getByLabel("Description",{exact:true}).fill("Checking end-to-end support.");
  await page.getByRole("button",{name:"Submit request"}).click();
  await visible(page.getByRole("link",{name:/CI mobile ticket/}));
  await page.getByRole("link",{name:/CI mobile ticket/}).click();
  await visible(page.getByRole("heading",{name:"CI mobile ticket"}));
  await noOverflow(page,"mobile conversation");
  const code=page.url().split("/").pop();
  const op=await owner.newPage();diagnose(op,"owner");
  await op.goto(base+"/support/dashboard");
  await visible(op.getByRole("link",{name:/CI mobile ticket/}));
  await op.getByRole("link",{name:/CI mobile ticket/}).click();
  await op.getByLabel("Reply",{exact:true}).fill("CI staff reply");
  await op.getByRole("button",{name:"Send reply"}).click();
  await visible(op.getByText("CI staff reply",{exact:true}));
  await op.getByLabel("Private staff note").fill("CI confidential staff note");
  await op.getByRole("button",{name:"Save internal note"}).click();
  await visible(op.getByText("CI confidential staff note",{exact:true}));
  await page.reload();
  await visible(page.getByText("CI staff reply",{exact:true}));
  assert.equal(await page.getByText("CI confidential staff note",{exact:true}).count(),0);
  await page.goto(base+"/support/premium");await visible(page.getByRole("heading",{name:"Premium members only"}));
  assert.equal((await member.request.post(base+"/api/support/tickets",{data:{kind:"premium",subject:"Forbidden",category:"general",message:"Test"}})).status(),403);
  await page.goto(base+"/support/bugs");await visible(page.getByRole("heading",{name:"Report a bug"}));await noOverflow(page,"mobile bug report");
  await page.getByLabel("Bug title").fill("CI browser bug");
  await page.getByLabel("Steps to reproduce").fill("Open dashboard");
  await page.getByLabel("Description",{exact:true}).fill("Browser integration bug fixture.");
  await page.getByRole("button",{name:"Submit request"}).click();
  await visible(page.getByRole("link",{name:/CI browser bug/}));
  // Promote only the synthetic fixture in its own temporary SQLite database.
  const {createRequire}=await import("node:module");
  const require=createRequire(new URL("../backend/package.json",import.meta.url));
  if(process.env.DATABASE_URL){
    const url=new URL(process.env.DATABASE_URL);
    assert.equal(url.hostname,"127.0.0.1");
    assert.equal(process.env.ASTRIX_CI_POSTGRES,"1");
    const {Pool}=require("pg");
    const fixture=new Pool({connectionString:process.env.DATABASE_URL,ssl:false,max:1});
    try{assert.equal((await fixture.query("UPDATE astrix_app.users SET plan='premium' WHERE username='ci_member'")).rowCount,1);}finally{await fixture.end();}
  }else{
    const Database=require("better-sqlite3");
    const fixture=new Database(process.env.DATABASE_PATH,{fileMustExist:true});
    try{assert.equal(fixture.prepare("UPDATE users SET plan='premium' WHERE username='ci_member'").run().changes,1);}finally{fixture.close();}
  }
  await page.goto(base+"/support/premium");
  await visible(page.getByRole("heading",{name:"Create priority request"}));
  await page.getByLabel("Subject",{exact:true}).fill("CI premium request");
  await page.getByLabel("Description",{exact:true}).fill("Premium fixture request.");
  await page.getByRole("button",{name:"Submit request"}).click();
  await visible(page.getByRole("link",{name:/CI premium request/}));
  const outsider=await browser.newContext();await register(outsider,"ci_outsider");
  assert.equal((await outsider.request.get(base+"/api/support/tickets/"+code)).status(),404);
  const denied=await fetch(backend+"/health",{headers:{Origin:"https://untrusted.example.test"}});
  assert.equal(denied.status,403);
  const allowed=await fetch(backend+"/health",{headers:{Origin:base}});
  assert.equal(allowed.headers.get("access-control-allow-origin"),base);
  await op.goto(base+"/workspace");await visible(op.getByText(/Live connection active/));
  await op.getByLabel("Message",{exact:true}).fill("CI websocket staff message");
  await op.getByRole("button",{name:"Send",exact:true}).click();
  await visible(op.getByText("CI websocket staff message",{exact:true}));
  assert.equal((await member.request.get(base+"/api/workspace/chat/token")).status(),403);
  console.log("PASS: mobile home/support/conversation/bugs, registration, proxy, support contacts, private tickets and notes, premium authorization, CORS and staff WebSocket");
}finally{await browser.close();}
