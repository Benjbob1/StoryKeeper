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
- [ ] Validate OpenAPI, add integration tests for all critical auth/tenant/media paths, fix contract mismatches with frontend agreement. Extend early Railway deployment to serve built React frontend from the same origin (root Docker build context); preserve database/media volumes and domain, apply migrations, seed only authorized demo data. Confirm backup and restore plan.
- Acceptance: real browser admin login, upload, edit/delete, tablet code, photos/family/music/slideshow/training; admin preview; device revocation; no cross-tenant access, no exposed static media; restart persists; `npm ci`, build, typecheck, tests pass; documented setup; no secrets tracked. Actual host/limits confirmed. If deployment unavailable, prepare explicitly labelled local Docker demo fallback.

## 13–15 December — T07 Demo stabilization (P0)
- [ ] Freeze scope, integrate both UIs, fix blockers, rehearse full demo on actual devices, confirm network/pairing, sample media and 4 distinct family names. Keep 15 December for buffer. Verify first image/music playback and clean install by teammate.
- Acceptance: uninterrupted demo using one family/admin/tablet and correct privacy boundaries. Team aware of limitations. Record tested revision and setup instructions. No optional features while P0 failing.

## Optional after P0 — T08
- [ ] Usage events only if team agrees on minimal fields and evaluation purpose; no personal free-text or dashboard. Specify endpoint and schema before coding.
- [ ] HEIC/BMP or object storage only if needed; validate codec availability and storage behavior. Load testing belongs to other team member; supply working endpoints and demo fixture if requested.
