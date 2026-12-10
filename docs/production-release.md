# Astrix Hosting V2 — production gates

This checklist is for the existing Vercel project and Render API only. No new projects, paid services, or production changes are authorized by this document.

## Release gates

- All GitHub Actions jobs and the current Vercel preview must pass on the same PR head.
- Verify production frontend origin and both backend-origin settings match the existing public Render HTTPS origin. Check preview variables are separate from production.
- Inspect existing Render service branch, build/start commands, deployed commit, health, runtime availability, exact allowed origins and OAuth callbacks. Never copy secret values into logs or PR comments.
- Recover a consistent backup of the currently deployed SQLite database if possible. Render Free has no persistent disk or shell access through the connected integration; do not restart it to attempt recovery. Import a recovered backup into a new private PostgreSQL schema and validate it before cutover. If recovery is impossible, an explicit owner decision and verified owner account are required before a fresh-data launch.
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

## Free managed PostgreSQL migration

The existing Neon Free project Astrix Hosting (Ohio, PostgreSQL 16) contains the verified 37-table native schema, constraints, indexes and security triggers. The restricted astrix_api role has read/write access to astrix_app but cannot create schema objects or act as a Neon administrator. Only non-user configuration defaults have been seeded. Production accounts have not been imported.

The application now uses an asynchronous pg pool for DATABASE_URL, with verified TLS, parameter binding, per-transaction client binding via AsyncLocalStorage, nested savepoints, and an advisory lock for application writer transactions. All runtime routes, authentication middleware, audit services, staff chat and workload services await database operations. SQLite remains available for local fixtures and migration tooling. On Render production, missing DATABASE_URL fails closed; production PostgreSQL startup also requires the configured owner ID to refer to an existing account, and validates all required tables and security triggers.

The importer backend/scripts/sqlite_to_postgres.py --native imports a migrated offline SQLite backup into a NEW private PostgreSQL schema. It validates SQLite integrity, source table/column sets, row counts and identity sequence high-water marks, and applies the checked-in constrained native PostgreSQL DDL. It never overwrites an existing schema. Preserve the original SQLite snapshot separately. Use a private astrix_ recovery schema, scope the application role to it, and set ASTRIX_DATABASE_SCHEMA to that exact verified namespace only after approval. This avoids overwriting or renaming the existing astrix_app schema.

For website-only hosting, ASTRIX_HOSTING_DISABLED=1 disables customer server mutations, workload/console APIs, console WebSocket upgrades and Docker monitoring; staff chat remains available. /health/api checks the actual database engine without requiring Docker.

## Secure cutover requirements

- Review and approve the exact release commit. Do not merge into main or trigger production deployments automatically.
- Recover existing production SQLite data or obtain an explicit owner decision about an unrecoverable database. Never assume the first user of an empty database is the owner.
- Confirm the real owner account in the selected PostgreSQL schema and configure OWNER_USER_ID. Configure the missing Google client secret if Google sign-in is required; never send credentials in chat or logs.
- Set DATABASE_URL using the restricted role connection string securely on Render. Preserve JWT_SECRET and other existing secrets. Set ASTRIX_DATABASE_SCHEMA to the verified data schema and keep ASTRIX_HOSTING_DISABLED=1.
- Confirm the existing Vercel production BACKEND_URL and NEXT_PUBLIC_BACKEND_URL both point at the existing Render HTTPS origin; leave preview endpoints separate.
- Retain a verified backup and rollback plan. The disposable PostgreSQL browser/backend CI proves application compatibility, not a live Render-to-Neon deployment. Do not switch the live backend until recovery and approval are resolved.
