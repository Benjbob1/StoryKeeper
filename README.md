# StoryKeeper
Prototype Implementation of StoryKeeper | Web Engineering WS26

See the [frontend handover guide](FRONTEND_GUIDE.md) for local integration, API examples and browser acceptance checks.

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

In the same-origin frontend, a `401` from a protected request means the session is no longer usable. Stop showing private content and send one bodyless `POST /api/auth/logout`. Both `204` and `401` are signed-out outcomes. A `401` clears the cookie when a well-formed stale token was present. The admin can then sign in again, or the tablet can enter a current unused code issued by an admin. The browser manages the HttpOnly cookie. A stale cookie left in place can cause login to return `401` and pairing to return `400` even with otherwise valid inputs.

### Try photos and categories in IntelliJ IDEA

Generate a fictional image from `backend`. The requests load it from the ignored `uploads/` directory.

```powershell
New-Item -ItemType Directory -Force uploads | Out-Null
node --input-type=module -e "import sharp from 'sharp'; await sharp({create:{width:840,height:420,channels:3,background:'#49786e'}}).png().toFile('uploads/t03-fixture.png')"
```

Log in and pair a tablet before running the photo and category blocks. Verify that the uploaded image and thumbnail return WebP with `Cache-Control: private, no-store`. The tablet can read photos and categories. A tablet write returns 403, and a thumbnail request without a valid session returns 401. Deleting the category clears the photo's category while preserving the photo. Revoke the tablet and retry its thumbnail request before running the request that clears IntelliJ's tablet cookie. Delete the fixture photo and confirm its media returns 404.

To check persistence with the Docker backend, restart the local `app` service after uploading the fixture, using `docker compose --env-file .env --profile app restart app`. Repeat the photo detail and both media requests using the existing session before deleting the fixture.

### Try family members and music locally

From `backend`, optionally seed four fictional family members with generated portraits into the local demo family. Rerunning the seed preserves existing member records and portraits.

```powershell
npm run db:seed -- -- --family-portraits
```

Generate the ignored IntelliJ fixtures from `backend`. The MP3 encodes about one second of silence.

```powershell
New-Item -ItemType Directory -Force uploads | Out-Null
node --input-type=module -e "import sharp from 'sharp'; await sharp({create:{width:840,height:420,channels:3,background:'#49786e'}}).png().toFile('uploads/t03-fixture.png'); await sharp({create:{width:450,height:630,channels:3,background:'#8a5264'}}).png().toFile('uploads/t04-replacement.png')"
node --input-type=module -e "import {writeFileSync} from 'node:fs'; const frame=Buffer.alloc(417); Buffer.from([255,251,144,192]).copy(frame); writeFileSync('uploads/t04-fixture.mp3',Buffer.concat(Array(45).fill(frame)))"
```

Log in and pair a tablet in [backend/backend.http](backend/backend.http), then run the family and music blocks. Confirm the tablet can load the portrait and cover WebPs and gets `403` on writes. A full MP3 request returns `200` with `audio/mpeg`. For `Range: bytes=0-63`, expect `206`, `Content-Length: 64` and `Content-Range: bytes 0-63/18765`. Invalid or unsatisfiable ranges return `416` with `Content-Range: bytes */18765`. After revocation, rerun the tablet thumbnail and audio requests and expect `401`. Run the fixture deletion and logout blocks when finished.

To display a thumbnail in a browser before the frontend exists, open the local `/api/health` URL and use DevTools Console to log in. Enter only the fictional local demo credentials when prompted.

```js
await fetch("/api/auth/login", {
  method: "POST",
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify({ email: prompt("Local demo email"), password: prompt("Local demo password") })
}).then(response => response.status)
```

In the same browser profile, open `/api/family`, then open a `thumbnailUrl` from its response. The thumbnail should display as an image. Repeat with an `audioUrl` from `/api/music` to open the browser's audio player. Use an audible fictional MP3 if you want to hear playback. Use a private window with no session to verify that the same URLs return `401`.

### Try the slideshow locally

Use the seeded fictional local family while no other client is editing its slideshow settings. From `backend`, with the local backend running:

```powershell
powershell -NoProfile -File .\scripts\smoke-t05.ps1 -BaseUrl http://localhost:3000 -AdminEmail admin@storykeeper.example
```

Enter the fictional seed password at the prompt. The smoke test uploads an undated photo, a later-dated photo, and an earlier-dated photo in that order. It expects the earlier photo first and the undated photo last among its own fixtures, and also compares the full order with the photo list. It exercises settings and background music, restores the original values, deletes its photos and song, revokes its tablet, and logs out. The revoked device and used pairing code follow normal server retention. The [Railway runbook](backend/RAILWAY.md#t05-slideshow-smoke-test) documents the explicit Railway opt-in.

In IntelliJ, run the slideshow blocks after logging in, pairing and uploading the fictional song, and before revoking the tablet or deleting the song. Run the settings snapshot first and the restore block last. To check chronological ordering visually in the JSON, create fictional photos with different memory dates and one without a date. The undated photo belongs at the end.

`GET /api/slideshow` returns the complete ordered photo list and the family's settings. A family without a settings row gets a 5-second duration, autoplay enabled and no background song. An empty slideshow returns `photos: []`. Admins can PATCH a subset of settings and pass `null` to clear the song. Deleting the selected song also clears it. Playback and empty-state presentation belong to the frontend.

## Private media storage

Photos, family portraits and album covers share the 25 MiB image limit and the same JPEG, PNG, WebP, GIF, TIFF and AVIF processing. The backend stores the first frame or page as metadata-free WebP with a thumbnail and removes the staged original. Photo clients can send independent requests for multiple photos, with at most two uploads in flight.

Songs accept MPEG Layer III audio up to 50 MiB, plus an optional cover. Upload validation checks frame boundaries and decodes the audio in bounded chunks. The original MP3 bytes are stored and streamed from disk through authenticated URLs. To change the audio, delete the song and upload a new one. Deleting a song also clears its assignment as slideshow background music. Keep database and media-volume backups together.

Two uploads can stage and process files at a time. At most four more can wait, each for 15 seconds. A full queue or an expired wait returns `503 UPLOAD_BUSY`. Let the user retry just that file after current uploads finish. The size of each part is checked during staging. Every media URL supports authenticated `HEAD`. Audio supports a single byte range for seeking, and private media responses use `Cache-Control: private, no-store`.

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

The 50 MiB MP3 test uses a large ID3 tag and a few short frames. It verifies the upload and byte-range boundary. The media race tests hold staged replacement files while deletion runs, and the slideshow assignment test confirms database lock contention against deletion. The simultaneous first-settings-write test checks the result of parallel requests. Long-audio decode performance and the full set of possible race schedules are outside these tests.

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
