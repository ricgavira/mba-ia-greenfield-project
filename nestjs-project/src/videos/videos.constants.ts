export const VIDEO_PROCESSING_QUEUE = 'video-processing' as const;
export const PROCESS_VIDEO_JOB = 'process-video' as const;

export const PROCESS_VIDEO_JOB_OPTIONS = {
  attempts: 3,
  backoff: { type: 'exponential', delay: 5000 },
  removeOnComplete: true,
  // The reason is kept on the video row; keeping failed jobs would block a
  // republication with the same job id.
  removeOnFail: true,
} as const;

/** 10 GiB */
export const MAX_VIDEO_SIZE_BYTES = 10 * 1024 * 1024 * 1024;

export const VIDEO_THROTTLE = {
  default: { limit: 300, ttl: 60000 },
} as const;

export const PUBLIC_ID_BYTES = 8;
export const PUBLIC_ID_MAX_ATTEMPTS = 5;
export const MAX_PART_URLS_PER_REQUEST = 100;
export const MAX_UPLOAD_PARTS = 10_000;
export const MAX_ERROR_REASON_LENGTH = 500;
