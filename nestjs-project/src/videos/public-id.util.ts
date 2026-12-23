import { randomBytes } from 'node:crypto';
import { PUBLIC_ID_BYTES } from './videos.constants';

/** Random, URL-safe identifier (11 characters) used in the video URL. */
export function generatePublicId(): string {
  return randomBytes(PUBLIC_ID_BYTES).toString('base64url');
}
