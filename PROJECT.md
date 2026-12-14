# StoryKeeper — prototype scope

**Baseline:** 7 December 2026 · **Demo/submission:** 16 December 2026.
This is the updated implementation plan based on the team's latest decisions discussed with the backend owner. It supersedes conflicting older exercise drafts for implementation purposes; update the course documents separately if required.

## Purpose and actors
StoryKeeper enables people living with dementia to explore familiar photos, family members, music and slideshows through a simplified interface. Relatives/caregivers administer private content. A family is a single private workspace for one care recipient; an admin belongs to exactly one family. A family can have multiple manually provisioned admins and paired devices; demo one of each. No public registration, account-management UI or multi-family switching.

## Required prototype features
- Admin: login/logout, view own identity, generate single-use tablet code, list/revoke paired devices; provision initial accounts via a seed script (no public creation endpoint).
- Tablet: one-time pairing; persistent, revocable read-only access. No recurring password prompt for the care recipient. Admin preview uses the same GET endpoints.
- Photos: create, list, filter by category, view, edit metadata, delete; multi-select upload with individual success/failure; optional date/description/category; one category per photo. Categories: create, rename, delete; deleting a category preserves photos.
- Family members: create/list/view/edit/delete name, relationship, optional description, required portrait; replace portrait. Names need not be unique.
- Music: upload/list/view/edit/delete MP3; title, optional artist/cover; protected playback. Optional cover replacement/removal.
- Slideshow: chronological photos; persist duration, autoplay and optional background song. Timer, navigation, play/pause and audio playback are frontend concerns.
- Memory training: frontend selects one portrait and four distinct names from My Family, checks answer locally. If fewer than four distinct names are available, show an understandable empty state; no extra backend endpoint or score storage. Use four fictional family members in demo seed.
- All media private, all reads and writes family-scoped. No offline mode.

## Priority / non-goals
P0: all features above, basic API/security tests, persistent deployment, real frontend integration and demo rehearsal. Thumbnails included in image processing. P1 only after P0: minimal usage events (requires team agreement on purpose and data minimization), HEIC/HEIF or BMP, object-storage adapter if needed for deployment. Load tests are another team member's responsibility; do not make them a blocker for backend delivery. No video, video calls, notifications, password-reset emails, invitations, analytics dashboard, complex gamification, offline cache or service worker for private media.

## Decisions and assumptions
- Approved stack: Node.js 26 LTS (Node 24 LTS fallback only if compatibility checks fail), TypeScript, Express, PostgreSQL, Prisma, Zod, Multer, Sharp, Argon2id, Helmet, opaque server-side sessions in HttpOnly cookies, Vitest/Supertest, Docker Compose, OpenAPI; UUIDs.
- Supported images: JPEG, PNG, WebP, GIF (first frame), TIFF (first page), AVIF; convert to WebP and discard original. MP3 only for audio.
- Local private media directory with persistent volume; object storage is not needed unless chosen host cannot supply persistent disk.
- Proposed implementation defaults: same-origin deployment; one active role per browser cookie; 5 s slide duration, 1–60 s allowed; 8-digit pairing code valid 10 minutes; 8-hour admin session and 180-day device session; multi-upload via independent per-file API calls. Confirm these UX/contract details with frontend before coding. See ARCHITECTURE.md.
- Photos chronological by memoryDate ascending (unknown dates last), then createdAt ascending and UUID tie-breaker. Missing title derives from filename; metadata can be edited. Slideshow uses the same order. No user-configurable sorting in prototype.
- Railway is the selected primary host (EU region if available); one application service, private PostgreSQL service, and persistent media volume. Start with the backend alone; integrate the Next.js static frontend build when available. Local Docker Compose remains the demo fallback. Check actual trial limits and costs before deploying. Real private photos or care-related data are not required for demo; use fictional or appropriately authorized data. No claim of production readiness or regulatory compliance.

## Source of truth
PROJECT.md: scope; ARCHITECTURE.md: implementation/security; backend/prisma/schema.prisma: persisted fields; openapi.yaml: public HTTP contract; AGENTS.md: agent rules; TASKS.md: incremental acceptance gates. Where these disagree, stop and resolve explicitly; do not invent a new API. All names in API use English camelCase, database columns use snake_case, user-facing language is frontend-owned.
