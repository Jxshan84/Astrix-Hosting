"""Copy a consistent SQLite snapshot to a new private PostgreSQL staging schema.

This is an import rehearsal, not an application database adapter. Use libpq
environment variables / a restricted .pgpass; never pass passwords on argv.
"""
import argparse
import math
import os
import re
import sqlite3
import subprocess
import sys
from pathlib import Path

def ident(value):
    if not re.fullmatch(r"[A-Za-z_][A-Za-z0-9_]{0,62}", value):
        raise ValueError("Unsupported identifier")
    return '"' + value + '"'

def text_literal(value):
    if "\x00" in value:
        raise ValueError("PostgreSQL text cannot contain NUL")
    return "convert_from(decode('" + value.encode("utf-8").hex() + "','hex'),'UTF8')"

def literal(value, pg_type):
    if value is None:
        return "NULL"
    if pg_type == "bigint" and type(value) is int:
        return str(value)
    if pg_type == "double precision" and type(value) in (int, float) and math.isfinite(value):
        return repr(value)
    if pg_type == "text" and isinstance(value, str):
        return text_literal(value)
    if pg_type == "bytea" and isinstance(value, bytes):
        return "decode('" + value.hex() + "','hex')"
    raise ValueError("Unexpected SQLite storage type")

def copy_snapshot(source, schema, stream):
    prefix = ident(schema)
    count = 0
    with sqlite3.connect(Path(source).resolve().as_uri() + "?mode=ro", uri=True) as db:
        db.execute("PRAGMA query_only=ON")
        db.execute("BEGIN")
        if db.execute("PRAGMA integrity_check").fetchall() != [("ok",)]:
            raise ValueError("SQLite integrity check failed")
        if db.execute("PRAGMA foreign_key_check").fetchone() is not None:
            raise ValueError("SQLite foreign key violations require review")
        stream.write("BEGIN;\nCREATE SCHEMA " + prefix + ";\nREVOKE ALL ON SCHEMA " + prefix + " FROM PUBLIC;\n")
        stream.write("CREATE TABLE " + prefix + "._source_schema (object_type text, object_name text, table_name text, ddl text);\n")
        objects = db.execute("SELECT type,name,tbl_name,sql FROM sqlite_master WHERE name NOT LIKE 'sqlite_%' ORDER BY type,name").fetchall()
        for obj in objects:
            stream.write("INSERT INTO " + prefix + "._source_schema VALUES (" + ",".join(literal(x, "text") for x in obj) + ");\n")
        for kind, table, _, ddl in objects:
            if kind != "table":
                continue
            if not ddl or "CREATE VIRTUAL TABLE" in ddl.upper() or table == "_source_schema":
                raise ValueError("Unsupported source table")
            columns = db.execute("PRAGMA table_xinfo(" + ident(table) + ")").fetchall()
            types = {"INTEGER":"bigint", "TEXT":"text", "REAL":"double precision", "BLOB":"bytea"}
            if any(c[6] or c[2].upper() not in types for c in columns):
                raise ValueError("Unsupported SQLite column declaration")
            names = [ident(c[1]) for c in columns]
            target = prefix + "." + ident(table)
            defs = [name + " " + types[c[2].upper()] + (" NOT NULL" if c[3] else "") for name,c in zip(names,columns)]
            pk = sorted((c[5], ident(c[1])) for c in columns if c[5])
            if pk:
                defs.append("PRIMARY KEY (" + ",".join(n for _,n in pk) + ")")
            stream.write("CREATE TABLE " + target + " (" + ",".join(defs) + ");\n")
            rows = 0
            for row in db.execute("SELECT " + ",".join(names) + " FROM " + ident(table)):
                vals = [literal(v, types[c[2].upper()]) for v,c in zip(row,columns)]
                stream.write("INSERT INTO " + target + " VALUES (" + ",".join(vals) + ");\n")
                rows += 1
            stream.write("DO $$ BEGIN IF (SELECT count(*) FROM " + target + ") <> " + str(rows) + " THEN RAISE EXCEPTION 'Row count mismatch'; END IF; END $$;\n")
            count += 1
        # Preserve AUTOINCREMENT high-water marks for the later native identity migration.
        stream.write("CREATE TABLE " + prefix + "._source_sequence (name text PRIMARY KEY, seq bigint);\n")
        if db.execute("SELECT 1 FROM sqlite_master WHERE name='sqlite_sequence'").fetchone():
            for name, seq in db.execute("SELECT name,seq FROM sqlite_sequence"):
                stream.write("INSERT INTO " + prefix + "._source_sequence VALUES (" + literal(name,"text") + "," + literal(seq,"bigint") + ");\n")
        db.rollback()
        stream.write("COMMIT;\n")
    return count

def main():
    import tempfile
    p = argparse.ArgumentParser()
    p.add_argument("source", help="Existing offline SQLite backup")
    p.add_argument("--schema", default="astrix_import")
    args = p.parse_args()
    # No connection URL or password is passed to subprocess argv or printed.
    env = os.environ.copy()
    host = env.get("PGHOST", "")
    if not host or not env.get("PGDATABASE") or not env.get("PGUSER"):
        p.error("Set PGHOST, PGDATABASE and PGUSER securely before importing")
    if host not in ("127.0.0.1", "::1", "localhost"):
        if env.get("PGSSLMODE") != "verify-full":
            p.error("Remote PostgreSQL requires PGSSLMODE=verify-full and a trusted CA")
    try:
        # An anonymous temporary file prevents a partially generated script from being applied.
        with tempfile.TemporaryFile(mode="w+", encoding="utf-8") as script:
            count = copy_snapshot(args.source, args.schema, script)
            script.seek(0)
            result = subprocess.run(["psql", "-X", "-w", "-v", "ON_ERROR_STOP=1", "-q"],
                                    stdin=script, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
                                    env=env, timeout=600)
            if result.returncode:
                raise RuntimeError("PostgreSQL import failed; transaction rolled back. Check schema availability and connection privately.")
        print(f"Imported {count} tables into a new private staging schema; row counts verified.")
    except (ValueError, sqlite3.Error, OSError, RuntimeError, subprocess.TimeoutExpired):
        print("Import failed. Source untouched. Inspect input integrity and connection privately.", file=sys.stderr)
        return 1
    return 0

if __name__ == "__main__":
    raise SystemExit(main())
