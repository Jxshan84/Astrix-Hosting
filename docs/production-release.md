# Astrix Hosting V2 — production gates

This checklist is for the existing Vercel project and Render API only. No new projects, paid services, or production changes are authorized by this document.

## Release gates

- All GitHub Actions jobs and the current Vercel preview must pass on the same PR head.
- Verify production frontend origin and both backend-origin settings match the existing public Render HTTPS origin. Check preview variables are separate from production.
- Inspect existing Render service branch, build/start commands, deployed commit, health, runtime availability, exact allowed origins and OAuth callbacks. Never copy secret values into logs or PR comments.
- Confirm the production SQLite database path resolves to an existing persistent disk mount. Take a consistent backup and verify restore on isolated storage before schema migration. Local persistence tests do not prove Render disk persistence.
- Verify owner identity, registration/login/logout, Google and Discord OAuth, staff permission revocation, support CRUD, attachment isolation, premium authorization and WebSocket access against isolated staging data. Do not test write operations against live customer data.
- Verify dedicated gVisor engine, sandbox network policy and quotas, actual bot connectivity and crash handling. Keep workload execution disabled until verified.
- Billing remains test-only until approved real-payment provider, verified signed webhooks, entitlements, reconciliation, refunds and recurring billing are implemented.
- Obtain owner approval on the exact commit and deployment plan. Do not merge or deploy automatically.

## Rollout after explicit approval

1. Record existing frontend/backend deployment IDs, release commit, current health and backup verification.
2. Review Render's auto-deploy behavior and coordinate backend schema upgrade before switching the frontend. If this cannot be done safely with existing settings, stop for owner approval.
3. Merge only the approved PR head, deploy existing services, verify health and read-only production smoke checks. Use designated test accounts for any separately approved write checks.
4. If checks fail, restore previous frontend/backend deployments and assess database compatibility before any database restoration. Do not overwrite a live database without explicit approval.

Public support contact: https://discord.gg/tSmbepQSc3 and sasukeuchicha46535@gmail.com.

## Safe database rehearsal

After backend build, `node dist/backup-cli.js /absolute/source.db /absolute/new-backup.db` uses SQLite online backup, validates integrity and foreign keys, and refuses existing destinations. A restore rehearsal uses the backup as source and a new isolated destination. Keep real backups on approved encrypted storage with restricted access; never upload production database contents to CI. CI uses synthetic WAL data only.

## Isolated workload DNS

Docker's embedded DNS does not work inside the gVisor userspace network stack on custom bridges (see https://gvisor.dev/docs/user_guide/faq/). A named egress network now requires `ASTRIX_WORKLOAD_RESOLV_CONF`, an absolute operator-managed resolver file containing one to three non-loopback nameserver IP lines. It must be available on both the API and Docker host at the same path and must not be writable by workload users. Mounting it read-only preserves sandbox isolation. The default `none` network never mounts a resolver. Do not use host networking or configure arbitrary customer-controlled resolver paths. The production network, DNS egress policy, and tenant isolation still require verification.

## Free managed PostgreSQL migration (in progress)

Neon is the preferred free-tier database. A native asynchronous PostgreSQL repository is still required for the API. The current application uses synchronous SQLite statements, transactions, triggers, and migrations; a DATABASE_URL alone is not sufficient. Startup explicitly rejects DATABASE_URL instead of silently falling back to ephemeral SQLite.

The new backend/scripts/sqlite_to_postgres.py imports an offline SQLite backup into a NEW private PostgreSQL staging schema using standard libpq environment configuration and verified TLS for remote hosts. It never overwrites an existing schema and validates source integrity and row counts. Original DDL and SQLite identity sequence high-water marks are retained. This is a relational staging import, not the final application schema: foreign keys, default values, unique/partial indexes, triggers, permissions and transaction semantics must be implemented and tested in native PostgreSQL before switching the service. No production export has been obtained. Never point the script at a live database without an independently verified backup and explicit cutover plan.

For website-only hosting, ASTRIX_HOSTING_DISABLED=1 disables customer server mutations, workload/console APIs, console WebSocket upgrades, and Docker monitoring; staff chat remains available. /health/api checks database readiness without requiring Docker. Keep the existing Render service on its current revision until production data can be recovered safely.

The checked-in native PostgreSQL schema under backend/src/db/postgres/schema.sql preserves the current application tables, checks, foreign keys, indexes, and security triggers. The importer --native option applies this reviewed schema only in a fresh private namespace, checks the exact source table/column sets and restores identity high-water marks. This is a database-layer migration rehearsal; the API still uses SQLite and must be converted to a native async driver before cutover. Never set DATABASE_URL on the live service yet.

## Native application runtime candidate

The native adapter uses a bounded pg pool, verified TLS for remote database connections, asynchronous queries, per-transaction client binding through AsyncLocalStorage, savepoints, and a PostgreSQL advisory lock for application writer transactions. The fixed astrix_app schema is checked before listening and seeds only required non-user settings. SQLite remains available for local fixtures and existing backups. Use the dedicated astrix_api role, not the owner connection. PostgreSQL runtime and browser CI must pass before storing DATABASE_URL on Render. A separate recovery decision is still required before production cutover; no production data or owner identity is assumed.
