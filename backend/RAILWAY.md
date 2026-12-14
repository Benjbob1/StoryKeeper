# Railway deployment runbook

This project has a backend service connected to the `backend` Git branch, a PostgreSQL 18 service, and an existing public domain. The settings below prepare the current connection. Apply them only after the project owner approves the deployment and confirms which reviewed revision and branch to release under T01D.

## Backend service

| Railway setting | Value |
| --- | --- |
| Source branch | `backend` (currently connected) |
| Source root | `/backend` |
| Builder | Auto-detected `Dockerfile` in the source root. Clear any custom build command or Dockerfile path override. |
| Start command | Leave blank to use the image entrypoint and default command. A Railway override can bypass the volume initialization and privilege drop. |
| Pre-deploy command | `npm run db:migrate:deploy` |
| Healthcheck path | `/api/health` |
| Healthcheck timeout | Default 300 seconds |
| Replicas | `1` |
| Public HTTP domain | `storykeeper-production-0ed02e73.up.railway.app` |
| Media volume | Attach a separate persistent volume to the backend at `/data/media`. Keep the PostgreSQL data volume attached to PostgreSQL. |

Use Railway's injected `PORT`. Keep the public domain's target port automatic or match it to `PORT` if an explicit target is required. The server binds to `0.0.0.0`. Railway terminates public TLS and forwards HTTP to the service. No application TLS certificate is required. `GET /api/health` accepts the Railway probe hostname `healthcheck.railway.app`; it returns 200 when PostgreSQL is reachable and 503 when it is unavailable. The deploy healthcheck is a readiness gate. [Dockerfiles](https://docs.railway.com/builds/dockerfiles) · [Start command](https://docs.railway.com/deployments/start-command) · [Healthchecks](https://docs.railway.com/deployments/healthchecks) · [Public networking](https://docs.railway.com/networking/public-networking)

| Backend variable | Value |
| --- | --- |
| `NODE_ENV` | `production` |
| `APP_ORIGIN` | `https://storykeeper-production-0ed02e73.up.railway.app` with no trailing slash |
| `DATABASE_URL` | `${{Postgres.DATABASE_URL}}` if the database service is named `Postgres`. Use its actual service name and verify the referenced hostname ends in `.railway.internal`. |
| `MEDIA_ROOT` | `/data/media` |
| `PAIRING_SECRET` | A new secret generated with `node -p "require('node:crypto').randomBytes(32).toString('base64url')"`. Put the result in Railway Variables and keep it out of source, logs, and chat. |
| `RAILWAY_RUN_UID` | `0` for the volume initialization step. The entrypoint changes only the mount directory to UID/GID 1000 and mode `0700`, then executes the server as `node`. |

Keep the two services in the same Railway environment. Verify PostgreSQL has no public TCP proxy. The pre-deploy command uses the private connection and has no media volume. The app requires neither `TEST_DATABASE_URL` nor `POSTGRES_PASSWORD`. Leave `DEMO_ADMIN_EMAIL` and `DEMO_ADMIN_PASSWORD` out of the service variables. [PostgreSQL networking](https://docs.railway.com/databases/postgresql) · [Pre-deploy commands](https://docs.railway.com/deployments/pre-deploy-command) · [Volume permissions](https://docs.railway.com/volumes)

### Authentication rate limits

T02 derives the cookie's `Secure` flag from the configured HTTPS `APP_ORIGIN` and requires an exact `Origin` match for unsafe requests. Express proxy trust is disabled. Login and pairing each allow 10 requests per socket-peer IP per 15 minutes, so clients sharing a Railway peer also share its quota. The separate global pairing limit is 100 requests per 15 minutes per instance.

On HTTP `429`, the frontend should explain that attempts are temporarily limited and tell the user to wait. Use `Retry-After` when present and suppress automatic retries. Quota exhaustion can affect both demo devices when they share an ingress peer. On a protected `401`, clear the private view and send a bodyless, same-origin `POST /api/auth/logout`. A stale token gets `401` with a clearing cookie; a live session gets `204`. Resume with admin login or a current unused tablet code after either response.

Railway documents `X-Real-IP` as its client IP header. The public documentation and local tests do not establish which peers this service can trust or what header guarantees apply on every reachable path. Keep the socket-peer limits until those details are verified in an authorized Railway environment using fictional data. [Railway request headers](https://docs.railway.com/networking/public-networking/specs-and-limits#technical-specifications) · [Railway edge networking](https://docs.railway.com/networking/edge-networking) · [Express proxy trust](https://expressjs.com/en/guide/behind-proxies/)

1. Confirm with Railway how to identify the trusted ingress peers and that the ingress overwrites client-supplied `X-Real-IP` values. Include alternate public and private service paths when checking whether a direct peer can reach the app.
2. Verify that trusted ingress presents the expected client addresses. With a verified, normalized client-IP key, confirm that two distinct clients get independent quotas and client-supplied forwarding headers cannot change the assigned quota. Use the socket peer for traffic outside the trusted boundary.
3. Verify that the application-wide pairing limit still applies across client addresses and that login, pairing, and logout cookies work in a browser over HTTPS. Keep proxy trust disabled if the ingress boundary cannot be established.

## Combined frontend and backend build

The root `Dockerfile` builds the Next.js static export and the backend into one image, so the public domain serves the app pages and `/api` from the same origin. To deploy it, change these two settings together in the same deployment and keep everything else in the tables above, including the domain, variables, pre-deploy command and both volumes:

| Railway setting | Value |
| --- | --- |
| Source root | `/` (repository root) |
| Builder | The root `Dockerfile`. Clear any Dockerfile path override that points to `backend/Dockerfile`. |

`APP_ORIGIN` stays the public HTTPS domain. After the deploy, check `/api/health`, open the domain in a browser, sign in as the admin, pair a tablet in a separate browser profile and repeat the FRONTEND_GUIDE.md §9 checks. To roll back to the API-only service, set the source root back to `/backend`.

## Seed the demo once

After the deploy and migration succeed, an authorized project member can open `railway ssh` for the deployed **backend service** in the correct environment. Run the following in that remote interactive shell. Paste the fictional demo password at the hidden prompt. It will be available to the seed process for this invocation only. [Railway SSH](https://docs.railway.com/cli/ssh)

```bash
cd /app
/usr/local/bin/storykeeper-entrypoint bash -c '
  set -e
  node -e "if (!URL.parse(process.env.DATABASE_URL)?.hostname.endsWith(\".railway.internal\")) { console.error(\"Expected a private Railway database URL.\"); process.exit(1); }"
  export DEMO_ADMIN_EMAIL="admin@storykeeper.example"
  IFS= read -r -s -p "Demo admin password: " DEMO_ADMIN_PASSWORD
  printf "\n"
  export DEMO_ADMIN_PASSWORD
  exec npm run db:seed
'
```

The seed creates the fictional family, admin, default slideshow settings, and sample categories. Use a generated password of at least 15 characters for a new admin. Success prints `Demo seed complete.` A repeat with the same email preserves the password and existing settings. Keep the seed separate from the start and pre-deploy commands.

To also seed the four fictional family members and their portraits for memory training, run the same interactive procedure with `exec npm run db:seed -- -- --family-portraits` as its final line. Use the backend runtime with the writable `/data/media` volume mounted. This step can add portraits after the base seed. Rerunning it preserves existing fixture rows and portraits.

## T03 photos and storage smoke test

After an authorized T03 deployment and fictional demo seed, run this from the repository root in Windows PowerShell 5.1 or PowerShell 7. The script prompts for the demo admin password without echoing it.

```powershell
& .\backend\scripts\smoke-t03.ps1 -BaseUrl 'https://storykeeper-production-0ed02e73.up.railway.app'
```

Use `-AdminEmail 'another-demo@storykeeper.example'` for a different demo admin. Use `-BaseUrl http://localhost:3000` to test a local backend whose `APP_ORIGIN` matches. The script embeds a fictional PNG and reports PASS or FAIL for each check. Exit status `0` means the smoke test passed and `1` means a check or cleanup failed.

The script deletes only its temporary photo and category, revokes its tablet, and closes its admin session. The API retains the revoked tablet record in the device list. If cleanup fails, use the displayed fixture marker to identify this run's resources before retrying cleanup.

## T04 family and music smoke test

After an authorized T04 deployment, run the [smoke script](scripts/smoke-t04.ps1) from the repository root in Windows PowerShell 5.1. It prompts for the fictional demo admin password without echoing it. Use `-AdminEmail 'another-demo@storykeeper.example'` for a different demo admin.

```powershell
& .\backend\scripts\smoke-t04.ps1 -BaseUrl 'https://storykeeper-production-0ed02e73.up.railway.app'
```

For local verification, use a backend configured with the isolated test database, temporary media storage, and an `APP_ORIGIN` matching the loopback URL.

```powershell
& .\backend\scripts\smoke-t04.ps1 -BaseUrl http://127.0.0.1:3000 -AdminEmail 'local-demo@storykeeper.example'
```

The script draws fictional portraits in memory and embeds a generated 440 Hz MP3, so it needs no media files or encoder. It verifies portrait and cover replacement, thumbnails, metadata, full and partial audio bytes, authenticated HEAD requests, unsatisfiable ranges, and tablet permissions before and after revocation.

Exit status `0` means all checks and cleanup passed. Status `1` means a check or cleanup failed. The script deletes its temporary member and song, revokes its tablet, and logs out its admin session even after a failed check. The API retains revoked device records, and pairing codes expire automatically. If cleanup needs review, use the displayed fixture marker to identify resources from that run.

## T05 slideshow smoke test

After an authorized T05 deployment, run the [smoke script](scripts/smoke-t05.ps1) from the repository root in Windows PowerShell 5.1. Use the seeded fictional demo family while no other client is editing its slideshow settings. The script prompts for the demo admin password without echoing it and uses separate admin and tablet sessions.

```powershell
& .\backend\scripts\smoke-t05.ps1 -AllowRailway -BaseUrl 'https://storykeeper-production-0ed02e73.up.railway.app'
```

Use `-AdminEmail 'another-demo@storykeeper.example'` for a different demo admin. The Railway HTTPS origin requires `-AllowRailway` and is the only supported remote origin. For local testing, omit the switch and pass `-BaseUrl 'http://localhost:3000'` or another loopback origin matching the local backend's `APP_ORIGIN`.

The script temporarily updates the slideshow settings, verifies the order of its three fictional photos against their known dates, and checks background music and tablet permissions. Cleanup restores the original settings, deletes the test's own photos and song, revokes the tablet, and logs out the admin. Exit status `0` means the checks and cleanup passed. Status `1` means a check or cleanup failed. Use the displayed fixture marker to identify this run's resources if cleanup needs review.

## Live acceptance and recovery

1. Confirm the deployment uses the corrected Dockerfile and `npm run db:migrate:deploy` reports success. Check that the backend has one replica, PostgreSQL is private, and both volumes are attached.
2. Run `curl.exe -i https://storykeeper-production-0ed02e73.up.railway.app/api/health`. Expect HTTP 200 and `{"data":{"status":"ok"}}`. Check startup logs and resource usage in Railway.
3. In the backend shell, confirm the server process runs as UID 1000 and `/data/media` is owned by UID/GID 1000 with mode `0700`. On the default image startup, `awk '/^Uid:/ {print $2}' /proc/1/status` checks the server UID and `stat -c '%u:%g %a' /data/media` checks the mount. Write a temporary marker as `node` with `/usr/local/bin/storykeeper-entrypoint sh -c 'set -C; printf "t01d\n" > /data/media/.t01d-check'`. After an approved restart, verify the marker still exists and use the PostgreSQL service's Database View to confirm the same demo admin row remains. Remove the marker you created with `/usr/local/bin/storykeeper-entrypoint rm /data/media/.t01d-check`.
4. Confirm the plan limits and costs for the two services, volumes, and backups with the project owner. Mark T01D complete only when the live checks pass.

For rollback, select the last known-good deployment in Railway and check that its code is compatible with the applied migrations. Rolling back the image does not reverse database migrations. Back up the database volume and the media volume as a coordinated pair when writes are paused. If a data restore is required, review the staged restored volumes and verify the two matching snapshots in the same environment before resuming writes. [Deployment actions](https://docs.railway.com/deployments/deployment-actions) · [Volume backups and restore](https://docs.railway.com/volumes/backups)

An unconfirmed database commit or failed file deletion can leave private orphan files on the media volume. Use the offline count and cleanup procedure in the README with the app stopped. Logs are intentionally generic and omit private data. For an incident, record the operation, response status, and time. A request ID and detailed failure tracing remain outside this prototype.
