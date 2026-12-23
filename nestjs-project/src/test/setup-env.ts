// Loaded by Jest after dotenv. Keeps test runs isolated from the dev stack:
// a separate queue prefix (so a running worker does not consume test jobs),
// a separate bucket, and presigned URLs reachable from inside the container.
process.env.QUEUE_PREFIX = 'streamtube-test';
process.env.S3_BUCKET = 'streamtube-videos-test';
process.env.S3_PUBLIC_ENDPOINT =
  process.env.S3_ENDPOINT || 'http://minio:9000';
process.env.UPLOAD_PART_SIZE_BYTES = String(5 * 1024 * 1024);
