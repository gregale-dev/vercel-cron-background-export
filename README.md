# Keep Vercel Cron, run a CSV export on Gregale

Guide: [Vercel cron timing out? Keep the schedule, move the work](https://gregale.dev/articles/vercel-cron-timeout-background-export).

The Next.js handler does not generate or wait for an export. It only
authenticates Vercel, submits yesterday's UTC window, and returns the
accepted run ID. PostgreSQL keeps one row per window, and a separate
worker commits the synthetic CSV and its SHA-256.

## Local rehearsal

Use Node 22+ and Python 3.12 with a disposable PostgreSQL database.
The Next.js files are intended to be copied into an existing project.
The included tests run with plain Node; they do not need a Vercel account.

```sh
(cd next && npm test)
python -m venv .venv && . .venv/bin/activate
pip install -r backend/requirements.txt
export DATABASE_URL=postgresql://postgres:postgres@127.0.0.1:5432/export_drill
export MIGRATION_DATABASE_URL="$DATABASE_URL"
export EXPORT_KEY="$(python -c 'import secrets;print(secrets.token_urlsafe(32))')"
export CRON_SECRET="$(python -c 'import secrets;print(secrets.token_urlsafe(32))')"
export GREGALE_EXPORT_URL=http://127.0.0.1:8080
python backend/migrate.py
(cd backend && uvicorn app:app --port 8080)
```

In another shell, export the same settings. Run the handoff twice via
the harness, then execute the worker independently:

```sh
node next/test/integration.mjs start /tmp/export-receipt.json
python backend/export_once.py
python backend/export_once.py # Should find no pending export.
node next/test/integration.mjs finish /tmp/export-receipt.json
```

Use a clean fixture or a new day for another full start test. The
first invocation is deliberately expected to be new; a simple retry
returns an existing run. Never use a day expression as the sole key
if distinct tenants or reports share the queue.

## Keep a real frontend schedule on Vercel

Copy `next/app/api/cron/` into the existing app and merge the cron entry
from `next/vercel.json`. Set `CRON_SECRET`, `GREGALE_EXPORT_URL`,
`GREGALE_INVOKE_TOKEN`, and `EXPORT_KEY` as server-only values in Vercel.
Use an invocation credential scoped to the backend. Vercel supplies
the cron secret as an Authorization bearer header. Do not reuse that
secret as a Gregale credential.

Deploy `backend/` as a private app with managed PostgreSQL and separate
runtime and migration credentials (see `gregale add postgres --app
YOUR_APP --with-migrations`). If the initial deploy creates the app,
bootstrap from a scratch manifest with only `hosting`, attach the DB,
then deploy the original manifest with the release command intact.
Seal the export key as a secret; do not commit an env file.

On a test app eligible for command crons, you can configure and manually
fire the worker using these commands. This example uses a far-off
schedule so the rehearsal does not race a real occurrence:

```sh
gregale cron create --app YOUR_APP --schedule '0 0 1 1 *' --timezone UTC \
  --command python --arg /app/export_once.py --timeout-seconds 90 --skip-if-running
gregale cron run CRON_ID --wait
gregale cron update CRON_ID --disable
```

For your real installation, choose a short worker polling interval and
monitor unfinished rows, or use a supported durable dispatch triggered
by acceptance. Command crons require the app-task preview. The job store,
not the schedule, keeps execution idempotent. The guide's hosted proof
called the exact route module outside Vercel, then manually fired this
Gregale command cron. It did not register a production Vercel cron.

For real large exports, place the artifact in object storage under a
deterministic path and use a recoverable job claim or lease. Do not hold
a table transaction during a long export.
