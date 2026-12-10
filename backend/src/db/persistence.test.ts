import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";

function child(databasePath:string, script:string) {
  return spawnSync(process.execPath, ["--import","tsx","-e",script], {
    cwd:process.cwd(), encoding:"utf8", timeout:20000,
    env:{...process.env,NODE_ENV:"production",DATABASE_PATH:databasePath},
  });
}
test("production database refuses in-memory and relative database paths",()=>{
  for(const path of [":memory:","relative.db",""]){
    const result=child(path,'require("./src/db/sqlite.ts")');
    assert.notEqual(result.status,0);
    assert.match(result.stderr,/Production DATABASE_PATH must be an explicit absolute file path/);
  }
});
test("Render production refuses to start without persistent PostgreSQL configuration",()=>{
  const result=spawnSync(process.execPath,["--import","tsx","-e",'require("./src/db/database.ts")'],{
    cwd:process.cwd(),encoding:"utf8",timeout:20000,
    env:{...process.env,NODE_ENV:"production",RENDER:"true",DATABASE_URL:"",DATABASE_PATH:"/tmp/astrix-must-not-create.db"}
  });
  assert.notEqual(result.status,0);
  assert.match(result.stderr,/Render production requires DATABASE_URL/);
});
test("V2 database preserves chat, academy, billing and crash history across independent processes",()=>{
  const dir=mkdtempSync(join(tmpdir(),"astrix-persistence-"));
  const path=join(dir,"test.db");
  try{
    const write=child(path,`
      const {db}=require("./src/db/sqlite.ts");
      const now=new Date().toISOString();
      db.prepare("INSERT INTO users(email,username,password_hash,created_at,updated_at) VALUES ('persistent@example.test','persistent','test',?,?)").run(now,now);
      db.prepare("INSERT INTO servers(id,owner_user_id,name,type,container_name,created_at) VALUES ('persist-server',1,'Test','node','astrix-persist-server',?)").run(now);
      db.prepare("INSERT INTO workspace_progress VALUES (1,'member-start',?)").run(now);
      db.prepare("INSERT INTO staff_chat_messages(user_id,message,created_at) VALUES (1,'persisted',?)").run(now);
      db.prepare("INSERT INTO billing_coupons(code,percent,max_uses,expires_at) VALUES ('TESTCODE',10,3,?)").run(now);
      db.prepare("INSERT INTO billing_orders(id,user_id,plan,amount,coupon_code,status,created_at,updated_at) VALUES ('order-test',1,'starter',4410,'TESTCODE','paid',?,?)").run(now,now);
      db.prepare("INSERT INTO workload_alerts VALUES ('persist-server',?,1,0)").run(now);
      db.close();
    `);
    assert.equal(write.status,0,write.stderr);
    const read=child(path,`
      const assert=require("node:assert/strict");
      const {db}=require("./src/db/sqlite.ts");
      assert.equal(db.prepare("SELECT lesson_id FROM workspace_progress").get().lesson_id,"member-start");
      assert.equal(db.prepare("SELECT message FROM staff_chat_messages").get().message,"persisted");
      assert.equal(db.prepare("SELECT amount FROM billing_orders").get().amount,4410);
      assert.equal(db.prepare("SELECT exit_code FROM workload_alerts").get().exit_code,1);
      assert.equal(db.pragma("foreign_keys",{simple:true}),1);
      db.close();
    `);
    assert.equal(read.status,0,read.stderr);
  }finally{rmSync(dir,{recursive:true,force:true});}
});
