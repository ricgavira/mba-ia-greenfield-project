import { extname } from 'node:path';

/**
 * `Content-Disposition` that downloads the file under the video title, with an
 * ASCII fallback and the UTF-8 form of RFC 6266.
 */
export function attachmentDisposition(
  title: string,
  originalFilename: string,
): string {
  const extension = extname(originalFilename);
  const base = title.toLowerCase().endsWith(extension.toLowerCase())
    ? title.slice(0, title.length - extension.length)
    : title;
  // Path separators and control characters are not valid in a file name.
  const filename = `${base}${extension}`.replace(/[\p{Cc}/\\]/gu, '_');
  const ascii = filename.replace(/[^\x20-\x7e]|"/g, '_');
  const encoded = encodeURIComponent(filename).replace(
    /['()*]/g,
    (char) => `%${char.charCodeAt(0).toString(16).toUpperCase()}`,
  );
  return `attachment; filename="${ascii}"; filename*=UTF-8''${encoded}`;
}
