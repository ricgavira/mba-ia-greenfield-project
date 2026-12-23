export const MEDIA_COMMAND_TIMEOUT_MS = 120_000;
export const MEDIA_MAX_OUTPUT_BYTES = 10 * 1024 * 1024;

/** Position of the thumbnail frame, as a fraction of the duration. */
export const THUMBNAIL_POSITION = 0.1;
export const THUMBNAIL_MAX_WIDTH = 1280;
export const THUMBNAIL_CONTENT_TYPE = 'image/jpeg' as const;

export const SOURCE_URL_EXPIRATION_SECONDS = 3600;

/**
 * The input is an uploaded file: only network protocols are allowed (no local
 * files) and only container formats (no playlists pointing elsewhere).
 */
export const MEDIA_INPUT_RESTRICTIONS = [
  '-protocol_whitelist',
  'http,https,tcp,tls',
  '-format_whitelist',
  'mov,matroska,avi,flv,mpegts,mpeg,asf,ogg,mxf,dv,rm,nut',
] as const;

export const PROCESSING_FAILED_REASON = 'The video could not be processed';
