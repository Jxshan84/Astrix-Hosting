import type Database from "better-sqlite3";
export function migrateSupport(db: Database.Database) {
  db.transaction(() => {
    const columns=new Set((db.prepare("PRAGMA table_info(tickets)").all() as {name:string}[]).map(c=>c.name));
    const add=(name:string,definition:string)=>{if(!columns.has(name))db.exec("ALTER TABLE tickets ADD COLUMN "+name+" "+definition);};
    add("kind","TEXT NOT NULL DEFAULT 'standard'");
    add("severity","TEXT");
    add("affected_section","TEXT");
    add("reproduction_steps","TEXT");
    add("assigned_user_id","INTEGER REFERENCES users(id) ON DELETE SET NULL");
    const notificationColumns=new Set((db.prepare("PRAGMA table_info(notifications)").all() as {name:string}[]).map(c=>c.name));
    if(!notificationColumns.has("ticket_code"))db.exec("ALTER TABLE notifications ADD COLUMN ticket_code TEXT");
    db.exec(`
      CREATE TABLE IF NOT EXISTS ticket_attachments (
        id TEXT PRIMARY KEY, ticket_id INTEGER NOT NULL REFERENCES tickets(id) ON DELETE CASCADE,
        uploader_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        name TEXT NOT NULL, mime TEXT NOT NULL, data BLOB NOT NULL, size INTEGER NOT NULL,
        created_at TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS ticket_events (
        id INTEGER PRIMARY KEY AUTOINCREMENT, ticket_id INTEGER NOT NULL REFERENCES tickets(id) ON DELETE CASCADE,
        actor_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        kind TEXT NOT NULL, detail TEXT NOT NULL, staff_only INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS ticket_reads (
        ticket_id INTEGER NOT NULL REFERENCES tickets(id) ON DELETE CASCADE,
        user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        last_event INTEGER NOT NULL DEFAULT 0, PRIMARY KEY(ticket_id,user_id)
      );
      CREATE TABLE IF NOT EXISTS support_rate_windows (
        user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        action TEXT NOT NULL, bucket INTEGER NOT NULL, count INTEGER NOT NULL,
        PRIMARY KEY(user_id,action)
      );
      CREATE INDEX IF NOT EXISTS idx_ticket_events_ticket ON ticket_events(ticket_id,id);
      CREATE INDEX IF NOT EXISTS idx_ticket_attachment_ticket ON ticket_attachments(ticket_id);
      CREATE INDEX IF NOT EXISTS idx_ticket_kind_status ON tickets(kind,status,updated_at);
      CREATE INDEX IF NOT EXISTS idx_ticket_owner ON tickets(user_id,updated_at);
      CREATE INDEX IF NOT EXISTS idx_support_notification ON notifications(user_id,ticket_code);
      CREATE TRIGGER IF NOT EXISTS clear_revoked_support_assignments AFTER DELETE ON staff_permissions
        WHEN OLD.permission='support_review' BEGIN
          UPDATE tickets SET assigned_user_id=NULL WHERE assigned_user_id=OLD.user_id;
        END;
    `);
    db.exec("UPDATE tickets SET status='in-progress' WHERE status IN ('reviewing','working')");
  }).immediate();
}
