---
kind: phase
name: phase-03-videos
test_specs_aware: true
sources_mtime:
  docs/phases/phase-03-videos/context.md: "2026-12-22T21:25:01-04:00"
  docs/phases/phase-03-videos/library-refs.md: "2026-12-22T21:30:00-04:00"
  docs/decisions/technical-decisions-phase-03-videos.md: "2026-12-22T21:25:01-04:00"
---

# Phase 03 — Upload e Processamento de Vídeos

## Objective

Entregar upload de vídeos de até 10GB sem passar pela API, com pré-cadastro como rascunho, processamento em segundo plano (duração, metadados e thumbnail), URL única por vídeo, streaming e download.

---

## Step Implementations

### SI-03.1 — Dependencies, Configuration and Infrastructure Services

**Description:** Install the queue and storage libraries, add the configuration namespaces and bring up Redis, MinIO and FFmpeg in Docker (per `phase-03-videos/TD-01`, `TD-02`).

**Technical actions:**

- Install `bullmq@^6`, `@nestjs/bullmq@^11`, `ioredis@^5`, `@aws-sdk/client-s3`, `@aws-sdk/s3-request-presigner`
- Create `src/config/storage.config.ts`, `queue.config.ts` and `video.config.ts` (`registerAs`) and extend `env.validation.ts` and `.env.example` (`S3_*`, `REDIS_*`, `QUEUE_PREFIX`, `UPLOAD_*`, `MEDIA_URL_EXPIRATION_SECONDS`, `WORKER_CONCURRENCY`); quote `MAIL_FROM` so Compose can parse the file
- Add `redis` (healthcheck `redis-cli ping`) and `minio` (`pgsty/minio`, pinned tag, ports 9000/9001, named volume) to `compose.yaml`
- Install `ffmpeg` in `Dockerfile.dev`
- Add `src/test/setup-env.ts` (test queue prefix, test bucket, internal public endpoint) to both Jest configs and raise `testTimeout` for the slow bind mount

**Tests:** none (infrastructure only; verified by the acceptance criteria)

**Dependencies:** None

**Acceptance criteria:**

- `docker compose up -d` brings `db`, `redis`, `minio`, `mailpit` and `nestjs-api` up
- `ffmpeg -version` and `ffprobe -version` run inside `nestjs-api`
- The existing unit, integration and e2e suites still pass

---

### SI-03.2 — Storage Module

**Description:** S3 access behind one service: bucket bootstrap, multipart upload, object operations and presigned URLs (per `phase-03-videos/TD-03`, `TD-04`, `TD-09`).

**Technical actions:**

- Create `src/storage/storage.service.ts` with an internal client (`S3_ENDPOINT`) and a public signing client (`S3_PUBLIC_ENDPOINT`), both path style with checksums only when required
- Ensure the bucket exists on module init
- Implement multipart create, presign part, list parts (paginated) and complete
- Implement head, put, delete and presigned GET (internal and public, with optional `Content-Disposition`)
- Create `src/storage/storage.module.ts` exporting `StorageService`

**Tests:**

| File | Layer | Verifies |
|------|-------|----------|
| `src/storage/storage.service.integration-spec.ts` | Integration | Multipart round trip with two parts through presigned URLs against MinIO; list parts; head; presigned GET answers `Range` with 206 and honors the attachment header |
| `src/storage/storage.module.spec.ts` | Unit | Module compiles |

**Dependencies:** SI-03.1

**Acceptance criteria:**

- A 6 MiB object uploaded in two presigned parts is complete and readable
- A presigned GET with `Range: bytes=0-99` returns 206 with 100 bytes

---

### SI-03.3 — Video Entity and Migration

**Description:** Create the `videos` table linked to the channel (Data Model).

**Technical actions:**

- Create `src/videos/entities/video.entity.ts` and `VideoStatus` enum; add the `videos` relation to `Channel`
- Create `VideosCoreModule` registering the entity and import it in `AppModule` (`autoLoadEntities` needs it as soon as `Channel` points to `Video`)
- Generate the migration with the TypeORM CLI
- Extend `cleanAllTables` to clear `videos` first
- Extend the migration runner test with the new migration and drop the enum types in its setup (it currently fails when the database was already migrated)

**Tests:**

| File | Layer | Verifies |
|------|-------|----------|
| `src/videos/entities/video.entity.integration-spec.ts` | Integration | Defaults, unique `public_id`, foreign key to channel, `bigint` read back as number |
| `src/database/migrations.integration-spec.ts` | Integration | All migrations apply and the last one reverts, from any starting state |

**Dependencies:** SI-03.1

**Acceptance criteria:**

- `npm run migration:run` creates `videos` with the columns of the Data Model
- Two videos cannot share a `public_id`

---

### SI-03.4 — Video Domain Core

**Description:** Public id generation, status transitions and channel lookup (per `phase-03-videos/TD-08`, `TD-10`).

**Technical actions:**

- Create `src/videos/public-id.util.ts` (`randomBytes(8)` in base64url)
- Create `VideoLifecycleService` with conditional updates `draft→processing`, `processing→ready`, `processing→error`
- Provide the lifecycle service in `VideosCoreModule`, shared by API and worker
- Add `ChannelsService.findByUserId`

**Tests:**

| File | Layer | Verifies |
|------|-------|----------|
| `src/videos/public-id.util.spec.ts` | Unit | 11 URL-safe characters, no repetition over many calls |
| `src/videos/video-lifecycle.service.integration-spec.ts` | Integration | Each transition only applies from its source status; a `ready` video never moves back |
| `src/videos/videos-core.module.spec.ts` | Unit | Module compiles |
| `src/channels/channels.service.integration-spec.ts` | Integration | `findByUserId` returns the channel of the user |

**Dependencies:** SI-03.3

**Acceptance criteria:**

- A repeated `processing→ready` call reports that nothing changed

---

### SI-03.5 — Processing Queue Producer

**Description:** Configure BullMQ and publish the processing job (Events/Messages).

**Technical actions:**

- Create `src/queue/queue.module.ts` (`BullModule.forRootAsync` with the configured prefix)
- Create `VideoProcessingProducer.enqueue(videoId)` with `jobId`, attempts, backoff and removal policy from `videos.constants.ts`

**Tests:**

| File | Layer | Verifies |
|------|-------|----------|
| `src/videos/video-processing.producer.integration-spec.ts` | Integration | The job is stored in Redis with the expected data and options; enqueueing twice keeps one job |

**Dependencies:** SI-03.1

**Acceptance criteria:**

- After `enqueue`, the queue holds exactly one `process-video` job for the video

---

### SI-03.6 — Upload Initiation with Draft Pre-registration

**Description:** `POST /videos` creates the draft and opens the multipart upload (per `phase-03-videos/TD-04`).

**Technical actions:**

- Add the video domain exceptions of the Error Catalog
- Create `CreateVideoDto` with the API Contracts validation
- Create `VideoUploadService.initiate`: resolve channel, default title, generate id and public id (retry on collision), open the multipart upload, save the draft, return `part_size` and `part_count`
- Create `VideosController` (`@Throttle` 300/min, OpenAPI annotations) and `VideosModule`; register it in `AppModule`

**Tests:**

| File | Layer | Verifies |
|------|-------|----------|
| `src/videos/video-upload.service.spec.ts` | Unit | Title default, part count, collision retry, missing channel |
| `src/videos/video-upload.service.integration-spec.ts` | Integration | Draft row and real multipart upload are created |
| `test/videos.e2e-spec.ts` | E2E | 201 with draft; 400 for size above 10 GiB and non-video type; 401 without token |

**Dependencies:** SI-03.2, SI-03.4

**Acceptance criteria:**

- A request declaring 10737418240 bytes is accepted and 10737418241 is rejected
- The video exists as `draft` before any byte is uploaded
- No video byte passes through the API

---

### SI-03.7 — Part URLs, Resume and Completion

**Description:** Presigned part URLs, listing of stored parts and completion that validates the size and publishes the job (per `phase-03-videos/TD-04`, `TD-05`, `TD-12`).

**Technical actions:**

- Add `presignParts` and `listParts` to `VideoUploadService`, restricted to the owner and to `draft`
- Add `complete`: skip S3 completion if the object already exists, otherwise validate the stored parts total and complete; move to `processing`; enqueue
- Map a missing multipart upload to `UPLOAD_EXPIRED`
- Add the three routes and DTOs to the controller

**Tests:**

| File | Layer | Verifies |
|------|-------|----------|
| `src/videos/video-upload.service.spec.ts` | Unit | Ownership, status guards, size mismatch, expired upload, repeated completion |
| `test/videos.e2e-spec.ts` | E2E | Upload two parts through the returned URLs, resume listing, complete → 202 `processing`; non-owner gets 404 |

**Dependencies:** SI-03.5, SI-03.6

**Acceptance criteria:**

- Completing with missing bytes returns 422 and the video stays `draft`
- Calling completion twice publishes one job

---

### SI-03.8 — Video Data, Streaming and Download

**Description:** Unique URL per video, streaming with range support and download (per `phase-03-videos/TD-09`, `TD-11`).

**Technical actions:**

- Create `VideosService` with `findReady`, `getStatus` (owner) and URL builders for stream, download and thumbnail
- Build the attachment `Content-Disposition` from the title, safe for non-ASCII names
- Add the five routes: public ones with `@Public()`, redirects with 302

**Tests:**

| File | Layer | Verifies |
|------|-------|----------|
| `src/videos/videos.service.spec.ts` | Unit | Non-ready and unknown videos are not found; download file name |
| `test/videos.e2e-spec.ts` | E2E | Ready video is public; 302 to storage; `Range` request on the target returns 206; download answers as attachment; `draft` gives 404 publicly and status to the owner |

**Dependencies:** SI-03.6

**Acceptance criteria:**

- An anonymous client gets 206 Partial Content following the stream redirect
- Videos that are not `ready` are not reachable publicly

---

### SI-03.9 — Video Worker

**Description:** Separate process that extracts metadata with `ffprobe`, generates the thumbnail with `ffmpeg` and finishes the status cycle (per `phase-03-videos/TD-06`, `TD-07`, `TD-10`).

**Technical actions:**

- Create `MediaService` running `ffprobe`/`ffmpeg` with `execFile` and timeouts over an internal presigned URL; classify invalid media
- Create `VideoProcessor` (`WorkerHost`): skip non-`processing` videos, probe, take a frame at 10% of the duration, store it, mark `ready`
- Mark `error` on invalid media (no retry) or after the last attempt
- Create `worker.module.ts`, `worker.ts` (application context, no HTTP) and the `start:worker` scripts; share the TypeORM options with `AppModule`
- Add the `video-worker` service to `compose.yaml`

**Tests:**

| File | Layer | Verifies |
|------|-------|----------|
| `src/video-processing/media.service.integration-spec.ts` | Integration | Duration, streams and JPEG frame of a generated sample; invalid file is reported as invalid |
| `src/video-processing/video.processor.spec.ts` | Unit | Skip, unrecoverable and last-attempt branches |
| `src/video-processing/video.processor.integration-spec.ts` | Integration | Real storage and database: video ends `ready` with duration, metadata and thumbnail; a text file ends `error` |
| `src/worker.module.integration-spec.ts` | Integration | Worker application context boots |

**Dependencies:** SI-03.5, SI-03.7

**Acceptance criteria:**

- `docker compose up -d` starts `video-worker` consuming the queue
- A valid upload reaches `ready` with duration and thumbnail
- An invalid file reaches `error` with a reason

---

### SI-03.10 — End-to-End Flow and Documentation

**Description:** Prove the whole cycle and document it.

**Technical actions:**

- Add an e2e test that runs the API and the worker together: upload → processing → ready → stream and download
- Regenerate `openapi.json` with `npm run openapi:export`
- Add the videos section to the root `CLAUDE.md` and to `nestjs-project/CLAUDE.md`
- Update the object storage and queue notes of the testing guide to the real services

**Tests:**

| File | Layer | Verifies |
|------|-------|----------|
| `test/video-processing.e2e-spec.ts` | E2E | Full lifecycle with real queue, worker, storage and database |

**Dependencies:** SI-03.8, SI-03.9

**Acceptance criteria:**

- The uploaded sample can be streamed and downloaded byte for byte after processing
- `CLAUDE.md` matches the code

---

## Technical Specifications

### Data Model

#### Video

| Column | Type | Constraints | Notes |
|--------|------|-------------|-------|
| id | uuid | PK, generated | Internal; never exposed by the API |
| public_id | varchar(11) | unique, not null | 8 random bytes in base64url (per `phase-03-videos/TD-08`) |
| channel_id | uuid | FK → channels.id, not null | Owner channel |
| title | varchar(255) | not null | Defaults to the file name without extension |
| status | enum `videos_status_enum` | not null, default `draft` | `draft`, `processing`, `ready`, `error` |
| original_filename | varchar(255) | not null | Used for the download name |
| content_type | varchar(100) | not null | Must start with `video/` |
| size_bytes | bigint | not null | Declared size; exposed as number |
| storage_key | varchar(255) | not null | `videos/{id}/source` |
| upload_id | varchar(255) | nullable | Multipart upload id; cleared after completion |
| thumbnail_key | varchar(255) | nullable | `videos/{id}/thumbnail.jpg` |
| duration_seconds | double precision | nullable | Filled by the worker |
| metadata | jsonb | nullable | `width`, `height`, `video_codec`, `audio_codec`, `format_name`, `bit_rate` |
| error_reason | varchar(500) | nullable | Set only in `error` |
| created_at | timestamp | not null, auto-generated | |
| updated_at | timestamp | not null, auto-generated | |

**Relations:** Video → Channel (many-to-one, owning side via `channel_id`); Channel → Video (one-to-many)
**Indexes:** unique `(public_id)`, `(channel_id)`

**Status transitions** (conditional updates, per `phase-03-videos/TD-10`):

```
draft ──upload completed──▶ processing ──worker succeeds──▶ ready
                                 └──────invalid media or retries exhausted──▶ error
```

---

### API Contracts

All bodies use `snake_case`. `{publicId}` is the 11-character public id.

#### POST /videos (SI-03.6)

**Request headers:** Authorization: Bearer <access_token>

**Request body:**
- filename: string, required — 1 to 255 characters
- content_type: string, required — must match `video/*`, max 100 characters
- size_bytes: integer, required — 1 to 10737418240 (10 GiB)
- title: string, optional — 1 to 255 characters

**Response 201:**
- public_id: string
- title: string
- status: `draft`
- upload: { part_size: number, part_count: number }

**Error responses:** 400 VALIDATION_ERROR; 401; 404 CHANNEL_NOT_FOUND

---

#### POST /videos/{publicId}/upload/part-urls (SI-03.7)

**Request headers:** Authorization: Bearer <access_token>

**Request body:**
- part_numbers: integer[], required — 1 to 100 distinct values, each between 1 and `part_count`

**Response 200:**
- parts: [{ part_number: number, url: string }]
- expires_in: number (seconds)

**Error responses:** 400 VALIDATION_ERROR | INVALID_PART_NUMBER; 401; 404 VIDEO_NOT_FOUND; 409 INVALID_VIDEO_STATUS; 429

---

#### GET /videos/{publicId}/upload/parts (SI-03.7)

**Request headers:** Authorization: Bearer <access_token>

**Response 200:**
- parts: [{ part_number: number, size_bytes: number }] — parts already stored, used to resume

**Error responses:** 401; 404 VIDEO_NOT_FOUND; 409 INVALID_VIDEO_STATUS; 410 UPLOAD_EXPIRED

---

#### POST /videos/{publicId}/upload/completion (SI-03.7)

**Request headers:** Authorization: Bearer <access_token>

**Request body:** none — the API reads the stored parts from the storage.

**Response 202:**
- public_id: string
- status: `processing`

Repeating the call while the video is `processing` re-publishes the job (same job id) and returns 202.

**Error responses:** 401; 404 VIDEO_NOT_FOUND; 409 INVALID_VIDEO_STATUS; 410 UPLOAD_EXPIRED; 422 UPLOAD_SIZE_MISMATCH

---

#### GET /videos/{publicId}/status (SI-03.8)

**Request headers:** Authorization: Bearer <access_token>

**Response 200:**
- public_id: string
- status: `draft` | `processing` | `ready` | `error`
- error_reason: string | null

**Error responses:** 401; 404 VIDEO_NOT_FOUND

---

#### GET /videos/{publicId} (SI-03.8)

**Response 200** (only `ready` videos):
- public_id: string
- title: string
- status: `ready`
- duration_seconds: number
- width: number | null
- height: number | null
- size_bytes: number
- created_at: string (ISO 8601)
- channel: { nickname: string, name: string }
- thumbnail_url: string — `/videos/{publicId}/thumbnail`
- stream_url: string — `/videos/{publicId}/stream`
- download_url: string — `/videos/{publicId}/download`

**Error responses:** 404 VIDEO_NOT_FOUND

---

#### GET /videos/{publicId}/stream (SI-03.8)

**Response 302:** `Location` is a presigned storage URL; the storage answers `Range` requests with `206 Partial Content`.

**Error responses:** 404 VIDEO_NOT_FOUND; 429

---

#### GET /videos/{publicId}/download (SI-03.8)

**Response 302:** `Location` is a presigned storage URL that answers with `Content-Disposition: attachment`.

**Error responses:** 404 VIDEO_NOT_FOUND; 429

---

#### GET /videos/{publicId}/thumbnail (SI-03.8)

**Response 302:** `Location` is a presigned storage URL of the JPEG thumbnail.

**Error responses:** 404 VIDEO_NOT_FOUND; 429

---

### Authorization Matrix

| Endpoint | Anonymous | Authenticated | Owner |
|----------|-----------|---------------|-------|
| POST /videos | ✗ | ✓ | ✓ |
| POST /videos/{publicId}/upload/part-urls | ✗ | ✗ | ✓ |
| GET /videos/{publicId}/upload/parts | ✗ | ✗ | ✓ |
| POST /videos/{publicId}/upload/completion | ✗ | ✗ | ✓ |
| GET /videos/{publicId}/status | ✗ | ✗ | ✓ |
| GET /videos/{publicId} (ready) | ✓ | ✓ | ✓ |
| GET /videos/{publicId}/stream (ready) | ✓ | ✓ | ✓ |
| GET /videos/{publicId}/download (ready) | ✓ | ✓ | ✓ |
| GET /videos/{publicId}/thumbnail (ready) | ✓ | ✓ | ✓ |

A non-owner calling an owner route receives 404 VIDEO_NOT_FOUND, so that ids cannot be probed. All video routes are limited to 300 requests per minute per IP (per `phase-03-videos/TD-04` revisions).

---

### Error Catalog

Response format inherited from phase 02: `{ statusCode, error, message }`.

| errorCode | HTTP | Message | Trigger |
|-----------|------|---------|---------|
| VIDEO_NOT_FOUND | 404 | Video not found | Unknown public id, not the owner, or not `ready` on a public route |
| CHANNEL_NOT_FOUND | 404 | Channel not found | Authenticated user without a channel |
| INVALID_VIDEO_STATUS | 409 | Operation not allowed in the current video status | Upload operation outside `draft` (completion also allows `processing`) |
| INVALID_PART_NUMBER | 400 | Part number out of range | Part number greater than `part_count` |
| UPLOAD_EXPIRED | 410 | Upload no longer exists in storage | Multipart upload removed by the storage expiry |
| UPLOAD_SIZE_MISMATCH | 422 | Uploaded size does not match the declared size | Completion with missing or extra bytes |

---

### Events/Messages

#### process-video (queue `video-processing`)

**Payload:**

```json
{ "videoId": "uuid" }
```

**Producer:** `VideoProcessingProducer` on upload completion (per `phase-03-videos/TD-05`)
**Consumer:** `VideoProcessor` in the `video-worker` container (per `phase-03-videos/TD-06`)
**Trigger:** video moved from `draft` to `processing`
**Delivery semantics:** at-least-once; `jobId` = video id; 3 attempts with exponential backoff (5 s); invalid media fails without retry. The consumer ignores videos that are no longer `processing` (per `phase-03-videos/TD-10`).

---

## Dependency Map

```
SI-03.1
├── SI-03.2 ──────────────┐
├── SI-03.3 ── SI-03.4 ───┴── SI-03.6 ──┬── SI-03.8 ──┐
└── SI-03.5 ──────────────────── SI-03.7 ┘            │
                               SI-03.7 ── SI-03.9 ────┴── SI-03.10
```

SI-03.7 depends on SI-03.5 and SI-03.6. Implementation order: SI-03.1 → SI-03.2 → SI-03.3 → SI-03.4 → SI-03.5 → SI-03.6 → SI-03.7 → SI-03.8 → SI-03.9 → SI-03.10

---

## Deliverables

- [ ] `docker compose up -d` brings up API container, PostgreSQL, Redis, MinIO, Mailpit and the video worker
- [ ] Upload of up to 10 GiB through presigned multipart, without bytes passing through the API, resumable
- [ ] Draft pre-registration when the upload starts
- [ ] Automatic processing with duration, metadata and thumbnail; status `draft → processing → ready/error`
- [ ] Unique short URL per video
- [ ] Streaming with `206 Partial Content` and download as attachment
- [ ] Migration creates `videos` linked to `channels`
- [ ] `CLAUDE.md` updated and `openapi.json` exported
- [ ] All tests pass (`docker compose exec nestjs-api npm test -- --runInBand`)
- [ ] E2E tests pass (`docker compose exec nestjs-api npm run test:e2e`)
- [ ] Type check passes (`docker compose exec nestjs-api npx tsc --noEmit`)
- [ ] Lint passes (`docker compose exec nestjs-api npm run lint`)
- [ ] Project builds (`docker compose exec nestjs-api npm run build`)
