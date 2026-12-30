# pgstack

A small self-hosted portal for PostgreSQL. Create a project, add databases to it, and each database runs as its own Postgres 18 container with its own limits, password, TLS certificate and backups.

Designed for a small server, such as 4 GB RAM and 2 CPU cores.

![The projects page, with each database's status, memory use and port](docs/screenshots/projects.png)

<details>
<summary>More screenshots</summary>

**Database: connection details and backups**

![A database's page, with its connection details and backups](docs/screenshots/database.png)

**SQL editor**

![The SQL editor, with a query, its results and the history](docs/screenshots/sql-editor.png)

**Table structure**

![Columns, indexes and foreign keys of a table](docs/screenshots/table-structure.png)

**New database**

<img src="docs/screenshots/new-database.png" alt="Choosing a name and size for a new database" width="420">

</details>

| Part | What it does | Address |
|---|---|---|
| portal | Projects, databases, backups, table browser, SQL editor | http://localhost:3000 |
| pg-* containers | The databases, started by the portal | ports 5432 and up |
| certs | Optional, trusted certificate for public databases | |
| cloudflared | Optional, for Hyperdrive and remote portal access | |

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

SQL runs as the database's owner, and changes cannot be undone. Things only a superuser may do, such as installing some extensions, need `docker exec -it CONTAINER psql -U postgres -d DATABASE` on the server. Take a backup first when in doubt.

## Security

**The portal controls Docker, which means full control of the server. Never open it directly to the internet.** Keep `BIND_IP=127.0.0.1` on a server; see [Open the portal from anywhere](#open-the-portal-from-anywhere).

- Databases are private until you make one public.
- Connections from outside a database's container must use TLS and the password. Databases created before this rule existed follow it after a stop and start.
- Each database's user owns that database but is not a superuser. The superuser, `postgres`, only works from inside the container.
- Databases created before this rule existed still have a superuser account, which also controls the container. Their page offers **Switch account**, which keeps the data, address and password.
- **Change password** on a database's page updates Postgres and the portal together. If you changed one with SQL instead, enter it there so the page shows it again. Connections that are already open stay open; stop and start the database to drop them.
- Everyone who can sign in to the portal can do everything. It is made for one person or a team that trusts each other, not for hosting strangers' databases.

Keep a copy of `.env` somewhere safe. Database passwords are encrypted with `PORTAL_SECRET`; if it is lost or changed, the portal cannot read them, nor its own backups. Do not commit `.env`, `dns.env` or `backups/`.

## Connect your apps

Each database's page has ready-made connection strings and commands.

| Your app runs on | Use | Open ports |
|---|---|---|
| Cloudflare Workers | [Hyperdrive through a tunnel](#cloudflare-workers) | None |
| The same server, in Docker | The **Docker** string, with your app on the `pgstack` network | None |
| The same server, outside Docker | The normal connection string | None |
| Anywhere else | [Public access](#public-access) | One per public database |

Keep `sslmode=require` in every connection string. It encrypts the connection, and databases refuse unencrypted ones.

### Cloudflare Workers

Workers connect through Hyperdrive and a Cloudflare Tunnel, with no open ports. Follow [the Cloudflare guide](CLOUDFLARE.md#connect-workers-to-your-databases) step by step.

### Public access

1. Create a DNS record such as `db.example.com` pointing to the server. On Cloudflare choose **DNS only** (grey cloud), because the normal proxy does not carry Postgres.
2. Set `DB_HOST=db.example.com` in `.env`. The server's IP address also works, but without a trusted certificate.
3. For a trusted certificate, also set `ACME_EMAIL` and `CLOUDFLARE_DNS_API_TOKEN`, or another provider as described in `env.example`. Some apps, Node.js ones in particular, reject the connection without it.
4. Run `docker compose --profile tls up -d --build` (leave out `--profile tls` without step 3).
5. On the database's page choose **Make public**.

[The Cloudflare guide](CLOUDFLARE.md#use-a-domain-for-public-databases) has more detail, including servers at home and fixes for common problems.

One domain serves every database; the port tells them apart. Docker opens published ports itself and bypasses `ufw`, so limit who can connect in your hosting provider's firewall.

## Open the portal from anywhere

**SSH tunnel**, with nothing exposed:

    ssh -L 3000:localhost:3000 you@your-server

**Your own domain**, through Cloudflare Tunnel and protected by Cloudflare Access: follow [the Cloudflare guide](CLOUDFLARE.md#open-the-portal-on-your-own-domain). Set up Access before adding the route.

**Home network only:** set `BIND_IP` to the server's local address and `PORTAL_URL` to `http://THAT_ADDRESS:3000`. Never forward this port on your router. The password travels unencrypted, copy buttons do not work on `http` pages, and private databases also become reachable from your network.

## Sizes

| Size | Memory limit | CPU | Connections |
|---|---|---|---|
| small | 256 MB | 0.5 | 30 |
| medium | 768 MB | 1 | 50 |
| large | 1.5 GB | 2 | 100 |

The portal keeps 1 GB aside for the system and warns before the limits add up to more than the rest. Stopped databases do not count.

**Change size** on a database's page moves it to another size. It restarts for a few seconds and keeps its data, address and password. Go larger when queries slow down as the data grows, memory use stays near the limit, or apps report `too many clients`.

## Backups

Every running database is dumped daily at `BACKUP_HOUR` into `./backups/<container>-<id>/`. Daily backups are kept for 7 days, 4 weeks and 6 months; manual and final ones until you delete them. Stopped databases are skipped.

The portal's own data (projects, ports, passwords) is saved daily in `./backups/portal/`, encrypted with `PORTAL_SECRET`. [Moving to a new server](CLOUDFLARE.md#move-to-a-new-server-or-recover-a-lost-one) explains how to use it.

The files are on the same disk as the databases, so keep a copy elsewhere. The portal can upload each backup to Cloudflare R2: follow [the Cloudflare guide](CLOUDFLARE.md#copy-backups-to-r2). Other S3-compatible storage works with the same `BACKUP_S3_*` settings in `.env`; set `BACKUP_S3_REGION` if your provider needs one.

## Restore a backup by hand

The **Restore** button in the trash brings back a deleted database with its original data. To go back to a backup file, use these commands. They work in PowerShell and on Linux.

The examples use the `dev` database of project `ocs`. Its container is `pg-ocs-dev`, and its user and database are both `ocs_dev` (shown on the database's page). Creating the temporary database takes the superuser, `postgres`. If the page offers **Switch account**, the database has no such user yet: use `ocs_dev` instead.

**1. Copy the backup into the container.** Files are in `backups/<container>-<id>/`, or download one from the portal.

    docker cp backups/pg-ocs-dev-ID/FILE.dump pg-ocs-dev:/tmp/restore.dump

**2. Check it in a temporary database.** This does not touch your real data.

    docker exec pg-ocs-dev createdb -U postgres -O ocs_dev restore_test
    docker exec pg-ocs-dev pg_restore -U ocs_dev -d restore_test --no-owner --exit-on-error /tmp/restore.dump
    docker exec pg-ocs-dev psql -U ocs_dev -d restore_test -c "\dt"
    docker exec pg-ocs-dev dropdb -U postgres restore_test

**3. Restore over the real database.** Click **Back up now** in the portal first. This replaces every table in the backup, so changes made since then are lost. Tables created later are kept. If it fails, nothing is changed.

    docker exec pg-ocs-dev pg_restore -U ocs_dev -d ocs_dev --clean --if-exists --no-owner --single-transaction /tmp/restore.dump

**4. Remove the copy.**

    docker exec -u root pg-ocs-dev rm /tmp/restore.dump

To restore into a different database, for example prod data into dev, use the other database's container, user and name in every step.

## Deleting

Delete takes a final backup, removes the container and keeps the data for `TRASH_DAYS`. Restore brings it back with the same port and password. After that the data is erased; the backup files stay in `./backups`.

`docker compose down` stops the portal but not the databases, and reports that the `pgstack` network is still in use. That is expected.

## Copy data from Supabase

    docker exec pg-ocs-dev pg_dump "SUPABASE_CONNECTION_STRING" --schema=public --no-owner --no-privileges \
      | docker exec -i pg-ocs-dev psql -U ocs_dev -d ocs_dev

## Development

In `portal/`: `pnpm install`, then

- `pnpm test` and `pnpm typecheck`
- `pnpm test:e2e` checks a running portal end to end (set `ADMIN_EMAIL` and `ADMIN_PASSWORD`; it cleans up after itself)
- `node test/e2e-offsite.mjs` checks off-site backups against a test bucket; the settings it needs are at the top of the file
- `pnpm db:generate` after changing `server/db/schema.ts`; migrations run when the portal starts

`pnpm dev` needs `ADMIN_EMAIL`, `ADMIN_PASSWORD` and `PORTAL_SECRET` set, `openssl` on the PATH, and the `pgstack` network, which `docker compose up` creates.
