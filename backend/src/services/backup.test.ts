import assert from "node:assert/strict";
import {test} from "node:test";
import {mkdtemp,rm} from "node:fs/promises";
import {tmpdir} from "node:os";
import path from "node:path";
import Database from "better-sqlite3";
import {copyVerifiedDatabase} from "./backup.js";
test("online WAL backup and isolated restore preserve committed data without overwriting source or backup",async()=>{
  const dir=await mkdtemp(path.join(tmpdir(),"astrix-restore-"));
  const src=path.join(dir,"source.db"),backup=path.join(dir,"backup.db"),restore=path.join(dir,"restore.db");
  const db=new Database(src);
  try{
    db.pragma("journal_mode=WAL");db.pragma("wal_autocheckpoint=0");
    db.exec("CREATE TABLE users(id INTEGER PRIMARY KEY); CREATE TABLE tickets(id INTEGER PRIMARY KEY, owner INTEGER REFERENCES users(id), body TEXT); INSERT INTO users VALUES(1); INSERT INTO tickets VALUES(1,1,'committed before backup')");
    await copyVerifiedDatabase(src,backup);
    db.prepare("INSERT INTO tickets VALUES(2,1,?)").run("committed after backup");
    await copyVerifiedDatabase(backup,restore);
    const restored=new Database(restore);
    try{assert.deepEqual(restored.prepare("SELECT body FROM tickets ORDER BY id").all(),[{body:"committed before backup"}]);restored.prepare("INSERT INTO tickets VALUES(3,1,?)").run("restore rehearsal only");}finally{restored.close();}
    await assert.rejects(copyVerifiedDatabase(src,backup),{code:"EEXIST"});
    await assert.rejects(copyVerifiedDatabase(src,src));
    assert.equal(db.prepare("SELECT count(*) AS n FROM tickets").get() && (db.prepare("SELECT count(*) AS n FROM tickets").get() as {n:number}).n,2);
    const originalBackup=new Database(backup,{readonly:true});
    try{assert.equal((originalBackup.prepare("SELECT count(*) AS n FROM tickets").get() as {n:number}).n,1);}finally{originalBackup.close();}
  }finally{db.close();await rm(dir,{recursive:true,force:true});}
});
