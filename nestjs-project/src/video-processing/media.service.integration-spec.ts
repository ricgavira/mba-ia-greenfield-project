import { randomUUID } from 'node:crypto';
import storageConfig from '../config/storage.config';
import { StorageService } from '../storage/storage.service';
import {
  generateSampleAudio,
  generateSampleVideo,
} from '../test/generate-media';
import { InvalidMediaError, MediaService } from './media.service';

describe('MediaService (integration)', () => {
  const media = new MediaService();
  const keys: string[] = [];
  let storage: StorageService;

  /** Stores the content and returns the URL the worker would read. */
  async function sourceUrl(content: Buffer): Promise<string> {
    const key = `spec/${randomUUID()}/source`;
    keys.push(key);
    await storage.putObject(key, content, 'video/mp4');
    return storage.presignInternalGet(key, 120);
  }

  beforeAll(async () => {
    storage = new StorageService(storageConfig());
    await storage.onModuleInit();
  });

  afterAll(async () => {
    await Promise.all(keys.map((key) => storage.deleteObject(key)));
  });

  it('reads duration and streams of a video', async () => {
    const info = await media.probe(
      await sourceUrl(await generateSampleVideo()),
    );

    expect(info.duration_seconds).toBeCloseTo(2, 1);
    expect(info.metadata).toMatchObject({
      width: 320,
      height: 240,
      video_codec: 'h264',
      audio_codec: null,
    });
    expect(info.metadata.format_name).toContain('mp4');
    expect(info.metadata.bit_rate).toBeGreaterThan(0);
  });

  it('extracts a JPEG frame', async () => {
    const url = await sourceUrl(await generateSampleVideo());

    const frame = await media.extractFrame(url, 0.2, 0);

    expect(frame.subarray(0, 2)).toEqual(Buffer.from([0xff, 0xd8]));
  });

  it.each([
    ['plain text', () => Promise.resolve(Buffer.from('not a video\n'))],
    ['audio without video', generateSampleAudio],
    [
      'a playlist that points elsewhere',
      () =>
        Promise.resolve(
          Buffer.from(
            '#EXTM3U\n#EXT-X-TARGETDURATION:10\n#EXTINF:10,\nfile:///etc/passwd\n#EXT-X-ENDLIST\n',
          ),
        ),
    ],
  ])('reports %s as invalid media', async (_case, content) => {
    const url = await sourceUrl(await content());

    await expect(media.probe(url)).rejects.toThrow(InvalidMediaError);
  });

  it('does not leak the source URL when the source is unreachable', async () => {
    const url = 'http://minio:9000/missing-bucket/x?X-Amz-Signature=secret';

    const error = await media.probe(url).catch((err: Error) => err);

    expect(error).toBeInstanceOf(Error);
    expect(error).not.toBeInstanceOf(InvalidMediaError);
    expect((error as Error).message).not.toContain('secret');
  });
});
