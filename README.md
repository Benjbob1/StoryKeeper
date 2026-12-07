# StoryKeeper
Prototype Implementation of StoryKeeper | Web Engineering WS26

## Start the backend on Windows

Start Docker Desktop with the WSL 2 engine. Use Node.js 26 LTS (26.14.0 or a newer 26.x patch) and npm. In PowerShell, run this from the repository root to create local-only configuration. The command keeps any existing `.env` file.

```powershell
Set-Location backend
if (-not (Test-Path .env)) {
    $pg = node -p "require('node:crypto').randomBytes(24).toString('hex')"
    $pair = node -p "require('node:crypto').randomBytes(32).toString('base64url')"
    $demo = node -p "require('node:crypto').randomBytes(24).toString('hex')"
    $localEnv = Get-Content -Raw .env.example
    $localEnv = $localEnv -replace '(?m)^POSTGRES_PASSWORD=\r?$', "POSTGRES_PASSWORD=$pg" `
        -replace '(?m)^DATABASE_URL=\r?$', "DATABASE_URL=postgresql://storykeeper:$pg@127.0.0.1:5432/storykeeper" `
        -replace '(?m)^TEST_DATABASE_URL=\r?$', "TEST_DATABASE_URL=postgresql://storykeeper:$pg@127.0.0.1:5433/storykeeper_test" `
        -replace '(?m)^PAIRING_SECRET=\r?$', "PAIRING_SECRET=$pair" `
        -replace '(?m)^DEMO_ADMIN_PASSWORD=\r?$', "DEMO_ADMIN_PASSWORD=$demo"
    Set-Content -Encoding ascii .env $localEnv
}
```

Keep `.env` local. `APP_ORIGIN` is the exact browser origin, without a trailing slash. `PAIRING_SECRET` uses base64url and must decode to at least 32 bytes. Compose expects a URL-safe local PostgreSQL password, such as the generated hex value.

```powershell
docker compose --env-file .env up -d --wait db
npm ci
npm run db:validate
npm run db:generate
npm run db:migrate:deploy
npm run db:seed
npm run dev
```

The seed creates a fictional demo family, demo admin, two categories, and default slideshow settings. New demo admin passwords require at least 15 characters. Rerunning the seed with the same email preserves the existing password and settings. The PostgreSQL development data lives in a named volume, and the host media directory is `backend/media-data/`.

From a second terminal, run `curl.exe -i http://localhost:3000/api/health` or send the request in [backend/backend.http](backend/backend.http) using IntelliJ IDEA. A ready database returns HTTP 200 with `{"data":{"status":"ok"}}`. An unavailable database returns HTTP 503 with a JSON error.

### Try authentication in IntelliJ IDEA

Create a `local` environment in `backend/http-client.private.env.json` and set `adminEmail` and `adminPassword` to your fictional local seed credentials.

```json
{
  "local": {
    "adminEmail": "",
    "adminPassword": ""
  }
}
```

Open `backend/backend.http`, choose **Run with → local**, and run the blocks in order. Match `@origin` to `APP_ORIGIN` if you changed the local host or port. The requests keep the admin and tablet sessions separate in IntelliJ. Expect 403 when the tablet tries to generate a code and 401 after you revoke it. Run the final logout block to clear the admin session.

### Try photos and categories in IntelliJ IDEA

Generate a fictional image from `backend`. The requests load it from the ignored `uploads/` directory.

```powershell
New-Item -ItemType Directory -Force uploads | Out-Null
node --input-type=module -e "import sharp from 'sharp'; await sharp({create:{width:840,height:420,channels:3,background:'#49786e'}}).png().toFile('uploads/t03-fixture.png')"
```

Log in and pair a tablet before running the photo and category blocks. Verify that the uploaded image and thumbnail return WebP with `Cache-Control: private, no-store`. The tablet can read photos and categories. A tablet write returns 403, and a thumbnail request without a valid session returns 401. Deleting the category clears the photo's category while preserving the photo. Revoke the tablet and retry its thumbnail request before running the request that clears IntelliJ's tablet cookie. Delete the fixture photo and confirm its media returns 404.

To check persistence with the Docker backend, restart the local `app` service after uploading the fixture, using `docker compose --env-file .env --profile app restart app`. Repeat the photo detail and both media requests using the existing session before deleting the fixture.

## Private media storage

Each upload accepts one image up to 25 MiB. Clients can send independent requests for multiple photos, with at most two uploads in flight. The backend accepts JPEG, PNG, WebP, GIF, TIFF and AVIF, stores the first frame or page as metadata-free WebP, and removes the staged input. Keep database and media-volume backups together.

Media cleanup is available when a crash or filesystem error leaves unreferenced files. Stop all app processes using the database and volume before running it. From `backend`, point the compiled CLI at the matching database and media root using the local environment, then run `node dist/storage/cleanup.js` to count candidates older than 24 hours. An authorized operator can repeat it with `--apply`. The command reports counts only and checks references before considering a file eligible.

## Run the checks

From `backend`, once dependencies and the Prisma client are installed, start the separate test database and migrate it before running tests. Its data is temporary and is cleared when that container stops.

```powershell
docker compose --env-file .env --profile test up -d --wait test-db
$previousDatabaseUrl = $env:DATABASE_URL
$env:DATABASE_URL = (Get-Content .env | Where-Object { $_ -like 'TEST_DATABASE_URL=*' }).Substring('TEST_DATABASE_URL='.Length)
try {
    npm run db:migrate:deploy
    if ($LASTEXITCODE -ne 0) { throw 'Test database migration failed.' }
    npm test
    if ($LASTEXITCODE -ne 0) { throw 'Tests failed.' }
} finally {
    $env:DATABASE_URL = $previousDatabaseUrl
}
npm run typecheck
npm run build
npm audit
```

`npm start` starts the compiled backend from `dist/`. Stop `npm run dev` first if both use port 3000.

## Run the backend in Docker

Stop the host backend before using the same port for Docker. From `backend`, run the same backend image used for local Docker verification with a named volume for `/data/media`.

```powershell
docker compose --env-file .env --profile app build app
docker compose --env-file .env --profile app run --rm app npm run db:migrate:deploy
docker compose --env-file .env --profile app up -d app
curl.exe -i http://localhost:3000/api/health
```

The image build generates Prisma Client and compiles TypeScript without `DATABASE_URL`. The app container starts as the non-root `node` user. To stop the local services and keep the named volumes, run `docker compose --env-file .env --profile app --profile test stop`.

## Railway backend deployment

Use the [Railway runbook](backend/RAILWAY.md) for the service settings, one-time demo seed, and live acceptance checks.
