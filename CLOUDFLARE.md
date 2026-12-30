# Using pgstack with Cloudflare

Four separate things. Do only the ones you need:

- [Connect Workers to your databases](#connect-workers-to-your-databases): no domain or open ports needed
- [Open the portal on your own domain](#open-the-portal-on-your-own-domain): from anywhere, behind Cloudflare Access
- [Use a domain for public databases](#use-a-domain-for-public-databases): for database tools and apps outside Cloudflare
- [Copy backups to R2](#copy-backups-to-r2): so a broken disk cannot take the databases and their backups together

Start everything you use in one command, and use the same one every time:

    docker compose --profile cloudflare --profile tls up -d

Leave out `--profile tls` if you do not use a domain for databases. Add `--build` after a `git pull`. Changes to `.env` only take effect after this command.

# Connect Workers to your databases

    Your Worker -> Hyperdrive -> Cloudflare Tunnel -> your database

The server connects out to Cloudflare, so you need no open ports, no static IP address and no domain. The databases can stay private.

| Part | How often |
|---|---|
| [1. Tunnel](#1-start-the-tunnel) | Once per server |
| [2. Certificate](#2-upload-the-certificate) | Once per server |
| [3. Hyperdrive](#3-create-a-hyperdrive) | Once per database |
| [4. Worker](#4-use-it-in-a-worker) | Once per Worker |

You will collect these on the way. The IDs are not secret. The tunnel token and database passwords are.

| Name | Comes from |
|---|---|
| `TUNNEL_TOKEN` | Creating the tunnel (secret) |
| `TUNNEL_ID` | The tunnel's page in Cloudflare |
| `CA_ID` | Uploading the certificate |
| `SERVICE_ID` | Command 1 in the portal |
| `HYPERDRIVE_ID` | Command 2 in the portal |

## 1. Start the tunnel

1. In the [Cloudflare dashboard](https://dash.cloudflare.com), go to **Networking > Tunnels** and create a tunnel, for example `pgstack`.
2. Cloudflare shows an install command. Do not run it. Copy only the long token at the end, which starts with `eyJ`.
3. On the server, put it in `.env`:

       TUNNEL_TOKEN=eyJ...

4. Start the tunnel:

       docker compose --profile cloudflare up -d
       docker compose logs cloudflared

The log should say `Registered tunnel connection`, and Cloudflare should show the tunnel as **Healthy**. Note the `TUNNEL_ID` from the tunnel's page.

Use a separate tunnel for each server: if two servers share a token, Cloudflare may send requests to either one.

## 2. Upload the certificate

Cloudflare's own SSL covers visitors to your websites. This certificate is for the connection from Hyperdrive to Postgres: it lets Cloudflare check that it is talking to your database.

On your computer, with Node.js installed:

1. In the portal, click **CA certificate** to download `ca.pem`.
2. In the folder with that file, run:

       npx wrangler login
       npx wrangler cert upload certificate-authority --ca-cert ./ca.pem --name pgstack-ca

Note the ID it prints: the `CA_ID`.

## 3. Create a Hyperdrive

In the portal, open a database marked **Private** and choose the **Cloudflare Workers** tab. Public databases show a different command that does not use the tunnel.

1. Copy command 1, replace `TUNNEL_ID` and `CA_ID`, and run it. Note the `SERVICE_ID` it prints.
2. Copy command 2, replace `SERVICE_ID`, and run it. Note the `HYPERDRIVE_ID` it prints. This command contains the database password, so do not share it.

Hyperdrive caches reads for a short time. Add `--caching-disabled` to command 2 if you need fresh reads straight after writes.

## 4. Use it in a Worker

Add this to the Worker's `wrangler.jsonc`:

    "compatibility_flags": ["nodejs_compat"],
    "hyperdrive": [{ "binding": "HYPERDRIVE", "id": "HYPERDRIVE_ID" }]

Then connect with `env.HYPERDRIVE.connectionString`, using `pg`, Drizzle or another Postgres library.

### Test Worker

To check the whole chain first, make a small Worker:

    mkdir pgstack-test
    cd pgstack-test
    npm init -y
    npm install pg

`wrangler.jsonc`:

```json
{
  "name": "pgstack-test",
  "main": "index.js",
  "compatibility_date": "2026-12-01",
  "compatibility_flags": ["nodejs_compat"],
  "hyperdrive": [{ "binding": "HYPERDRIVE", "id": "HYPERDRIVE_ID" }]
}
```

`index.js`:

```js
import { Client } from 'pg'

export default {
  async fetch(request, env, ctx) {
    const client = new Client({ connectionString: env.HYPERDRIVE.connectionString })
    try {
      await client.connect()
      const { rows } = await client.query('select current_database() as db, now() as time')
      return Response.json(rows[0])
    } catch (err) {
      return Response.json({ error: err.message }, { status: 500 })
    } finally {
      ctx.waitUntil(client.end())
    }
  },
}
```

Deploy it and open the address it prints:

    npx wrangler deploy

You should see the database's name and the time. The address is public, so remove the Worker afterwards with `npx wrangler delete`.

## If Workers cannot connect

| Problem | Try |
|---|---|
| Tunnel log says the token is invalid | Copy the token again, all of it |
| Tunnel log shows timeouts or failed `quic` connections | Allow outgoing UDP port 7844 in the firewall |
| Creating the Hyperdrive fails to connect | Check that the tunnel is **Healthy**, the database is **Ready** in the portal, and command 1 used the right `TUNNEL_ID` |
| It worked, then stopped after changing a database to public or back | Make it private again: a public database may use a different certificate |
| Certificate errors after reinstalling the portal | A new install makes a new certificate. Upload the new `ca.pem` and create the service and Hyperdrive again |

# Open the portal on your own domain

Needs a domain on Cloudflare and the [tunnel](#1-start-the-tunnel). It works behind a home router, without a static IP address or a reverse proxy.

The portal controls the whole server, so keep this order. Otherwise it is open to the internet until you finish.

1. **Lock the address.** In **Zero Trust > Access controls > Applications**, create a **Self-hosted and private** application for `portal.example.com`, with a policy that allows only your email address.
2. **Add the route.** In **Networking > Tunnels**, open your tunnel, then **Routes > Add route > Published application**. Use the same address, with the service URL `http://portal:3000`. Type `portal` as it is: that is its name inside Docker.
3. **Tell the portal.** In `.env`, keep `BIND_IP=127.0.0.1` and set:

       PORTAL_URL=https://portal.example.com

   Then run the `docker compose` command from the top of this page.
4. **Check the lock:**

       curl -sI https://portal.example.com

   In PowerShell, type `curl.exe`. A `302` to `cloudflareaccess.com` is right. A `200` means the portal is open to everyone: delete the route and check step 1.

If Cloudflare has a problem, you can still get in with `ssh -L 3000:localhost:3000 you@your-server`.

| Problem | Try |
|---|---|
| Error 525, or another web server answers | The DNS record points to an IP address instead of the tunnel, often an old record or a `*` record. Delete the old `portal` record and add the route again. It should be a proxied `CNAME` to `TUNNEL_ID.cfargotunnel.com` |
| Error 502 | The service URL must be `http://portal:3000`, not `https` |
| The page loads but signing in fails | `PORTAL_URL` must match the address exactly, including `https://` |

# Use a domain for public databases

Gives public databases a name such as `db.example.com` and a certificate that apps trust. Workers do not need this.

1. **Add a DNS record** of type `A`, named `db`, set to **DNS only** (grey cloud). The normal proxy does not carry Postgres.
   - On a VPS, use its public address.
   - At home, use the server's local address, such as `192.168.0.10`. The name then works only inside your network, and you do not need to open your router.
2. **Create an API token** in **My Profile > API Tokens** with the **Edit zone DNS** template, for your domain only. This is not the tunnel token.
3. **Set these in `.env`:**

       DB_HOST=db.example.com
       ACME_EMAIL=you@example.com
       CLOUDFLARE_DNS_API_TOKEN=...

4. **Start it** with the command from the top of this page, including `--profile tls`, and follow the log:

       docker compose logs -f certs

   Wait for `Server responded with a certificate`. Do not restart it while it is waiting.
5. In the portal, choose **Make public** on a database. Within a minute it should say **It has a trusted certificate**. Renewals are automatic and need no restart.

In Node.js apps, use `sslmode=verify-full` in the connection string. It avoids a warning from the `pg` driver and checks the certificate.

| Problem | Try |
|---|---|
| `waiting for record propagation` repeats until it gives up | Common on home networks that intercept DNS. Create a file `dns.env` next to `docker-compose.yml` with the line `LEGO_DNS_PROPAGATION_WAIT=60s`, then retry as below. Keep the file: renewals need it too |
| `An identical record already exists` | An interrupted attempt left a record behind. Delete the `TXT` record `_acme-challenge.db` in Cloudflare DNS, then retry |
| The portal still shows an IP address | Private databases always do. For a public one, check `docker compose exec portal printenv DB_HOST` and run the start command again |
| Host not found at home | Some routers block names that point to local addresses. Use `1.1.1.1` as the DNS server on your computer |
| `no pg_hba.conf entry ... no encryption` | Turn on SSL in your app or database tool |

To retry without waiting an hour:

    docker compose --profile tls up -d --force-recreate certs

# Copy backups to R2

Needs no domain or tunnel. Every finished backup is also uploaded to a private bucket, including the ones you already have. Once a day the portal also uploads its own data: projects, ports, passwords and certificate authority, encrypted with `PORTAL_SECRET`.

1. In the Cloudflare dashboard, open **R2 object storage**. Cloudflare may ask you to activate R2 first.
2. **Create a bucket**, for example `pgstack-backups`. Leave public access off: the files contain all your data.
3. On the R2 **Overview** page, under **Account Details**, choose **Manage** next to **API Tokens**, then **Create Account API token**:
   - Permission: **Object Read and Write**
   - Only for the bucket you just made
4. Copy the **Access Key ID** and **Secret Access Key**. The secret is shown only once.
5. On the server, fill these in in `.env`:

       BACKUP_S3_ENDPOINT=https://ACCOUNT_ID.r2.cloudflarestorage.com
       BACKUP_S3_BUCKET=pgstack-backups
       BACKUP_S3_ACCESS_KEY_ID=...
       BACKUP_S3_SECRET_ACCESS_KEY=...

   A bucket in the EU jurisdiction uses `https://ACCOUNT_ID.eu.r2.cloudflarestorage.com`.
6. Run the `docker compose` command from the top of this page.

Each backup on a database's page now shows **Off-site** once its copy is stored. If a copy fails, the projects page shows a warning with the reason, and the portal tries again every hour.

- Copies follow the backups on the server: when a backup expires or you delete it, its copy goes too.
- **Delete now** in the trash keeps the copies. The portal no longer manages them after that, so remove them in Cloudflare when you no longer need them.
- To protect copies even from someone who gets into the server, add a **bucket lock rule** of 7 days in the bucket's settings. Backups younger than that can then not be deleted, in the portal either.

## Move to a new server, or recover a lost one

You need the bucket and the `.env` of the old server. `PORTAL_SECRET` must be the same, so keep a copy of `.env` somewhere safe.

1. Install pgstack on the new server and put the old `.env` in place. **Do not start it yet.**
2. In the bucket, open the `portal` folder and download the newest `.backup` file. Put it on the server in `backups/portal/`.
3. In the `pgstack` folder, restore it with the file's name:

       docker compose run --rm --build portal node restore.ts FILE.backup

4. Run the `docker compose` command from the top of this page and sign in. Your projects are listed, and the databases show as not running.
5. Click **Start** on each database. It comes back **empty**, with its old port and password, so connection strings and Hyperdrive keep working once the server is reachable at the old address or through the old tunnel.
6. For each database, download its newest `.dump` file from its folder in the bucket and follow [Restore a backup by hand](README.md#restore-a-backup-by-hand).

If the old server still runs, stop its tunnel first, so that Cloudflare does not send requests to both.

| Problem | Try |
|---|---|
| Restoring says `Cannot decrypt this file` | Use the `PORTAL_SECRET` of the old server |
| The portal does not start, and its log says `also set BACKUP_S3_...` | Fill in all four settings, or leave all four blank |
| `SignatureDoesNotMatch` or `InvalidAccessKeyId` | Copy both keys again. If the secret is lost, create a new token |
| `AccessDenied` | The token needs **Object Read and Write** for this bucket |
| `NoSuchBucket` | Check the bucket's name, and the `.eu` endpoint for an EU bucket |
