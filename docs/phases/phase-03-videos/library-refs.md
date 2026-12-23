---
libs:
  "bullmq":
    version: "^6.9.0"
    context7_id: "unavailable"
    fetched_at: "2026-12-22T21:30:00-04:00"
  "@nestjs/bullmq":
    version: "^11.0.5"
    context7_id: "unavailable"
    fetched_at: "2026-12-22T21:30:00-04:00"
  "ioredis":
    version: "^5"
    context7_id: "unavailable"
    fetched_at: "2026-12-22T21:30:00-04:00"
  "@aws-sdk/client-s3":
    version: "^3.1196.0"
    context7_id: "unavailable"
    fetched_at: "2026-12-22T21:30:00-04:00"
  "@aws-sdk/s3-request-presigner":
    version: "^3.1196.0"
    context7_id: "unavailable"
    fetched_at: "2026-12-22T21:30:00-04:00"
sources_mtime:
  docs/decisions/technical-decisions-phase-03-videos.md: "2026-12-22T21:25:01-04:00"
---

# phase-03-videos — Library References

> **Source note:** the context7 MCP server required by `CLAUDE.md` is not configured in the environment used for this phase. The references below come from official documentation and the npm registry (queried 2026-12-22); every API listed is exercised by the integration tests against the real services, which is the verification of last resort.

### bullmq

- Since v6 the Redis client is an **optional peer dependency**: `ioredis` must be installed explicitly ([v5 → v6 migration](https://docs.bullmq.io/guide/migrations/migrate-from-v5-to-v6)).
- Connection: `{ connection: { host, port }, prefix }`. Queue and worker must use the same `prefix`.
- Job options used: `attempts`, `backoff: { type: 'exponential', delay }`, `jobId` (an existing id is not added twice), `removeOnComplete`, `removeOnFail`.
- `UnrecoverableError` moves a job straight to failed, ignoring `attempts` ([stop retrying jobs](https://docs.bullmq.io/patterns/stop-retrying-jobs)).
- Legacy `repeat` options were removed in v6 (not used here).

### @nestjs/bullmq

- Version 11 is CommonJS and accepts `bullmq` 3–6; version 12 is ESM only and is not used.
- `BullModule.forRootAsync({ inject, useFactory })`, `BullModule.registerQueue({ name })`, `@InjectQueue(name)`.
- Consumer: `@Processor(name, { concurrency })` class extending `WorkerHost` with `process(job)`; events with `@OnWorkerEvent('failed')` ([NestJS queues](https://docs.nestjs.com/techniques/queues)).

### ioredis

- Used only through BullMQ; no direct API calls in application code.

### @aws-sdk/client-s3

- MinIO needs `forcePathStyle: true` and an explicit `endpoint`.
- Since 3.729.0 the SDK adds CRC32 checksums to uploads by default ([data integrity protections](https://docs.aws.amazon.com/sdkref/latest/guide/feature-dataintegrity.html)). Set `requestChecksumCalculation: 'WHEN_REQUIRED'` and `responseChecksumValidation: 'WHEN_REQUIRED'` so that presigned part URLs can be used by any HTTP client.
- Commands used: `HeadBucketCommand`, `CreateBucketCommand`, `CreateMultipartUploadCommand`, `UploadPartCommand` (presigned), `ListPartsCommand` (paginated, 1000 per page), `CompleteMultipartUploadCommand`, `HeadObjectCommand`, `PutObjectCommand`, `GetObjectCommand` (presigned), `DeleteObjectCommand`.
- Limits: single `PUT` up to 5 GB; multipart parts from 5 MiB to 5 GiB (the last one may be smaller), at most 10,000 parts ([multipart limits](https://docs.aws.amazon.com/AmazonS3/latest/userguide/qfacts.html)).

### @aws-sdk/s3-request-presigner

- `getSignedUrl(client, command, { expiresIn })`. The signature includes the host, so URLs for external clients must be signed by a client configured with the public endpoint.
- `GetObjectCommand` accepts `ResponseContentDisposition` and `ResponseContentType` to control the download headers.
