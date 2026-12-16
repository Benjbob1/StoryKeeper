# Implementation tasks — 16 December deadline
Dates are planning targets, not estimates or guarantees. Complete acceptance criteria before marking done. Work in order; share openapi.yaml immediately with frontend and agree on its route/field names, pairing UI and multipart strategy. Run tests after every task.

## 7 December — T01 Foundation (P0)
- [x] Inspect existing repo; scaffold only backend. Node 26 LTS (test compatibility; approved Node 24 fallback only), Express/TS, Prisma 7 adapter, config, Docker Compose DB + persistent media volume, scripts dev/build/start/typecheck/test/db:seed/db:migrate:deploy, `.env.example`, gitignore, health route, central JSON errors. Initial migration + SQL checks in ARCHITECTURE. Seed demo account from env, settings and second test family via fixtures. No destructive changes to existing frontend.
- Acceptance: clean install, DB starts, Prisma validate/generate/migrate succeeds, seed repeatable, health responds 200/503, typecheck/build passes. README startup commands actually tested. Smoke-test native dependencies on chosen Node major. Confirm Docker image builds and starts without frontend, no production DB access at build time. No deployment until user authorizes it.

## 7 December — T01D Early Railway deployment (P0)
- [x] After T01 passes, merge reviewed changes to main with user approval, configure Railway backend-only source, private PostgreSQL, persistent media volume, environment variables, pre-deploy migrations and HTTPS healthcheck as specified in ARCHITECTURE. Keep demo seeding explicit; no real data. Actual trial limits and budget confirmed by project owner.
- Acceptance: public HTTPS `/api/health` returns 200, migrations applied, one app instance, DB not publicly exposed, volume mounted and writable with data surviving redeploy, logs safe, documented URL and setup. If hosting access or trial is blocked, report and continue local implementation; no need to delay T02.

## 8 December — T02 Auth and devices (P0)
- [x] Admin login/logout/me, session middleware, origin guard, role checks, rate limits, pairing code and atomic pairing, device list/revoke. Secure cookie configuration and no secret logs.
- Acceptance: valid login, invalid password generic 401, missing/expired session 401, foreign Origin 403, device write 403, two paired devices independently usable, revoked device 401 on its next authorization check after revocation commits, code expires and concurrent double redemption succeeds exactly once, logout clears current session, family B device invisible to family A. Test with real DB and Supertest agents and verify cookies in a browser via the dev proxy.

## 9 December — T03 Storage + photos/categories (P0)
- [x] Local storage, bounded temp uploads, Sharp transform, protected media, category CRUD, photo CRUD/filtering, single-file POST supports client multi-upload. Consistent date and sort semantics; cleanup on failures.
- Authenticate every private content and media endpoint. Require `ADMIN` before upload parsing or processing. Scope every database query involving family-owned resources to the authenticated `familyId`.
- Acceptance: all six accepted image formats fixtures, static first frame/page, correct orientation, stripped metadata, no upscaling, thumbnail/main WebP; reject SVG, fake file, huge file/pixels; failed DB write cleans new files; foreign family IDs 404 on content/media/category association; category delete preserves photos; batch of separate valid/invalid uploads preserves successful ones; device reads only. Restart container preserves media and rows.

## 10 December — T04 Family + music (P0)
- [x] Family member CRUD, portrait replace; MP3 upload, metadata patch, optional cover set/remove, audio ranges, delete. Reuse shared storage/image service.
- Acceptance: CRUD and media routes match contract; reject corrupt audio and invalid cover; replace/delete cleans old files; HTTP Range 206/416; unauthenticated and cross-family access denied; four fictional members for training; thumbnail URLs display in real browser.

## 11 December — T05 Slideshow (P0)
- [x] GET slideshow and settings, PATCH settings, optional background song. Implemented the existing OpenAPI contract for frontend integration.
- Acceptance: defaults, duration 1..60, stable ordering/empty list, settings persist across reload, null background clears, other-family song rejected, deleting assigned song clears setting; device GET allowed/PATCH forbidden. Frontend handles playback/empty state.

## 11–12 December — T06 Integration and deploy (P0)
- [ ] Validate OpenAPI, add integration tests for all critical auth/tenant/media paths, fix contract mismatches with frontend agreement. Extend early Railway deployment to serve the built Next.js static frontend from the same origin (root Docker build context); preserve database/media volumes and domain, apply migrations, seed only authorized demo data. Confirm backup and restore plan.
- Acceptance: real browser admin login, upload, edit/delete, tablet code, photos/family/music/slideshow/training; admin preview; device revocation; no cross-tenant access, no exposed static media; restart persists; `npm ci`, build, typecheck, tests pass; documented setup; no secrets tracked. Actual host/limits confirmed. If deployment unavailable, prepare explicitly labelled local Docker demo fallback.

## 13–15 December — T07 Demo stabilization (P0)
- [ ] Freeze scope, integrate both UIs, fix blockers, rehearse full demo on actual devices, confirm network/pairing, sample media and 4 distinct family names. Keep 15 December for buffer. Verify first image/music playback and clean install by teammate.
- Acceptance: uninterrupted demo using one family/admin/tablet and correct privacy boundaries. Team aware of limitations. Record tested revision and setup instructions. No optional features while P0 failing.

## Optional after P0 — T08
- [ ] Usage events only if team agrees on minimal fields and evaluation purpose; no personal free-text or dashboard. Specify endpoint and schema before coding.
- [ ] HEIC/BMP or object storage only if needed; validate codec availability and storage behavior. Load testing belongs to other team member; supply working endpoints and demo fixture if requested.

# Frontend tasks (Next.js)
The frontend lives in `frontend/`: Next.js (App Router) with strict TypeScript, built as a **static export** (`output: "export"`) so T06 can still serve it from Express on the same origin. The dev server runs on `http://localhost:5173` and rewrites `/api/*` to the backend on port 3000, so `APP_ORIGIN=http://localhost:5173` from FRONTEND_GUIDE.md stays valid. All data loads in the browser through relative `/api` URLs and the HttpOnly cookie. No Next server features (route handlers, server actions, middleware, SSR data) because the export has no Node server. The [Figma Make prototype](https://www.figma.com/design/xwXpV2ulSQWSmP3yhQWjv8/Story--Keeper?node-id=4-3) is the visual reference. Where it shows features outside PROJECT.md or openapi.yaml, PROJECT.md wins (see "Design vs. contract" below).

## F01 Scaffold and design system (P0)
- [x] `frontend/` Next.js app on Node 26: scripts dev/build/typecheck/lint/test, tracked lockfile, gitignore, dev `/api` rewrite, static export build. Design tokens from the prototype (teal primary, navy headings, light background, large rounded cards), StoryKeeper header and logo, shared button, card, field and dialog styles. Typed API client for `{ data }` and `{ error }` responses, with types from openapi.yaml.
- Acceptance: `npm ci`, `npm run typecheck`, `npm run lint`, `npm test` and `npm run build` pass. Dev server proxies `/api/health` to the backend.

## F02 Session, sign-in and tablet pairing (P0)
- [x] Start page checks `GET /api/auth/me` and routes ADMIN to `/admin`, DEVICE to `/tablet`, and signed-out visitors to the start page. Admin email/password sign-in (prototype layout). "Set up this tablet" form with the 8-digit code and an optional device name. On a protected 401: clear private state, stop playback, send one coalesced logout, then show the start page. Handle 429 with Retry-After and stale-cookie retry. On the tablet, sign-out asks for confirmation (prototype dialog) and warns that a new pairing code will be needed.
- Acceptance: admin login/logout and tablet pairing work in a real browser through the dev proxy. Reload keeps the session. A revoked device lands on pairing again. Tests for the API client and 401 coalescing.

## F03 Tablet experience (P0)
- [x] Home: full-width Slideshow banner and four large tiles (My Photos, My Family, My Music, Memory Training), Home button on every page, Sign out at the bottom. My Photos: category chips, a large paged grid, a detail page with title, date, description and previous/next. My Family: paged portrait cards and a detail page. My Music: list with cover thumbnail and one Play/Pause per song (single shared `<audio>`). Slideshow: server order, Previous / Play-Pause / Next, saved duration and autoplay, optional background song, an explicit play control when autoplay is blocked, empty state. Memory Training: portrait, four distinct shuffled names plus "Show me", gentle feedback, Next photo, and an empty state with fewer than four distinct names. Admins can open the same pages as a preview.
- Acceptance: every screen loads real API data, readable empty and error states, timers and audio stop on leave or 401, touch targets at least 48 px. Unit test for training choice selection.

## F04 Admin workspace (P0)
- [x] Sidebar layout (prototype) with Dashboard, Photos, Family, Music, Slideshow, Tablets and Preview as viewer. Dashboard: counts and quick actions. Photos: grid with category filter, multi-select upload (max 20, at most 2 in flight, per-file status, retry only failed, UPLOAD_BUSY handling), edit title/description/date/category with null to clear, delete with confirmation, category create/rename/delete. Family: list, add with portrait, edit, replace portrait, delete. Music: list with native player, upload MP3 with optional cover, edit title/artist, set/replace/remove cover, delete. Slideshow: duration 1–60, autoplay, background song, preview. Tablets: generate a pairing code (show code and expiry), list devices, revoke.
- Acceptance: the FRONTEND_GUIDE.md §9 checklist items for these features pass in a real browser. Unit test for the upload queue.
- Verified locally in Chrome through the dev server with fictional fixtures: multi-upload with a bad file and retry of only the failed file, photo edit and clearing, category create/rename/delete, family add/edit/replace portrait/delete, MP3 upload and playback, cover replace/remove, slideshow settings persisting across reload, and song deletion clearing the background music. Still to repeat with T06/T07: `429` and `503 UPLOAD_BUSY` handling, the two-family check and touch use on the demo tablet.

## F05 Same-origin build (P0, part of T06)
- [x] Serve the static export from Express after API routes (backend change, so it needs approval within T06). Covered by T06 acceptance.
- Done: `createApp` serves the export from `backend/public` when it exists (API routes first, JSON 404s kept for `/api`, the export's `404.html` for unknown pages, CSP allows the export's inline scripts). The root `Dockerfile` builds frontend and backend into one image and `compose.yaml` uses it for the local Docker demo. Verified with backend tests and the combined container in Chrome. Switching Railway to the root build is part of the separate GitHub deployment (see backend/RAILWAY.md).

## F06 English and German localization

- [x] Localize sign-in, pairing, admin and tablet screens, with English as the default. Keep the language preference in browser storage and apply it immediately across the UI.
- Verified with the frontend test suite and the production static export in Edge using fictional API responses. Checked independent profiles, refresh persistence, validation and error messages, and layouts at 320 px and 768 px. The physical tablet and deployed environment checks remain part of T06 and T07.

## Design vs. contract (decided by PROJECT.md precedence)
These prototype features are **not built** because the API and PROJECT.md do not include them: videos, voice recordings, stories, a family member's "Play greeting", a photo's "Listen to story", person tags, a song attached to a photo, per-memory visibility/sharing, family permissions and ordering, Customize User Dashboard, Accessibility Settings, User Profile, Research & Reflection, forgot password, slideshow captions/locations/transitions/loop/per-photo selection or ordering, and free-text dates such as "Summer 2019" (the API takes a calendar date, so the tablet shows it as month and year). The prototype logs the viewer in with email and password. StoryKeeper pairs the tablet with an admin code instead. Tablet pairing and device management are required but missing from the prototype, so they follow the same visual style. Memory Training uses four names as PROJECT.md requires, not the prototype's two.
