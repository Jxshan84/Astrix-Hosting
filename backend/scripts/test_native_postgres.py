"""Verify native PostgreSQL schema constraints on a disposable fixture only."""
import sqlite3
import subprocess
import sys
from pathlib import Path

source=Path(sys.argv[1])
now="2026-12-10T00:00:00Z"
with sqlite3.connect(source) as db:
    db.execute("PRAGMA foreign_keys=ON")
    for email,username in [("owner@example.test","owner"),("staff@example.test","staff"),("member@example.test","member")]:
        db.execute("INSERT INTO users(email,username,password_hash,created_at,updated_at) VALUES (?,?,?,?,?)",(email,username,"fixture-hash",now,now))
    db.execute("INSERT INTO staff_permissions(user_id,permission,granted_by,created_at) VALUES (2,'support_review',1,?)",(now,))
    db.execute("INSERT INTO tickets(ticket_code,user_id,user_name,subject,category,message,created_at,updated_at,assigned_user_id) VALUES ('AST-fixture','3','member','subject','general','message',?,?,2)",(now,now))
    db.execute("INSERT INTO audit_log(event_id,event_type,details_json,created_at) VALUES ('fixture','test','{}',?)",(now,))
    db.execute("INSERT INTO users(email,username,password_hash,created_at,updated_at) VALUES ('removed@example.test','removed','fixture',?,?)",(now,now))
    db.execute("DELETE FROM users WHERE username='removed'")
before=source.read_bytes()
cmd=[sys.executable,str(Path(__file__).with_name("sqlite_to_postgres.py")),str(source),"--schema","astrix_native_fixture","--native"]
subprocess.run(cmd,check=True)
assert source.read_bytes()==before

def sql(query, success=True):
    result=subprocess.run(["psql","-X","-w","-At","-v","ON_ERROR_STOP=1","-c","SET search_path TO astrix_native_fixture, pg_catalog; "+query],capture_output=True,text=True)
    assert (result.returncode==0)==success, result.stderr
    return result.stdout.strip().splitlines()[-1] if result.stdout.strip() else ""

assert sql("SELECT count(*) FROM users")=="3"
assert sql("SELECT assigned_user_id FROM tickets WHERE ticket_code='AST-fixture'")=="2"
sql("DELETE FROM staff_permissions WHERE user_id=2 AND permission='support_review'")
assert sql("SELECT assigned_user_id IS NULL FROM tickets WHERE ticket_code='AST-fixture'")=="t"
sql("DELETE FROM audit_log WHERE event_id='fixture'",False)
sql("UPDATE audit_log SET details_json='bad' WHERE event_id='fixture'",False)
sql("INSERT INTO staff_permissions(user_id,permission,granted_by,created_at) VALUES (999,'support_review',1,'now')",False)
sql("INSERT INTO staff_permissions(user_id,permission,granted_by,created_at) VALUES (2,'invalid',1,'now')",False)
sql("INSERT INTO users(email,username,password_hash,created_at,updated_at) VALUES ('owner@example.test','duplicate','hash','now','now')",False)
result=sql("WITH inserted AS (INSERT INTO users(email,username,password_hash,created_at,updated_at) VALUES ('new@example.test','new','hash','now','now') RETURNING id) SELECT id FROM inserted")
assert int(result)>=5
assert subprocess.run(cmd).returncode != 0
print("PASS: native PostgreSQL schema, retained constraints, foreign keys, audit immutability, assignment revocation, identities and source safety")
