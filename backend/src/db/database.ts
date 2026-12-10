import Database from "better-sqlite3";
import path from "node:path";
import { runMigrations } from "./migrations.js";
import { migrateSupport } from "./supportSchema.js";

// Do not silently write customer data to ephemeral SQLite when a PostgreSQL URL is supplied.
if (process.env.DATABASE_URL?.trim()) {
  throw new Error("PostgreSQL application cutover is not yet implemented. Refusing SQLite fallback.");
}
const configuredDatabasePath = process.env.DATABASE_PATH?.trim();
if (process.env.NODE_ENV === "production" && (!configuredDatabasePath || configuredDatabasePath === ":memory:" || !path.isAbsolute(configuredDatabasePath))) {
  throw new Error("Production DATABASE_PATH must be an explicit absolute file path on persistent storage.");
}
const databasePath = configuredDatabasePath === ":memory:"
  ? ":memory:"
  : configuredDatabasePath
    ? path.resolve(configuredDatabasePath)
    : path.resolve(__dirname, "../../astrix-hosting.db");

export const db = new Database(databasePath);

db.pragma("busy_timeout = 5000");
db.pragma("journal_mode = WAL");
db.pragma("foreign_keys = ON");

db.exec(`
  CREATE TABLE IF NOT EXISTS tickets (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    ticket_code TEXT UNIQUE NOT NULL,
    user_id TEXT NOT NULL,
    user_name TEXT NOT NULL,
    plan TEXT NOT NULL DEFAULT 'free',
    subject TEXT NOT NULL,
    category TEXT NOT NULL,
    message TEXT NOT NULL,
    priority TEXT NOT NULL DEFAULT 'normal',
    status TEXT NOT NULL DEFAULT 'pending',
    assigned_to TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS ticket_messages (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    ticket_id INTEGER NOT NULL,
    sender_id TEXT NOT NULL,
    sender_name TEXT NOT NULL,
    sender_role TEXT NOT NULL,
    message TEXT NOT NULL,
    created_at TEXT NOT NULL,
    FOREIGN KEY(ticket_id) REFERENCES tickets(id)
  );

  CREATE TABLE IF NOT EXISTS support_staff (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    discord_id TEXT UNIQUE NOT NULL,
    display_name TEXT NOT NULL,
    role TEXT NOT NULL DEFAULT 'support',
    active INTEGER NOT NULL DEFAULT 1
  );
`);

db.exec(`
  CREATE TABLE IF NOT EXISTS site_settings (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    support_enabled INTEGER NOT NULL DEFAULT 1,
    work_start TEXT NOT NULL DEFAULT '09:00',
    work_end TEXT NOT NULL DEFAULT '21:00',
    timezone TEXT NOT NULL DEFAULT 'Asia/Kolkata'
  );

  CREATE TABLE IF NOT EXISTS announcements (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    title TEXT NOT NULL,
    message TEXT NOT NULL,
    enabled INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );

  INSERT OR IGNORE INTO site_settings
  (id, support_enabled, work_start, work_end, timezone)
  VALUES (1, 1, '09:00', '21:00', 'Asia/Kolkata');
`);

db.exec(`
  CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    email TEXT UNIQUE NOT NULL,
    username TEXT UNIQUE NOT NULL,
    password_hash TEXT NOT NULL,
    discord_id TEXT UNIQUE,
    plan TEXT NOT NULL DEFAULT 'free',
    role TEXT NOT NULL DEFAULT 'user',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  ); `); const userColumns = db .prepare("PRAGMA table_info(users)") 
  .all() as Array<{ name: string }>;
if (!userColumns.some((column) => column.name === "google_id")) { 
  db.exec("ALTER TABLE users ADD COLUMN google_id TEXT");
}
db.exec(` CREATE UNIQUE INDEX IF NOT EXISTS idx_users_google_id ON 
  users(google_id) WHERE google_id IS NOT NULL
`);

// Terms and Privacy acceptance migration
const userColumnsAfterPolicy = db.prepare("PRAGMA table_info(users)").all() as Array<{ name: string }>;

if (!userColumnsAfterPolicy.some((column) => column.name === "terms_accepted_at")) {
  db.exec("ALTER TABLE users ADD COLUMN terms_accepted_at TEXT");
}

if (!userColumnsAfterPolicy.some((column) => column.name === "privacy_accepted_at")) {
  db.exec("ALTER TABLE users ADD COLUMN privacy_accepted_at TEXT");
}

db.exec(`
  CREATE TABLE IF NOT EXISTS servers (
    id TEXT PRIMARY KEY,
    owner_user_id INTEGER NOT NULL,
    name TEXT NOT NULL,
    type TEXT NOT NULL,
    container_name TEXT NOT NULL,
    created_at TEXT NOT NULL,
    FOREIGN KEY (owner_user_id) REFERENCES users(id) ON DELETE CASCADE
  );

  CREATE INDEX IF NOT EXISTS idx_servers_owner
  ON servers(owner_user_id);
`);

  runMigrations(db);
  migrateSupport(db);
  db.exec(`
    CREATE TABLE IF NOT EXISTS workspace_progress (
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      lesson_id TEXT NOT NULL,
      completed_at TEXT NOT NULL,
      PRIMARY KEY (user_id, lesson_id)
    );
    CREATE TABLE IF NOT EXISTS staff_chat_messages (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      message TEXT NOT NULL CHECK(length(message) BETWEEN 1 AND 1000),
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_staff_chat_user ON staff_chat_messages(user_id, id);
    CREATE TABLE IF NOT EXISTS staff_profiles (
      user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
      title TEXT NOT NULL,
      perks TEXT NOT NULL DEFAULT '',
      updated_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS billing_coupons (
      code TEXT PRIMARY KEY,
      percent INTEGER NOT NULL CHECK(percent BETWEEN 1 AND 50),
      max_uses INTEGER NOT NULL CHECK(max_uses BETWEEN 1 AND 10000),
      expires_at TEXT NOT NULL,
      active INTEGER NOT NULL DEFAULT 1 CHECK(active IN (0,1))
    );
    CREATE TABLE IF NOT EXISTS billing_orders (
      id TEXT PRIMARY KEY,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      plan TEXT NOT NULL CHECK(plan IN ('starter','pro','premium')),
      amount INTEGER NOT NULL CHECK(amount > 0),
      coupon_code TEXT REFERENCES billing_coupons(code),
      status TEXT NOT NULL CHECK(status IN ('pending','paid','expired','failed')),
      provider_session TEXT UNIQUE,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_billing_coupon_orders ON billing_orders(coupon_code,status);
    CREATE UNIQUE INDEX IF NOT EXISTS idx_billing_pending_user ON billing_orders(user_id) WHERE status='pending';
    CREATE TABLE IF NOT EXISTS workload_credentials (
      server_id TEXT PRIMARY KEY REFERENCES servers(id) ON DELETE CASCADE,
      iv TEXT NOT NULL, ciphertext TEXT NOT NULL, tag TEXT NOT NULL, updated_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS workload_state (
      server_id TEXT PRIMARY KEY REFERENCES servers(id) ON DELETE CASCADE,
      desired_running INTEGER NOT NULL DEFAULT 0 CHECK(desired_running IN (0,1))
    );
    CREATE TABLE IF NOT EXISTS workload_alerts (
      server_id TEXT NOT NULL REFERENCES servers(id) ON DELETE CASCADE,
      finished_at TEXT NOT NULL,
      exit_code INTEGER NOT NULL,
      oom INTEGER NOT NULL CHECK(oom IN (0,1)),
      PRIMARY KEY(server_id, finished_at)
    );
  `);

