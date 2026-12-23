import { randomBytes, randomUUID } from 'node:crypto';
import storageConfig from '../config/storage.config';
import {
  MultipartPartTooSmallError,
  MultipartUploadNotFoundError,
  StorageService,
} from './storage.service';

const FIVE_MIB = 5 * 1024 * 1024;

describe('StorageService (integration)', () => {
  const prefix = `spec/${randomUUID()}`;
  const keys: string[] = [];
  let storage: StorageService;

  const newKey = (name: string): string => {
    const key = `${prefix}/${name}`;
    keys.push(key);
    return key;
  };

  beforeAll(async () => {
    storage = new StorageService(storageConfig());
    await storage.onModuleInit();
  });

  afterAll(async () => {
    await Promise.all(keys.map((key) => storage.deleteObject(key)));
  });

  it('uploads two parts through presigned URLs and completes the object', async () => {
    const key = newKey('video.bin');
    const content = randomBytes(FIVE_MIB + 1024);
    const uploadId = await storage.createMultipartUpload(key, 'video/mp4');

    for (const [index, chunk] of [
      content.subarray(0, FIVE_MIB),
      content.subarray(FIVE_MIB),
    ].entries()) {
      const url = await storage.presignUploadPart(key, uploadId, index + 1, 60);
      const response = await fetch(url, {
        method: 'PUT',
        body: new Uint8Array(chunk),
      });
      expect(response.status).toBe(200);
    }

    const parts = await storage.listParts(key, uploadId);
    expect(parts.map((part) => [part.partNumber, part.sizeBytes])).toEqual([
      [1, FIVE_MIB],
      [2, 1024],
    ]);

    await storage.completeMultipartUpload(key, uploadId, parts);

    expect(await storage.getObjectSize(key)).toBe(content.length);
    const download = await fetch(await storage.presignInternalGet(key, 60));
    expect(Buffer.from(await download.arrayBuffer()).equals(content)).toBe(
      true,
    );
  });

  it('serves byte ranges and the requested content disposition', async () => {
    const key = newKey('range.bin');
    const content = randomBytes(1000);
    await storage.putObject(key, content, 'video/mp4');

    const url = await storage.presignPublicGet(key, {
      expiresInSeconds: 60,
      contentDisposition: 'attachment; filename="clip.mp4"',
    });
    const response = await fetch(url, { headers: { Range: 'bytes=0-99' } });

    expect(response.status).toBe(206);
    expect(response.headers.get('content-range')).toBe('bytes 0-99/1000');
    expect(response.headers.get('content-disposition')).toBe(
      'attachment; filename="clip.mp4"',
    );
    expect((await response.arrayBuffer()).byteLength).toBe(100);
  });

  it('rejects a completion whose non-final part is below 5 MiB', async () => {
    const key = newKey('small-parts.bin');
    const uploadId = await storage.createMultipartUpload(key, 'video/mp4');
    for (const partNumber of [1, 2]) {
      const url = await storage.presignUploadPart(
        key,
        uploadId,
        partNumber,
        60,
      );
      await fetch(url, { method: 'PUT', body: new Uint8Array(1024) });
    }
    const parts = await storage.listParts(key, uploadId);

    await expect(
      storage.completeMultipartUpload(key, uploadId, parts),
    ).rejects.toBeInstanceOf(MultipartPartTooSmallError);
  });

  it('reports a missing object as null', async () => {
    expect(await storage.getObjectSize(`${prefix}/missing`)).toBeNull();
  });

  it('reports an unknown multipart upload', async () => {
    await expect(
      storage.listParts(`${prefix}/none`, 'unknown-upload-id'),
    ).rejects.toBeInstanceOf(MultipartUploadNotFoundError);
  });
});
