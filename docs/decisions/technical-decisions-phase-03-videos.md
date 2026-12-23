---
scope_type: phase
related_phases: [3]
status: decided
date: 2026-12-22
scope_description: "Upload of files up to 10GB, background processing with a queue and a video worker, thumbnail generation, unique video URL, streaming, download and the video status lifecycle."
---

# Technical Decisions — Phase 03: Upload e Processamento de Vídeos

_Subprojects in scope:_

- `nestjs-project/` — video module, database table, storage and queue integration, video worker and the new Compose services.
- `next-frontend/` — no open decision: the challenge statement puts the video UI out of scope for this phase. The HTTP contract decided here is what a future frontend phase will consume.

_Version check (npm registry and Docker registry, 2026-12-22):_ `bullmq` 6.9.0 (ships a CommonJS build), `@nestjs/bullmq` 11.0.5 (CommonJS, peers `@nestjs/core ^10 || ^11`) and 12.1.0 (ESM only), `pg-boss` 12.43.0 (ESM only, Node ≥ 22.12), `@aws-sdk/client-s3` 3.1196.0 (Node ≥ 20), `fluent-ffmpeg` 2.1.3 (**deprecated**), `nanoid` 6.0.2 (ESM, `engines` excludes Node 25, which `Dockerfile.dev` uses). The backend is NestJS 11, compiled as CommonJS and tested with Jest.

---

## TD-01: Queue technology

**Scope:** Backend

**Capability:** Serviço de processamento em segundo plano (filas)

**Context:** `docs/project-plan.md` and `CLAUDE.md` leave the message queue as "TBD". The API publishes a processing job after the upload; a separate worker consumes it. The job must survive restarts and be retried on failure.

**Options:**

### Option A: BullMQ on Redis (`@nestjs/bullmq` 11)
- Adds a `redis` service to Compose. The API uses a `Queue` producer; the worker declares a processor. Retries, backoff and stalled-job recovery are built in.
- **Pros:** Official NestJS integration; mature retry and concurrency control for long jobs; job inspection tooling exists; queue load stays off PostgreSQL.
- **Cons:** One more service to run and test; enqueueing is not atomic with the database transaction.

### Option B: pg-boss on the existing PostgreSQL
- The queue lives in PostgreSQL tables; no new broker.
- **Pros:** No new service; a job can be enqueued in the same transaction that changes the video status.
- **Cons:** Current major is ESM only, which adds friction to this CommonJS + Jest project; no first-party NestJS module; queue load shares the application database. The architecture diagram draws the queue as its own container.

### Option C: RabbitMQ
- Adds a `rabbitmq` service; consumed through `@nestjs/microservices` or `amqplib`.
- **Pros:** Real broker with routing and dead-letter exchanges; good if many consumer types appear.
- **Cons:** Delayed retry needs TTL + dead-letter wiring; heavier to operate than the single job type of this phase requires.

**Recommendation:** **Option A** — retries with backoff and long-running job handling come ready, with an official NestJS module on the installed major (11).

**Decision:** A (BullMQ on Redis)

**Libraries:** `bullmq`, `@nestjs/bullmq@^11`, `ioredis`

---

## TD-02: Object storage distribution for local development

**Scope:** Repo-wide

**Capability:** Serviço de armazenamento de arquivos (vídeos e thumbnails)

**Context:** S3-compatible storage is already given (MinIO locally, S3 in production). However, the MinIO community repository was archived and the official images can no longer be pulled: `docker manifest inspect minio/minio` fails, verified on 2026-12-22. A distribution has to be chosen.

**Options:**

### Option A: `pgsty/minio` (community fork), pinned by tag
- Same MinIO server and S3 API, distributed by the Pigsty project.
- **Pros:** Honors "run MinIO" from the challenge; same ports, env vars and behavior; can be pinned.
- **Cons:** Third-party fork; long-term maintenance depends on that project.

### Option B: `cgr.dev/chainguard/minio`
- MinIO built by Chainguard.
- **Pros:** Also real MinIO; security-focused builds.
- **Cons:** The free tier offers only `latest`, so the version cannot be pinned by tag (only by digest).

### Option C: Another S3-compatible server (RustFS, SeaweedFS, Garage)
- Replace MinIO with a different implementation behind the same S3 API.
- **Pros:** Actively developed upstream projects.
- **Cons:** Departs from the challenge statement and the architecture documents; compatibility of presigned multipart uploads must be validated.

**Recommendation:** **Option A** — it keeps MinIO as the statement requires and can be pinned; the application only speaks S3, so switching later is a Compose change.

**Decision:** A (`pgsty/minio`, pinned)

**Libraries:** —

---

## TD-03: Bucket and object key organization

**Scope:** Backend

**Capability:** Serviço de armazenamento de arquivos (vídeos e thumbnails)

**Context:** API and worker must agree on where the source file and the thumbnail live.

**Options:**

### Option A: One private bucket, keys grouped by video
- `videos/{videoId}/source` and `videos/{videoId}/thumbnail.jpg` in a single bucket, accessed only through presigned URLs.
- **Pros:** One policy and one lifecycle configuration; everything of a video is deleted by prefix.
- **Cons:** Thumbnails cannot have a different public or cache policy without prefix rules.

### Option B: Two buckets (`videos`, `thumbnails`)
- Separate buckets per object type; thumbnails could be public-read.
- **Pros:** Independent access, cache and cost policies.
- **Cons:** More configuration now, for a difference no capability of this phase needs.

**Recommendation:** **Option A** — both object types are private in this phase. Keys use the internal id, never the user's file name.

**Decision:** A (one private bucket, keys grouped by video)

**Libraries:** —

---

## TD-04: Upload strategy for files up to 10GB

**Scope:** Cross-layer

**Capability:** Upload de vídeos com suporte a arquivos de até 10GB sem impacto na performance; Pré-cadastro automático do vídeo como rascunho ao iniciar o upload

**Context:** File bytes must not pass through the API. A single S3 `PUT` is limited to 5 GB, so a 10GB file needs a chunked protocol. `docs/project-plan.md` also asks that an interrupted upload can be resumed. Client impact: the client splits the file and sends the parts. Backend impact: the API only issues and finalizes the upload.

**Options:**

### Option A: S3 multipart upload with presigned URLs
- `POST /videos` creates the draft and the multipart upload; the client requests presigned URLs per part, sends each part directly to storage, then calls a complete endpoint. Parts already sent can be listed to resume.
- **Pros:** API handles only small JSON requests; native to S3 and MinIO; parts can be parallel and retried individually.
- **Cons:** The client implements the chunking; abandoned uploads need cleanup (abort / lifecycle rule).

### Option B: tus resumable protocol
- A tus server (`tusd` or `@tus/server`) receives chunks and writes them to S3.
- **Pros:** Open protocol with ready client libraries and built-in resume.
- **Cons:** The bytes pass through a server we operate (inside the API process, or one more service); authentication and draft creation must be hooked into the tus lifecycle.

**Recommendation:** **Option A** — no video byte touches the API, using only the storage that already exists. Limits to fix in the plan: 10 GiB maximum validated at creation and re-checked at completion, fixed part size within S3 bounds (5 MiB–5 GiB, at most 10,000 parts), and a short expiry for part URLs.

**Decision:** A (S3 multipart with presigned URLs)

**Libraries:** `@aws-sdk/client-s3`, `@aws-sdk/s3-request-presigner`

**Revisions:**

- 2026-12-22 — The draft title is optional and defaults to the file name without extension. Rationale: keeps the upload start to one required step (validation AMB-1).
- 2026-12-22 — Any `video/*` content type is accepted; a file without a video stream ends in `error` during processing, and no format conversion happens. Rationale: `ffprobe` is the authority on what is a video (validation AMB-2).
- 2026-12-22 — Video routes get their own rate limit of 300 requests/minute per IP instead of the global 10. Rationale: a multipart upload issues many part-URL requests (validation ICC-1).

---

## TD-05: What triggers processing

**Scope:** Backend

**Capability:** Processamento automático do vídeo após upload (extração de duração e metadados)

**Context:** Something must detect that the upload finished and enqueue the job. Depends on TD-04.

**Options:**

### Option A: The complete endpoint enqueues the job
- The client calls "complete"; the API completes the multipart upload, checks the object size, sets the video to processing and publishes the job.
- **Pros:** Single explicit path; synchronous validation and error to the client; easy to test end to end.
- **Cons:** If the client never calls it, the video stays a draft.

### Option B: Storage event notifications
- MinIO/S3 notifies (webhook or queue) when the object is created.
- **Pros:** Independent of the client after the last part.
- **Cons:** For multipart the object only exists after "complete" is called anyway; configuration differs between MinIO and AWS.

**Recommendation:** **Option A** — with multipart upload, completion is already an explicit API call. The plan must cover the failure between "status changed" and "job published" (the enqueue is not transactional).

**Decision:** A (complete endpoint enqueues the job)

**Libraries:** —

---

## TD-06: Worker topology

**Scope:** Backend

**Capability:** Serviço de processamento em segundo plano (filas)

**Context:** FFmpeg is CPU-heavy and must not compete with HTTP requests.

**Options:**

### Option A: Separate container, same codebase
- A second entry point boots a NestJS application context without HTTP and registers the processor; its image includes FFmpeg.
- **Pros:** Isolated CPU and restarts; reuses entities, config and storage service; can be scaled alone.
- **Cons:** Module boundaries must keep HTTP-only providers out of the worker.

### Option B: Processor inside the API process
- The API container also consumes the queue.
- **Pros:** Nothing new to deploy.
- **Cons:** Processing degrades API latency; contradicts the Video Worker container of the architecture.

### Option C: Independent worker project
- A separate package with its own dependencies.
- **Pros:** Smallest possible worker image.
- **Cons:** Duplicates entities and configuration and lets them drift.

**Recommendation:** **Option A** — matches the architecture diagram without duplicating code.

**Decision:** A (separate container, same codebase)

**Libraries:** —

---

## TD-07: Metadata extraction and thumbnail generation

**Scope:** Backend

**Capability:** Processamento automático do vídeo após upload (extração de duração e metadados); Geração automática de thumbnail a partir de um frame do vídeo

**Context:** The worker needs `ffprobe` and `ffmpeg`, and access to a source file of up to 10GB.

**Options:**

### Option A: Call the binaries with `child_process`, reading from a presigned URL
- A small service spawns `ffprobe -print_format json` and `ffmpeg -ss … -frames:v 1`; input is an internal presigned URL, read with HTTP range requests.
- **Pros:** No wrapper dependency; no 10GB download to local disk for one frame and the metadata.
- **Cons:** We parse output and handle exit codes and timeouts ourselves.

### Option B: Download the file, then call the binaries
- Same calls on a local temporary copy.
- **Pros:** Works for any container layout; no network reads during processing.
- **Cons:** Needs more than 10GB of free disk per concurrent job and a long download before any result.

### Option C: `fluent-ffmpeg`
- Fluent API over the same binaries.
- **Pros:** Friendlier syntax.
- **Cons:** Package is deprecated on npm.

**Recommendation:** **Option A** — smallest dependency surface and no large temporary files.

**Decision:** A (`child_process` over a presigned URL)

**Libraries:** —

---

## TD-08: Unique video URL

**Scope:** Cross-layer

**Capability:** URL única por vídeo, sem conflito com outros vídeos

**Context:** `docs/project-plan.md` asks for a short, unique URL. The frontend will build its watch route from this identifier.

**Options:**

### Option A: Random short public id from `node:crypto`
- 11 base64url characters (64 bits) stored in a unique column, separate from the primary key; regenerate on unique violation.
- **Pros:** Short, not enumerable, no dependency.
- **Cons:** One extra column and a collision retry path.

### Option B: Use the UUID primary key in the URL
- No extra identifier.
- **Pros:** Unique by construction; nothing to add.
- **Cons:** 36 characters, not the short URL the plan asks for; exposes the internal key.

### Option C: Encoded sequential id (Sqids)
- Encodes a numeric sequence into a short string.
- **Pros:** Short and collision-free.
- **Cons:** Reversible, so videos can be enumerated; needs a numeric sequence the project does not use (ids are UUIDs).

**Recommendation:** **Option A** — short and unguessable; `nanoid` would do the same but its current major does not declare support for the project's Node version.

**Decision:** A (random short id from `node:crypto`)

**Libraries:** —

---

## TD-09: Streaming and download delivery

**Scope:** Cross-layer

**Capability:** Reprodução via streaming (sem necessidade de download completo); Download do vídeo pelo usuário

**Context:** Playback must start without downloading the whole file. The architecture diagram shows the frontend streaming from Object Storage.

**Options:**

### Option A: Redirect to a short-lived presigned URL
- `GET /videos/{publicId}/stream` and `/download` answer `302` to a presigned `GET`; storage serves `Range` / `206`. Download sets `Content-Disposition: attachment`.
- **Pros:** No video byte through the API; range support comes from S3; matches the architecture.
- **Cons:** The signed URL must use a host the client can reach (public endpoint differs from the internal one); a link works until it expires.

### Option B: API proxies the object with `Range` handling
- The API reads ranges from S3 and writes `206 Partial Content`.
- **Pros:** Full access control on every request; storage stays private on the network.
- **Cons:** All video traffic goes through the API, against the performance goal.

### Option C: HLS transcoding
- The worker produces segments and playlists.
- **Pros:** Adaptive bitrate.
- **Cons:** Heavy transcoding and storage cost; no capability of this phase asks for it.

**Recommendation:** **Option A** — progressive playback with range requests, without loading the API. Formats the browser cannot play are not converted in this phase.

**Decision:** A (redirect to a short-lived presigned URL)

**Libraries:** `@aws-sdk/s3-request-presigner`

**Revisions:**

- 2026-12-22 — Stream and download routes use the same 300 requests/minute limit of the video routes. Rationale: players call the stream route repeatedly (validation ICC-1).

---

## TD-10: Status lifecycle and processing failure

**Scope:** Backend

**Capability:** Pré-cadastro automático do vídeo como rascunho ao iniciar o upload; Processamento automático do vídeo após upload (extração de duração e metadados)

**Context:** The status is the contract between API, worker and client. Depends on TD-01.

**Options:**

### Option A: `draft → processing → ready | error`, retries inside the queue
- The video stays `processing` while BullMQ retries (limited attempts, exponential backoff); only the final failure sets `error` with a stored reason. Invalid media fails without retry.
- **Pros:** Exactly the cycle of the challenge; simple to query; transient failures heal alone.
- **Cons:** The client cannot tell "waiting in queue" from "being processed".

### Option B: More states (`uploading`, `queued`, `processing`, …)
- One state per step.
- **Pros:** Finer feedback for a future UI.
- **Cons:** More transitions to guard and test, with no consumer in this phase.

### Option C: Separate processing-jobs table
- Video status plus a history of attempts.
- **Pros:** Audit trail of failures.
- **Cons:** Duplicates what the queue already records.

**Recommendation:** **Option A** — transitions done with conditional updates so a redelivered job cannot move a `ready` video back.

**Decision:** A (`draft → processing → ready | error`, retries in the queue)

**Libraries:** —

---

## TD-11: Who can watch and download in this phase

**Scope:** Cross-layer

**Capability:** Reprodução via streaming (sem necessidade de download completo); Download do vídeo pelo usuário

**Context:** The project states that anonymous users watch freely, but publication and visibility (public / unlisted) only arrive in Phase 04. Phase 03 must still say who can access a processed video.

**Options:**

### Option A: Anyone with the URL, once the video is `ready`
- Stream, download and basic video data are public for `ready` videos; upload operations require the owner. Phase 04 adds publication and visibility on top.
- **Pros:** Matches anonymous viewing; behaves like an "unlisted" link, hard to guess.
- **Cons:** Before Phase 04 there is no way to keep a processed video private.

### Option B: Owner only until Phase 04
- Every access requires the channel owner's token.
- **Pros:** Nothing is exposed before a publish action exists.
- **Cons:** A media player cannot send the `Authorization` header on a plain video request, so clients must first fetch the signed URL; anonymous viewing is postponed.

**Recommendation:** **Option A** — it satisfies the streaming and download capabilities as the product describes them, and Phase 04 can restrict it.

**Decision:** A (public by URL once `ready`)

**Libraries:** —

---

## TD-12: Cleanup of abandoned uploads

**Scope:** Backend

**Capability:** Upload de vídeos com suporte a arquivos de até 10GB sem impacto na performance; Pré-cadastro automático do vídeo como rascunho ao iniciar o upload

**Context:** Raised by `/plan-validate` (MD-1). An upload that is never completed leaves a draft row and multipart parts in storage, and `docs/project-plan.md` asks to plan storage growth.

**Options:**

### Option A: Expiry handled by the storage
- MinIO removes stale multipart uploads by itself (`api stale_uploads_expiry`, default 24h); on S3 the equivalent is an `AbortIncompleteMultipartUpload` lifecycle rule.
- **Pros:** No application code; reclaims the space, which is the cost that matters.
- **Cons:** The draft row stays; an upload slower than the expiry window is lost.

### Option B: Expiry plus a cancel endpoint
- The owner can cancel: the API aborts the multipart upload and deletes the draft.
- **Pros:** Immediate cleanup on user action.
- **Cons:** One more endpoint, not asked for by any capability of this phase.

### Option C: Scheduled cleanup job
- A repeatable job aborts old uploads and deletes their drafts.
- **Pros:** Database and storage stay consistent.
- **Cons:** More code and tests; needs an age policy nobody has defined.

**Recommendation:** **Option A** — reclaims storage without new code. Deleting videos belongs to the management phase.

**Decision:** A (expiry handled by the storage)

**Libraries:** —

---

## Decisions Summary

| ID | Scope | Decision | Recommendation | Choice |
|----|-------|----------|---------------|--------|
| TD-01 | Backend | Queue technology | BullMQ on Redis | A |
| TD-02 | Repo-wide | Object storage distribution | `pgsty/minio`, pinned | A |
| TD-03 | Backend | Bucket and key organization | One private bucket, keys by video | A |
| TD-04 | Cross-layer | Upload strategy | S3 multipart with presigned URLs | A |
| TD-05 | Backend | Processing trigger | Complete endpoint enqueues | A |
| TD-06 | Backend | Worker topology | Separate container, same codebase | A |
| TD-07 | Backend | Metadata and thumbnail | `ffprobe`/`ffmpeg` over presigned URL | A |
| TD-08 | Cross-layer | Unique video URL | Random short id (`node:crypto`) | A |
| TD-09 | Cross-layer | Streaming and download | Redirect to presigned URL | A |
| TD-10 | Backend | Status lifecycle and failures | 4 states, retries in the queue | A |
| TD-11 | Cross-layer | Access to processed videos | Public by URL when `ready` | A |
| TD-12 | Backend | Cleanup of abandoned uploads | Expiry handled by the storage | A |

## Sources

- npm registry metadata and `docker manifest inspect` (queried 2026-12-22)
- [Amazon S3 multipart upload limits](https://docs.aws.amazon.com/AmazonS3/latest/userguide/qfacts.html) and [Uploading objects](https://docs.aws.amazon.com/AmazonS3/latest/userguide/upload-objects.html)
- [minio/minio repository](https://github.com/minio/minio)
- [BullMQ documentation](https://docs.bullmq.io/)
