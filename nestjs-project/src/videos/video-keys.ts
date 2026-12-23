/** Object storage keys of a video. */
export const videoSourceKey = (videoId: string): string =>
  `videos/${videoId}/source`;

export const videoThumbnailKey = (videoId: string): string =>
  `videos/${videoId}/thumbnail.jpg`;
