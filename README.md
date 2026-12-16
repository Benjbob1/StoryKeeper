# StoryKeeper
Prototype Implementation of StoryKeeper | Web Engineering WS26

See the [frontend handover guide](FRONTEND_GUIDE.md) for local integration, API examples and browser acceptance checks.

## Start the backend on Windows or macOS

Use Node.js 26 LTS (26.14.0 or a newer 26.x patch) with its bundled npm, and Docker Desktop with Compose. Run `node -p "process.platform + ' ' + process.arch"` to check the Node installation. The default setup uses local ports 3000 for the backend and 5432 for PostgreSQL, with 5433 reserved for the optional test database.

- **Windows:** Start Docker Desktop with the WSL 2 engine and use PowerShell.
- **macOS:** Start Docker Desktop for your Mac’s architecture and use Terminal. Use native `arm64` Node on Apple Silicon and `x64` Node on Intel. The pinned Argon2 package ships an Apple Silicon prebuild. On Intel it builds from source during `npm ci`, so install Python 3 and the Xcode Command Line Tools (`xcode-select --install`) first. [Docker Desktop for Mac](https://docs.docker.com/desktop/setup/install/mac-install/) · [node-gyp prerequisites](https://github.com/nodejs/node-gyp#on-macos)

Run these commands from the repository root in either shell:

```text
cd backend
node scripts/setup-local.mjs
docker compose --env-file .env up -d --wait db
npm ci --include=optional
npm run db:validate
npm run db:generate
npm run db:migrate:deploy
npm run db:seed
npm run dev
```

The setup script creates `backend/.env` from the checked-in template with random local PostgreSQL, pairing and fictional admin credentials. It leaves an existing file untouched. Keep it private and use a local shell without deployment environment variables. `APP_ORIGIN` defaults to `http://localhost:3000`. Set it to the exact frontend dev origin (`http://localhost:5173`, the Next.js dev server) before starting the backend for frontend work. [Frontend dev setup](FRONTEND_GUIDE.md#2-local-development)

The seed creates a fictional demo family, demo admin, two categories, and default slideshow settings. New demo admin passwords require at least 15 characters. Rerunning the seed with the same email preserves the existing password and settings. The PostgreSQL development data lives in a named volume, and the host media directory is `backend/media-data/`.

Open [local API health](http://localhost:3000/api/health) in a browser or run the health request in [backend/backend.http](backend/backend.http). A ready database returns HTTP 200 with `{"data":{"status":"ok"}}`. An unavailable database returns HTTP 503 with a JSON error.

### macOS dependency notes

- Compose runs PostgreSQL 17 in Docker with native Linux images for ARM64 and x64. The npm scripts run on the host and use the same Prisma validate, generate, migrate and seed commands on both platforms. Prisma selects its platform tooling during install and CLI use. [PostgreSQL image metadata](https://github.com/docker-library/official-images/blob/master/library/postgres) · [Prisma system requirements](https://www.prisma.io/docs/orm/v7/reference/system-requirements)
- The lockfile includes both Darwin architectures for Sharp and its libvips packages, esbuild, TypeScript, Rolldown and Lightning CSS. Install locally with optional dependencies enabled each time you switch platforms or Node architecture. Argon2’s prebuilds are inside its npm package, and the MP3 decoder uses WebAssembly, so neither needs a separate Darwin optional package entry. [Sharp installation](https://sharp.pixelplumbing.com/install/) · [MP3 decoder](https://github.com/eshaz/wasm-audio-decoders/tree/main/src/mpg123-decoder)
- Local startup, seeding and the setup-script regression test were verified on Windows x64. Startup, seeding, the full test suite and the Docker build were also run on macOS (Apple Silicon). Intel Macs remain unverified.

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

### Reusable pairing for a presentation

Demo pairing is off by default. Enable it only for the presentation. Each attendee who enters the same eight-digit code in **Set up this tablet** gets a separate read-only device and session for the configured family. Pairing uses the existing per-IP and global limits, including when attendees share an ingress IP.

1. Prepare a dedicated demo family. Run the existing seed with a unique demo admin email and password on a fresh demo database, or use the seeded **StoryKeeper Demo Family** if it is already reserved for public demos. The seed reuses its fixed family ID and preserves existing content. If that family contains private data, use a separate demo database. Upload only fictional or explicitly public material, including photos, portraits, descriptions, and music, and review it in **Preview as viewer** before sharing the code. See the [Railway seed instructions](backend/RAILWAY.md#seed-the-demo-once).
2. Sign in as that family's admin and open `/api/auth/me` on the same origin in the same browser profile. Confirm `data.familyName`, then copy `data.familyId` (a UUID). Keep that admin profile separate from the profiles used to pair tablets.
3. Set `DEMO_FAMILY_ID` to that UUID and `DEMO_PAIRING_CODE` to a randomly chosen string of exactly eight ASCII digits. Preserve any leading zeroes. For a local backend, set both in `backend/.env` and restart. For the local Compose app, set both in `backend/.env` and apply the updated environment with `docker compose --env-file .env --profile app up -d app` from `backend`. On Railway, set both as runtime variables on the backend app service in the intended environment and apply the deployment after approval. Keep the code out of source, logs, and build settings.
4. Confirm `/api/health` is ready and pair from two separate browser profiles before sharing the code. Startup rejects incomplete or malformed settings, an unknown family ID, or a code matching an unexpired regular pairing code. If there is a collision, choose another code. Regular pairing codes still expire after 10 minutes and can be used once.

After the presentation, remove both variables (or leave both empty) and apply the configuration again so new demo pairings stop. Existing tablet sessions can last up to 180 days. Sign in as the demo family admin and disconnect the presentation devices under **Tablets**. The app lists demo devices alongside regular devices, so use recognizable tablet names or disconnect every active tablet in a family reserved solely for the event. The API equivalent is `GET /api/devices` followed by `DELETE /api/devices/{id}` for each device being disconnected. Verify that a disconnected tablet receives `401` on its next protected request.

### Try photos and categories in IntelliJ IDEA

Generate a fictional image from `backend`. The requests load it from the ignored `uploads/` directory.

```text
node -e "require('node:fs').mkdirSync('uploads', { recursive: true })"
node --input-type=module -e "import sharp from 'sharp'; await sharp({create:{width:840,height:420,channels:3,background:'#49786e'}}).png().toFile('uploads/t03-fixture.png')"
```

Log in and pair a tablet before running the photo and category blocks. Verify that the uploaded image and thumbnail return WebP with `Cache-Control: private, no-store`. The tablet can read photos and categories. A tablet write returns 403, and a thumbnail request without a valid session returns 401. Deleting the category clears the photo's category while preserving the photo. Revoke the tablet and retry its thumbnail request before running the request that clears IntelliJ's tablet cookie. Delete the fixture photo and confirm its media returns 404.

To check persistence with the Docker backend, restart the local `app` service after uploading the fixture, using `docker compose --env-file .env --profile app restart app`. Repeat the photo detail and both media requests using the existing session before deleting the fixture.

### Try family members and music locally

From `backend`, optionally seed four fictional family members with generated portraits into the local demo family. Rerunning the seed preserves existing member records and portraits.

```text
npm run db:seed -- -- --family-portraits
```

Generate the ignored IntelliJ fixtures from `backend`. The MP3 encodes about one second of silence.

```text
node -e "require('node:fs').mkdirSync('uploads', { recursive: true })"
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

The T03, T04 and T05 `backend/scripts/smoke-t*.ps1` scripts are optional PowerShell developer tools. T04 also uses Windows `System.Drawing`. On macOS, use the IntelliJ HTTP examples or the browser checks in the frontend guide.

For the optional T05 smoke script on Windows, use the seeded fictional local family while no other client is editing its slideshow settings. From `backend`, with the local backend running:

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

## Start the frontend

The frontend lives in `frontend/` (Next.js, static export). In `backend/.env`, set `APP_ORIGIN=http://localhost:5173` and restart the backend. Then, from the repository root with Node 26:

```text
cd frontend
npm ci
npm run dev
```

Open http://localhost:5173. The dev server forwards `/api` to the backend on port 3000 (set `BACKEND_URL` to use another port).

- **Admin:** sign in with the fictional seed credentials from `backend/.env`. The sidebar has Dashboard, Photos, Family members, Music, Slideshow, Tablets and Preview as viewer.
- **Tablet:** in admin → Tablets, choose **Create pairing code**. On the tablet, choose **Set up this tablet** and enter the 8-digit code. A code works once, for 10 minutes, and the tablet then stays signed in until it is disconnected.
- **One role per browser:** the session cookie is shared by all tabs of a browser profile, so signing in as admin replaces a tablet session and pairing replaces an admin session. To try both on one computer, use a private window or a second browser for the tablet, or use **Preview as viewer** from admin.
- Memory training needs at least four family members with different names. `npm run db:seed -- -- --family-portraits` in `backend` adds four fictional ones.

Frontend checks, from `frontend`: `npm run typecheck`, `npm run lint`, `npm test` and `npm run build` (writes the static export to `frontend/out/`).

### Language

StoryKeeper starts in English. Choose **English** or **Deutsch** in the sign-in or admin header, or in the tablet footer. The interface updates immediately and the choice is stored in this browser profile's `localStorage` for the current site. Other browsers and tablets can make their own choice. Family names, photo descriptions and other saved content appear as entered. Native file pickers, date pickers and media controls follow the browser or device language.

To add or edit translations, use matching keys in [en.ts](frontend/lib/messages/en.ts) and [de.ts](frontend/lib/messages/de.ts). Keep interpolation placeholders such as `{name}` in both versions and pass their values when calling `t` from `useLocale()`. Missing German entries fall back to English. Run the frontend tests to check the dictionaries.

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

On macOS, use the following from `backend`. The subshell scopes the test database URL to the migration command.

```sh
docker compose --env-file .env --profile test up -d --wait test-db
(export DATABASE_URL="$(node --env-file=.env -p 'process.env.TEST_DATABASE_URL')"; npm run db:migrate:deploy) &&
  npm test &&
  npm run typecheck &&
  npm run build
npm audit
```

`npm start` starts the compiled backend from `dist/`. Stop `npm run dev` first if both use port 3000.

The 50 MiB MP3 test uses a large ID3 tag and a few short frames. It verifies the upload and byte-range boundary. The media race tests hold staged replacement files while deletion runs, and the slideshow assignment test confirms database lock contention against deletion. The simultaneous first-settings-write test checks the result of parallel requests. Long-audio decode performance and the full set of possible race schedules are outside these tests.

## Run the full app in Docker (local demo fallback)

Stop the host backend before using the same port for Docker. The `app` service builds the root `Dockerfile`, which bundles the Next.js static export with the backend, so one container serves the pages and `/api` on http://localhost:3000. Use `APP_ORIGIN=http://localhost:3000` (the default) for this setup. From `backend`, run the image with a named volume for `/data/media`. The volume is separate from the host `backend/media-data/`, so media uploaded through the host backend does not appear here.

```text
docker compose --env-file .env --profile app build app
docker compose --env-file .env --profile app run --rm app npm run db:migrate:deploy
docker compose --env-file .env --profile app up -d app
```

Open [local API health](http://localhost:3000/api/health) to check startup, then http://localhost:3000 for the app. Without a frontend export in `backend/public`, the server is API-only, as with `npm run dev`. `backend/Dockerfile` still builds the API-only image.

The image build generates Prisma Client and compiles TypeScript without `DATABASE_URL`. The app container starts as the non-root `node` user. To stop the local services and keep the named volumes, run `docker compose --env-file .env --profile app --profile test stop`.

## Railway backend deployment

Use the [Railway runbook](backend/RAILWAY.md) for the service settings, one-time demo seed, and live acceptance checks.
