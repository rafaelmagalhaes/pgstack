# pgstack

A small self-hosted portal for PostgreSQL. Create a project, add databases to it, and each database runs as its own Postgres 18 container with its own limits, password, TLS certificate and backups.

Designed for a small server, such as 4 GB RAM and 2 CPU cores.

| Part | What it does | Address |
|---|---|---|
| portal | Projects, databases, backups, table browser, SQL editor | http://localhost:3000 |
| pg-* containers | The databases, started by the portal | ports 5432 and up |
| cloudflared | Optional, for Hyperdrive, see below | |

Portal stack: Nuxt 4, Nuxt UI 4 on Tailwind CSS, Better Auth, Drizzle (SQLite), pnpm.

## Start

1. Copy `env.example` to `.env` and fill in the blanks (`openssl rand -hex 24`).
2. `docker compose up -d --build`
3. Open http://localhost:3000 and sign in with `ADMIN_EMAIL` and `ADMIN_PASSWORD`.

## Browse data and run SQL

Click **Data** next to a running database.

- **Data:** filter, sort and page through rows. Click a row to view or edit it, tick rows to delete them. Tables without a primary key are read-only, apart from inserting.
- **Structure:** columns, indexes and foreign keys.
- **SQL:** runs one or more statements with Ctrl+Enter, or only the selected text. Results show the first 1,000 rows, and a query stops after 60 seconds. History and favorites are kept in your browser.

SQL runs as the database's owner with full rights, and changes cannot be undone. Take a backup first when in doubt.

## Security

**The portal controls Docker, which means full control of the server. Do not put it on the public internet.**

On a VPS keep `BIND_IP=127.0.0.1` and open the portal through an SSH tunnel:

    ssh -L 3000:localhost:3000 you@your-server

Keep a copy of `.env` somewhere safe. Database passwords are encrypted with `PORTAL_SECRET`; if it is lost or changed, the portal cannot read them.

Do not commit `.env` or `backups/`.

## Sizes

| Size | Memory limit | CPU | Connections |
|---|---|---|---|
| small | 256 MB | 0.5 | 30 |
| medium | 768 MB | 1 | 50 |
| large | 1.5 GB | 2 | 100 |

The portal keeps 1 GB aside for the system and warns before the limits add up to more than the rest. Stopped databases do not count.

## Backups

Every running database is dumped daily at `BACKUP_HOUR` into `./backups/<container>-<id>/`. Daily backups are kept for 7 days, 4 weeks and 6 months; manual and final ones until you delete them. Stopped databases are skipped. The files are on the same server, so copy them elsewhere too.

Restore into a database (replaces the tables that are in the backup):

    docker exec -i pg-ocs-dev pg_restore -U ocs_dev -d ocs_dev --clean --if-exists --no-owner < file.dump

## Deleting

Delete takes a final backup, removes the container and keeps the data for `TRASH_DAYS`. Restore brings it back with the same port and password. After that the data is erased; the backup files stay in `./backups`.

`docker compose down` stops the portal but not the databases, and reports that the `pgstack` network is still in use. That is expected.

## Copy data from Supabase

    docker exec pg-ocs-dev pg_dump "SUPABASE_CONNECTION_STRING" --schema=public --no-owner --no-privileges \
      | docker exec -i pg-ocs-dev psql -U ocs_dev -d ocs_dev

## Optional: Cloudflare Hyperdrive

Create a tunnel in the Workers VPC dashboard, set `TUNNEL_TOKEN`, then `docker compose --profile cloudflare up -d`.

Download the CA certificate with the button in the portal's header and upload it once:

    npx wrangler cert upload certificate-authority --ca-cert ./ca.pem --name pgstack-ca

For each database, use the fixed network address and login from its page:

    npx wrangler vpc service create ocs-prod --type tcp --tcp-port 5432 \
      --app-protocol postgresql --tunnel-id TUNNEL_ID --ipv4 172.30.0.10 \
      --certificate-authority CA_ID --cert-verification-mode verify_ca

    npx wrangler hyperdrive create ocs-prod --service-id SERVICE_ID \
      --database ocs_prod --user ocs_prod --password 'PASSWORD' --scheme postgresql

Add `--caching-disabled` to the second command if you need fresh reads straight after writes.

## Development

In `portal/`: `pnpm install`, then

- `pnpm test` and `pnpm typecheck`
- `pnpm test:e2e` checks a running portal end to end (set `ADMIN_EMAIL` and `ADMIN_PASSWORD`; it cleans up after itself)
- `pnpm db:generate` after changing `server/db/schema.ts`; migrations run when the portal starts

`pnpm dev` needs `ADMIN_EMAIL`, `ADMIN_PASSWORD` and `PORTAL_SECRET` set, `openssl` on the PATH, and the `pgstack` network, which `docker compose up` creates.
