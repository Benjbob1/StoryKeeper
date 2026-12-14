# StoryKeeper frontend handover

## 1. Project and stack

StoryKeeper helps people living with dementia revisit familiar photos, people and music. The **tablet** is a simplified, read-only experience for browsing photos, My Family, music, slideshows and memory training. A relative or caregiver uses the **admin** interface to manage private content, configure slideshows, and pair or revoke tablets. Admin preview uses the same content reads as the tablet. Each session belongs to one family workspace. Demo with one fictional family, one admin and one tablet.

- The frontend in `frontend/` uses **Next.js (App Router) with strict TypeScript**, built as a static export (`output: "export"`). Every page is a client-rendered screen that loads data in the browser through relative `/api` URLs. There are no Next.js route handlers, server actions, middleware or server-side data fetching, because production has no Next.js server. Express serves the exported files on the same origin. During development the Next.js dev server rewrites `/api` to the backend. Frontend tasks F01–F05 are in [TASKS.md](TASKS.md).
- `backend/src/modules/` contains Express routes and services. `backend/src/storage/` handles private media. `backend/prisma/` contains the PostgreSQL schema, migrations and demo seed. `backend/tests/` contains Vitest/Supertest tests. The backend uses Node.js 26 LTS, strict TypeScript, Express 5, PostgreSQL, Prisma 7, Zod, Multer, Sharp, Argon2id and Helmet. Local PostgreSQL runs under [Docker Compose](compose.yaml).
- Read [PROJECT.md](PROJECT.md) for scope, [ARCHITECTURE.md](ARCHITECTURE.md) for behavior, [AGENTS.md](AGENTS.md) for repository rules and [TASKS.md](TASKS.md) for acceptance gates. [openapi.yaml](openapi.yaml) is the authoritative HTTP contract. Use [backend.http](backend/backend.http) for IntelliJ request examples.

## 2. Local development

Start Docker Desktop and use Node 26.14.0 or a newer 26.x patch. On Windows, use PowerShell and Docker Desktop’s WSL 2 engine. On macOS, use Terminal and install native Node and Docker Desktop for Apple Silicon (`arm64`) or Intel (`x64`). On Intel, install Python 3 and Xcode Command Line Tools for the pinned Argon2 source build. [Prerequisites and dependency notes](README.md#start-the-backend-on-windows-or-macos)

From the repository root, run `cd backend` and `node scripts/setup-local.mjs`. The script creates a private `backend/.env` with local PostgreSQL, pairing and fictional admin credentials. It preserves any existing file. Set `APP_ORIGIN=http://localhost:5173` in that file for the proxy below. Then run the same commands in either shell:

```text
docker compose --env-file .env up -d --wait db
npm ci --include=optional
npm run db:validate
npm run db:generate
npm run db:migrate:deploy
npm run db:seed -- -- --family-portraits
npm run dev
```

The seed creates a fictional family, admin, two categories, default slideshow settings and, with the flag above, four fictional members with generated portraits. `npm run db:seed` runs the base seed alone. Reseeding with the same admin email preserves the password and existing settings. New demo passwords require at least 15 characters. Add fictional photos and an audible MP3 through the API or UI. The README includes generated media fixtures. Database data persists in the local Compose volume and host-run media in `backend/media-data/`.

The `.ps1` smoke scripts are optional PowerShell tools. Frontend developers on either OS can use the IntelliJ HTTP examples or the browser checklist below. The local setup was verified on Windows x64, with macOS dependency support reviewed from package metadata and upstream documentation.

Check `http://localhost:3000/api/health` for `200` with `{"data":{"status":"ok"}}`. Then start the frontend from the repository root with `cd frontend`, `npm ci` and `npm run dev`. The Next.js dev server listens on **http://localhost:5173** and rewrites `/api/*` to the backend (`BACKEND_URL`, default `http://localhost:3000`). Check `/api/health` through it. The rewrite exists only in `next dev` because `frontend/next.config.ts` builds a static export for production, and static exports do not support rewrites. [Next.js rewrites](https://nextjs.org/docs/app/api-reference/config/next-config-js/rewrites)

The browser sends relative `/api` requests to the Next.js dev server. The rewrite forwards the path and the browser’s `Origin` header unchanged. For writes, Express compares that header to `APP_ORIGIN=http://localhost:5173` even though Next.js connects upstream on port 3000. The backend’s `Set-Cookie` passes through the rewrite, and the browser sends the host-only cookie on subsequent same-origin `/api` requests. Keep the browser hostname consistent. Switching from `localhost` to `127.0.0.1` changes the Origin and cookie host. If you change the browser scheme, hostname or port, update `APP_ORIGIN` to match exactly and restart the backend.

For a browser check, use a fictional local account. Through the Next.js dev server, sign in, check `GET /api/auth/me` returns `200`, send a bodyless logout and expect `204`, then confirm `/api/auth/me` returns `401`. Check the status codes and cookie attributes without copying its value. Health alone checks routing and database readiness. The IntelliJ examples default to `http://localhost:3000`. Set their `@origin` to `http://localhost:5173` when testing through the proxy, or configure the backend’s `APP_ORIGIN` to match the direct URL for standalone write checks.

Local development uses your own database, media and demo account. Railway is a shared HTTPS deployment with separate persistent data and configuration. Use local data for routine development, and coordinate before running any write checks on Railway.

### Frontend layout

- `app/page.tsx`: start page with admin sign-in and "Set up this tablet" pairing. Signed-in visitors are sent to `/admin` or `/tablet` by role.
- `app/tablet/`: the viewer screens (home, photos, family, music, slideshow, memory training). Admins can open them as a preview.
- `app/admin/`: dashboard, photos (multi-upload, edit, categories), family, music, slideshow settings and tablets (pairing codes, disconnect).
- `lib/api.ts`: typed client for `{ data }`/`{ error }` responses, the coalesced logout on a protected `401` and plain-language error messages. `lib/session.tsx`: session state and role guards. `lib/useApi.ts`: data loading with reload, and the admin action helper. `lib/queue.ts`: upload queue with at most two uploads in flight. Unit tests sit next to the code (`*.test.ts`) and run with `npm test`.
- Replaced portraits and covers keep the same media URL, so pages add the record's `updatedAt` as a query string to refresh the browser's image cache.

A browser profile holds one session cookie, so it is either the admin or a tablet. Use a private window or a second browser for the tablet when testing both on one computer. Pairing codes are single-use.

## 3. API integration

Use origin-relative URLs such as `/api/photos`. The paths in OpenAPI are relative to its `/api` server prefix. Use contract types for request fields and response data. The server derives family scope from the cookie. Use returned UUIDs for resources, send calendar dates as `YYYY-MM-DD` and preserve date-only values when displaying them to avoid time-zone shifts. JSON PATCH sends only changed fields. Use `null` to clear nullable fields where documented, and omit unset optional multipart fields.

| Response | Client behavior |
| --- | --- |
| `200`, `201` JSON | Read `{ data: ... }`. |
| `204`, `304`, HEAD | No body. If explicitly using conditional JSON GETs, reuse the corresponding representation on `304`. |
| Media `200` or audio `206` | Binary response. Use the returned URL directly in an image or audio element. |
| `400`, `409` | Invalid request or conflict. Show actionable feedback such as correcting a field, choosing another category name or refreshing after a concurrent replacement. |
| `401`, `403`, `404` | Recover a missing or invalid session on protected `401`. Handle forbidden role or Origin on `403`. Treat `404` as unavailable, including for resources outside the session’s family. |
| `413`, `415`, `422` | Explain size, unsupported format, or media that cannot be processed. |
| Audio `416` | Empty body with `Content-Range: bytes */size`. |
| `429`, `500`, `503` | Rate limit, server error or temporary unavailability. Handle `UPLOAD_BUSY` separately. |

JSON errors have shape `{ error: { code, message, details? } }`. Branch on status and code. Also handle network failures and responses from the hosting layer that may have no JSON. For multipart requests, use the exact field names and let the browser supply `Content-Type` with its boundary.

### Browser TypeScript examples

Each snippet assumes the browser is on the application origin. The variables come from form input or the API. Check the status before reading success data.

```ts
async function login(email: string, password: string) {
  const response = await fetch("/api/auth/login", {
    method: "POST",
    credentials: "same-origin",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email, password }),
  });
  if (response.status !== 200) return { ok: false as const, response };
  const body: { data: { role: "ADMIN"; displayName: string } } = await response.json();
  return { ok: true as const, identity: body.data };
}

function pairTablet(code: string, name?: string): Promise<Response> {
  return fetch("/api/auth/pair", {
    method: "POST",
    credentials: "same-origin",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ code, name }),
  }); // 201 wraps the DEVICE identity in { data }.
}

function uploadPhoto(image: File, categoryId?: string): Promise<Response> {
  const fields = new FormData();
  fields.set("image", image);
  if (categoryId) fields.set("categoryId", categoryId);
  return fetch("/api/photos", {
    method: "POST",
    credentials: "same-origin",
    body: fields,
  }); // 201 wraps the created Photo in { data }.
}

function saveSlideshowTiming(displayDuration: number, autoplay: boolean): Promise<Response> {
  return fetch("/api/slideshow/settings", {
    method: "PATCH",
    credentials: "same-origin",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ displayDuration, autoplay }),
  }); // 200 wraps the updated settings in { data }.
}

async function logout(): Promise<void> {
  const response = await fetch("/api/auth/logout", {
    method: "POST",
    credentials: "same-origin",
  });
  if (response.status !== 204 && response.status !== 401) {
    throw new Error(`Logout failed (HTTP ${response.status})`);
  }
}
```

## 4. Sessions and roles

1. **Start or reload.** Call `GET /api/auth/me` and use the returned `role` (`ADMIN` or `DEVICE`), `id`, `familyId`, `familyName` and `displayName` to select the view. Keep private screens hidden until the session check succeeds.
2. **Admin sign-in.** `POST /api/auth/login` accepts JSON `{ email, password }` and returns the admin identity. Accounts are provisioned by seed.
3. **Tablet setup.** The admin sends a bodyless `POST /api/auth/link-codes` and displays `data.code` and its expiry. The eight-digit code is a string (keep leading zeroes), valid for ten minutes and single-use. The tablet sends JSON `{ code, name? }` to `POST /api/auth/pair`. Omit `name` to use “Tablet”. The `201` response contains the device identity. A paired tablet reuses its session across visits.
4. **Device management.** Admins use `GET /api/devices` and bodyless `DELETE /api/devices/{id}` (`204`). Revoked devices remain in the list with `revokedAt` set. New requests from that device fail authorization. An already authorized stream may finish.
5. **Sign-out or recovery.** On a protected `401`, clear private UI state, stop playback, and send **one** bodyless same-origin `POST /api/auth/logout`. Coalesce concurrent failures and exclude logout itself from this handler. A live logout returns `204`. A stale well-formed cookie returns `401` and is cleared by that response. After either status, show sign-in or pairing again. If recovery fails due to a network or server error, keep private content hidden and allow retry. A stale cookie left in place can also cause login’s `401 INVALID_CREDENTIALS` or pairing’s `400 INVALID_LINK_CODE` even with valid inputs. Clear it through logout before retrying. In that case the valid unused code remains redeemable until expiry. An ordinary login or pairing rejection can also mean the input is invalid, so keep its normal error handling.

The browser manages the host-only `sk_session` cookie (`HttpOnly`, `SameSite=Lax`, `Path=/api`, `Secure` on HTTPS). Admin sessions last eight hours and tablet sessions 180 days. Do not copy tokens into JavaScript state or `localStorage`. A successful login or pairing replaces the active browser session. Use separate browser profiles or devices for admin and tablet, since tabs share cookies. The browser sends the Origin on unsafe requests, including login, pairing and logout. It must exactly match `APP_ORIGIN`. The server enforces role and family scope for all private content and media.

On `429 RATE_LIMITED`, explain that attempts are temporarily limited, use `Retry-After` when supplied, and suppress automatic retries. Login and pairing each allow 10 requests per socket-peer IP per 15 minutes. Pairing also has a 100-request instance-wide limit, and code creation allows 10 per admin per 15 minutes. Railway clients can share an ingress peer and therefore a quota. Keep passwords, pairing codes and session information out of logs.

## 5. Feature integration

| Feature | Frontend behavior |
| --- | --- |
| Photos and categories | Use `/api/photos` and `/api/categories` for lists, detail and admin management. Filter with `GET /api/photos?categoryId=<uuid>`. Each photo can have one category. Upload one `image` with optional title, description, date (`memoryDate`) and category ID. The backend supplies a filename-based fallback title. Edit metadata with JSON PATCH. Category deletion clears the association and preserves the photos. |
| Multiple-photo upload | Accept up to 20 selected files. Queue independent `POST /api/photos` requests with **at most two in flight**. Show each file’s outcome and keep successes when another file fails. Retry only failed items. If the connection drops before a result arrives, refresh/check the photo list before resending, since the first write may have succeeded. |
| My Family | Use `/api/family`. Creation takes multipart `image`, `name`, `relationship` and optional `description`. Edit metadata with JSON PATCH and replace a portrait with multipart `PUT /api/family/{id}/image` using `image`. |
| Memory training | Use the My Family list. Choose a member portrait and present its name with three different names drawn from other members. Deduplicate displayed names before choosing, shuffle the choices and check the answer locally. With fewer than four distinct names, explain that more family members with different names are needed. There is no training API or score storage. |
| Music | Use `/api/music`. Upload multipart `audio`, `title`, optional `artist` and optional `cover`. Edit title or artist with JSON PATCH. Set or replace a cover with multipart `PUT /api/music/{id}/cover` using `cover`, or remove it with bodyless DELETE on that path. Use `<audio controls>` with `audioUrl` for native playback and seeking. Changing audio requires deleting and uploading a song. |
| Slideshow | `GET /api/slideshow` returns `{ settings, photos }` inside `data`. Render the server order: oldest `memoryDate` first, undated last, then `createdAt` and ID as tie-breakers. The frontend owns previous/next, play/pause and timers. Stop timers and audio when leaving playback or losing the session. Show an empty state for `photos: []`. |

Read and persist slideshow settings with `GET /api/slideshow/settings` and admin `PATCH /api/slideshow/settings`. The duration is an integer from 1 to 60 seconds. Defaults are 5 seconds, `autoplay: true`, and `backgroundSongId: null`. Use the saved autoplay value for automatic slide advancement. Resolve a selected song ID through the music API and play its returned `audioUrl`. A null or unavailable song leaves the slideshow playable without music. Set `backgroundSongId: null` to clear it. Deleting the selected song also clears it on the server. If the browser blocks audio playback, offer a clear play control and handle the rejected `play()` promise. [MDN audio autoplay behavior](https://developer.mozilla.org/en-US/docs/Web/API/HTMLMediaElement/play)

## 6. Media and uploads

| Input | Actual limits and output |
| --- | --- |
| Photo, portrait or cover | JPEG, PNG, WebP, GIF, TIFF or AVIF. Up to **25 MiB** and **50,000,000 input pixels** per image. The backend uses the first frame or page, auto-orients and strips metadata. It returns WebP up to 2048 × 2048 and thumbnails up to 400 × 400 without upscaling. The original image is discarded. |
| Song | MPEG Layer III (**MP3**) up to **50 MiB** and an optional cover up to **25 MiB**. MP3 bytes are stored unchanged after validation. |
| Multipart body | **25 MiB + 128 KiB** for a single image or **75 MiB + 128 KiB** for a music upload, including overhead. |

Use `thumbnailUrl` in lists and `imageUrl` for full photo and portrait views. Songs supply `audioUrl` and nullable `coverUrl` and `thumbnailUrl`. Use these relative URLs directly, including after a portrait or cover replacement. They stay stable, so refresh the displayed media after replacement. Private media uses `Cache-Control: private, no-store`. Keep it out of offline caches and service workers.

Authorized media HEAD requests return full-file headers. Audio GET supports one byte range with `206` and `Content-Range`, so the browser can seek without fetching the entire file into JavaScript. Invalid or unsatisfiable ranges return `416`. Native media elements expose load errors without the HTTP status. Show a media error and use `/api/auth/me` to distinguish a lost session when needed.

The server shares two active upload slots across media types and can queue four requests for up to 15 seconds. On `503 UPLOAD_BUSY`, keep the failed file in the queue UI and offer retry after current uploads finish. Show loading, per-file success and actionable failure states. A file-picker filter or size check can give early feedback. Treat server validation as final.

## 7. Accessibility and usability

Use large touch buttons with understandable labels, predictable navigation, and a simple tablet view focused on familiar content. Keep caregiver management in the admin interface. The paired tablet should open its content without repeated password prompts. Provide readable empty states for missing photos, music or slideshow content, and explain when there are too few distinct names for training. Give a clear way to return to the tablet home screen and keep playback controls easy to find.

The frontend team must also review the original stakeholder interview findings and exercise documents when planning accessibility, usability and workflows. Obtain those materials from the team if they are unavailable in the checkout. Flag conflicts for resolution and use the current implementation baseline for conflicting older drafts. [Project scope and precedence](PROJECT.md)

## 8. Deployment

The documented Railway backend URL is **https://storykeeper-production-0ed02e73.up.railway.app**. Refer to the [Railway runbook](backend/RAILWAY.md) for the existing backend service, private PostgreSQL and persistent media volume. Use a same-origin frontend for shared browser integration.

The root `Dockerfile` is a multi-stage build that bundles the Next.js static export (`frontend/out/`, copied to `/app/public`) with Express. Express serves the exported files after the API routes. Each route is a `<route>/index.html` file because the export uses `trailingSlash: true`, so `/admin` redirects to `/admin/`. Unknown pages get the export's `404.html`, and `/api` paths keep their JSON errors. The Content Security Policy allows inline scripts because the static export bootstraps with them. The frontend continues to use relative `/api` URLs. Deploying the combined image to Railway (switching the source root to the repository root) is part of T06 and is described in [backend/RAILWAY.md](backend/RAILWAY.md#combined-frontend-and-backend-build).

A frontend on an unrelated origin cannot use the existing authentication API directly. Its Origin fails the backend’s exact match for unsafe requests, the backend supplies no cross-origin credentialed CORS configuration, and the host-only `SameSite=Lax` session cookie is restricted in cross-site requests. Adding `credentials: "include"` alone cannot solve those constraints. Keep Origin validation and cookie security in place.

## 9. Frontend acceptance checklist

Use fictional fixtures and real browsers. Start locally with the Next.js dev server, then repeat against the same-origin HTTPS build when it is available.

- [ ] In separate profiles, sign in as admin and pair the tablet. Verify `GET /api/auth/me` and reload both views. Confirm code reuse fails. Check admin preview and tablet read-only access.
- [ ] Revoke the tablet from admin. Verify that a new protected tablet request returns `401`, private content and playback clear, and one bodyless logout returns `401` while clearing the cookie. Pair again with a current code. Verify admin logout returns `204`.
- [ ] Create and rename a category. Upload multiple images with a bad file in the selection and at most two uploads in flight. Check individual results, retry only the failed file, filter photos, edit and clear photo metadata, delete a category while preserving its photos, and delete a photo.
- [ ] Create, edit and delete fictional family members, replace a portrait, and verify training has one correct answer among four distinct names. Verify the empty state with fewer than four distinct names.
- [ ] Upload and play an audible MP3, seek in the native player, edit metadata, and replace and remove its cover. In browser network tools check audio range playback and protected image/thumbnail URLs. Verify a signed-out profile cannot load the same media.
- [ ] Verify slideshow order with dated and undated photos, timing, manual navigation, play/pause, empty state and optional music. Save settings, reload, and confirm the tablet sees them. Delete the selected song and confirm the music assignment clears.
- [ ] Exercise recoverable failures (`429`, `503 UPLOAD_BUSY`, network or media errors) with isolated fixtures or controlled responses. Check touch navigation and empty states on the intended tablet. Run applicable build, typecheck and integration checks and record browser, origin and revision.
- [ ] With two fictional test families, verify that each session can reach only its own records and media. On the combined build, repeat the browser checks over HTTPS and confirm that records and media survive an authorized restart.

## 10. Initial prompt for frontend coding agents

> Read AGENTS.md, FRONTEND_GUIDE.md, PROJECT.md, ARCHITECTURE.md, TASKS.md, README.md, openapi.yaml, backend/prisma/schema.prisma, backend/RAILWAY.md and backend/backend.http. Review the original stakeholder interview findings and exercise documents with the team. Inspect the existing frontend layout and verify relevant behavior in backend/src. Implement only the assigned frontend task using Next.js and TypeScript in `frontend/` as a static export with the documented dev rewrite. Use openapi.yaml as the HTTP contract. Use relative /api URLs and browser-managed HttpOnly cookies. Preserve Origin and authorization controls, the simplified accessible tablet view, and clear empty and error states. Reuse server behavior for family scoping, ordering, settings and media validation. Implement memory training and slideshow playback in the frontend. Do not invent endpoints or fields, change backend application code, or add duplicate server functionality. Flag any contract conflict before changing implementation. Use fictional data and separate browser profiles. Run applicable checks, report what was verified in a real browser, and leave T06 open until all its acceptance criteria pass. Deploy only with explicit authorization.
