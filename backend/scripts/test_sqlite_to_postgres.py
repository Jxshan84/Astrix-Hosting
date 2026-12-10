import os
import sqlite3
import subprocess
import sys
import tempfile
from pathlib import Path

def sql(query):
    return subprocess.check_output(["psql","-X","-w","-At","-v","ON_ERROR_STOP=1","-c",query], text=True).strip()

with tempfile.TemporaryDirectory() as directory:
    source = Path(directory) / "fixture.db"
    with sqlite3.connect(source) as db:
        db.executescript("CREATE TABLE users (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL); CREATE TABLE files (id TEXT PRIMARY KEY, user_id INTEGER REFERENCES users(id), payload BLOB);")
        db.execute("INSERT INTO users(name) VALUES (?)", ("Astrix ' fixture\n✓",))
        db.execute("INSERT INTO users(name) VALUES ('deleted')")
        db.execute("DELETE FROM users WHERE id=2")
        db.execute("INSERT INTO files VALUES (?,?,?)", ("f",1,b"\x00\xff\x0a"))
    before = source.read_bytes()
    cmd = [sys.executable, str(Path(__file__).with_name("sqlite_to_postgres.py")), str(source), "--schema", "astrix_import_test"]
    subprocess.run(cmd, check=True)
    assert sql("SELECT id || ':' || encode(convert_to(name,'UTF8'),'hex') FROM astrix_import_test.users") == "1:" + "Astrix ' fixture\n✓".encode().hex()
    assert sql("SELECT encode(payload,'hex') FROM astrix_import_test.files") == "00ff0a"
    assert sql("SELECT seq FROM astrix_import_test._source_sequence WHERE name='users'") == "2"
    assert sql("SELECT count(*) FROM astrix_import_test._source_schema WHERE object_type='table'") == "2"
    assert subprocess.run(cmd).returncode != 0, "Existing schema must never be overwritten"
    assert source.read_bytes() == before
    assert sql("SELECT count(*) FROM astrix_import_test.users") == "1"
print("PASS: real PostgreSQL import, exact text/blob values, sequence metadata, source preservation and overwrite prevention")
