import { registerAs } from '@nestjs/config';

const DEFAULT_PART_SIZE_BYTES = 64 * 1024 * 1024;

export default registerAs('video', () => ({
  partSizeBytes: parseInt(
    process.env.UPLOAD_PART_SIZE_BYTES || String(DEFAULT_PART_SIZE_BYTES),
    10,
  ),
  uploadUrlExpirationSeconds: parseInt(
    process.env.UPLOAD_URL_EXPIRATION_SECONDS || '3600',
    10,
  ),
  mediaUrlExpirationSeconds: parseInt(
    process.env.MEDIA_URL_EXPIRATION_SECONDS || '21600',
    10,
  ),
}));
