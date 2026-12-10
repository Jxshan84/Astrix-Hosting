import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { postgresSql } from "./database.js";
import { db, databaseEngine } from "./database.js";

test("parameter placeholders do not alter quoted SQL literals",()=>{
  assert.deepEqual(postgresSql("SELECT '?' AS value, ? AS input"),{text:"SELECT '?' AS value, $1 AS input",parameters:1});
  assert.equal(postgresSql("INSERT OR IGNORE INTO users(email) VALUES (?)",true).text,"INSERT INTO users(email) VALUES ($1) ON CONFLICT DO NOTHING RETURNING id");
});

test("native PostgreSQL transactions serialize writers and roll back partial changes", {skip:databaseEngine!=="postgresql"}, async()=>{
  assert.equal(process.env.ASTRIX_CI_POSTGRES,"1");
  assert.equal(new URL(process.env.DATABASE_URL!).hostname,"127.0.0.1");
  await db.initialize();
  const unique=randomUUID();
  const now=new Date().toISOString();
  const user=await db.prepare("INSERT INTO users(email,username,password_hash,created_at,updated_at) VALUES (?,?,?,?,?)").run(unique+"@example.test",unique,"synthetic",now,now);
  const id=Number(user.lastInsertRowid);
  try {
    await assert.rejects(db.transaction(async()=>{
      await db.prepare("INSERT INTO workspace_progress VALUES (?,?,?)").run(id,"rolled-back",now);
      throw Error("fixture rollback");
    })(),/fixture rollback/);
    assert.equal(await db.prepare("SELECT 1 FROM workspace_progress WHERE user_id=? AND lesson_id='rolled-back'").get(id),undefined);
    await db.transaction(async()=>{
      await db.prepare("INSERT INTO support_rate_windows VALUES (?,?,0,0)").run(id,"fixture");
      await assert.rejects(db.transaction(async()=>{
        await db.prepare("UPDATE support_rate_windows SET count=99 WHERE user_id=? AND action=?").run(id,"fixture");
        throw Error("savepoint fixture");
      })(),/savepoint fixture/);
      assert.equal((await db.prepare("SELECT count FROM support_rate_windows WHERE user_id=? AND action=?").get(id,"fixture")).count,0);
    })();
    await Promise.all(Array.from({length:8},()=>db.transaction(async()=>{
      const row=await db.prepare("SELECT count FROM support_rate_windows WHERE user_id=? AND action=?").get(id,"fixture");
      await new Promise(resolve=>setTimeout(resolve,10));
      await db.prepare("UPDATE support_rate_windows SET count=? WHERE user_id=? AND action=?").run(row.count+1,id,"fixture");
    }).immediate()));
    assert.equal((await db.prepare("SELECT count FROM support_rate_windows WHERE user_id=? AND action=?").get(id,"fixture")).count,8);
  } finally { await db.prepare("DELETE FROM users WHERE id=?").run(id); await db.close(); }
});
