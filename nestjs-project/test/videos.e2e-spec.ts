import { randomBytes } from 'node:crypto';
import { getQueueToken } from '@nestjs/bullmq';
import { ThrottlerStorage, ThrottlerStorageService } from '@nestjs/throttler';
import { Queue } from 'bullmq';
import request from 'supertest';
import { DataSource } from 'typeorm';
import { StorageService } from '../src/storage/storage.service';
import { cleanAllTables } from '../src/test/create-test-data-source';
import { Video } from '../src/videos/entities/video.entity';
import { videoThumbnailKey } from '../src/videos/video-keys';
import { VideoLifecycleService } from '../src/videos/video-lifecycle.service';
import { VIDEO_PROCESSING_QUEUE } from '../src/videos/videos.constants';
import { createE2eApp, signIn, type E2eApp } from './support/e2e-app';

const MIB = 1024 * 1024;
const TEN_GIB = 10 * 1024 * MIB;

interface UploadInitiated {
  public_id: string;
  status: string;
  upload: { part_size: number; part_count: number };
}

describe('Videos (e2e)', () => {
  let context: E2eApp;
  let dataSource: DataSource;
  let queue: Queue;
  let owner: string;
  let stranger: string;

  const server = () => context.app.getHttpServer();
  const bearer = (token: string) => ({ Authorization: `Bearer ${token}` });

  beforeAll(async () => {
    context = await createE2eApp();
    dataSource = context.module.get(DataSource);
    queue = context.module.get<Queue>(getQueueToken(VIDEO_PROCESSING_QUEUE), {
      strict: false,
    });
  });

  afterAll(async () => {
    await cleanAllTables(dataSource);
    await queue.obliterate({ force: true });
    await context.app.close();
  });

  beforeEach(async () => {
    await cleanAllTables(dataSource);
    await queue.obliterate({ force: true });
    context.module
      .get<ThrottlerStorageService>(ThrottlerStorage)
      .storage.clear();
    owner = await signIn(context, 'owner@example.com');
    stranger = await signIn(context, 'stranger@example.com');
  });

  async function startUpload(
    sizeBytes: number,
    filename = 'clip.mp4',
  ): Promise<UploadInitiated> {
    const response = await request(server())
      .post('/videos')
      .set(bearer(owner))
      .send({ filename, content_type: 'video/mp4', size_bytes: sizeBytes })
      .expect(201);
    return response.body as UploadInitiated;
  }

  /** Sends the file straight to the storage, as a browser would. */
  async function uploadParts(
    { public_id, upload }: UploadInitiated,
    content: Buffer,
    partNumbers: number[],
  ): Promise<void> {
    const response = await request(server())
      .post(`/videos/${public_id}/upload/part-urls`)
      .set(bearer(owner))
      .send({ part_numbers: partNumbers })
      .expect(200);
    const { parts } = response.body as {
      parts: { part_number: number; url: string }[];
    };
    for (const { part_number, url } of parts) {
      const start = (part_number - 1) * upload.part_size;
      const stored = await fetch(url, {
        method: 'PUT',
        body: new Uint8Array(content.subarray(start, start + upload.part_size)),
      });
      expect(stored.status).toBe(200);
    }
  }

  const complete = (publicId: string, token = owner) =>
    request(server())
      .post(`/videos/${publicId}/upload/completion`)
      .set(bearer(token));

  describe('POST /videos', () => {
    it('pre-registers a draft for a 10 GiB upload', async () => {
      const upload = await startUpload(TEN_GIB);

      expect(upload.status).toBe('draft');
      expect(upload.public_id).toMatch(/^[A-Za-z0-9_-]{11}$/);
      expect(upload.upload).toEqual({
        part_size: 5 * MIB,
        part_count: 2048,
      });
      const video = await dataSource
        .getRepository(Video)
        .findOneByOrFail({ public_id: upload.public_id });
      expect(video.title).toBe('clip');
    });

    it.each([
      ['a file above 10 GiB', { size_bytes: TEN_GIB + 1 }],
      ['a non-video type', { content_type: 'application/pdf' }],
      ['an unknown field', { status: 'ready' }],
    ])('rejects %s', async (_case, override) => {
      const response = await request(server())
        .post('/videos')
        .set(bearer(owner))
        .send({
          filename: 'clip.mp4',
          content_type: 'video/mp4',
          size_bytes: 1024,
          ...override,
        })
        .expect(400);

      expect(response.body).toMatchObject({ error: 'VALIDATION_ERROR' });
    });

    it('requires authentication', async () => {
      await request(server()).post('/videos').send({}).expect(401);
    });
  });

  describe('multipart upload', () => {
    const content = randomBytes(6 * MIB);

    it('uploads, resumes and completes, queueing the video once', async () => {
      const upload = await startUpload(content.length);
      await uploadParts(upload, content, [1]);

      const listed = await request(server())
        .get(`/videos/${upload.public_id}/upload/parts`)
        .set(bearer(owner))
        .expect(200);
      expect(listed.body).toEqual({
        parts: [{ part_number: 1, size_bytes: 5 * MIB }],
      });

      const early = await complete(upload.public_id).expect(422);
      expect(early.body).toMatchObject({ error: 'UPLOAD_SIZE_MISMATCH' });

      await uploadParts(upload, content, [2]);
      const done = await complete(upload.public_id).expect(202);
      expect(done.body).toEqual({
        public_id: upload.public_id,
        status: 'processing',
      });
      await complete(upload.public_id).expect(202);
      expect(await queue.getWaitingCount()).toBe(1);

      await request(server())
        .get(`/videos/${upload.public_id}/upload/parts`)
        .set(bearer(owner))
        .expect(409);
    });

    it('hides the video from other users', async () => {
      const upload = await startUpload(content.length);
      const path = `/videos/${upload.public_id}`;

      await request(server())
        .post(`${path}/upload/part-urls`)
        .set(bearer(stranger))
        .send({ part_numbers: [1] })
        .expect(404);
      await complete(upload.public_id, stranger).expect(404);
      await request(server())
        .get(`${path}/status`)
        .set(bearer(stranger))
        .expect(404);
    });

    it('rejects a part number outside the upload', async () => {
      const upload = await startUpload(content.length);

      const response = await request(server())
        .post(`/videos/${upload.public_id}/upload/part-urls`)
        .set(bearer(owner))
        .send({ part_numbers: [3] })
        .expect(400);

      expect(response.body).toMatchObject({ error: 'INVALID_PART_NUMBER' });
    });
  });

  describe('playback', () => {
    const content = randomBytes(2048);

    /** Uploads through the API and stands in for the worker. */
    async function publish(): Promise<string> {
      const upload = await startUpload(content.length, 'Férias.mp4');
      await uploadParts(upload, content, [1]);
      await complete(upload.public_id).expect(202);

      const { id } = await dataSource
        .getRepository(Video)
        .findOneByOrFail({ public_id: upload.public_id });
      const thumbnailKey = videoThumbnailKey(id);
      await context.module
        .get(StorageService, { strict: false })
        .putObject(thumbnailKey, Buffer.from('jpeg'), 'image/jpeg');
      await context.module
        .get(VideoLifecycleService, { strict: false })
        .markReady(id, {
          duration_seconds: 2,
          metadata: {
            width: 320,
            height: 240,
            video_codec: 'h264',
            audio_codec: null,
            format_name: 'mp4',
            bit_rate: 1000,
          },
          thumbnail_key: thumbnailKey,
        });
      return upload.public_id;
    }

    const redirectTarget = async (path: string): Promise<string> => {
      const response = await request(server()).get(path).expect(302);
      return response.headers.location;
    };

    it('does not expose a video that is not ready', async () => {
      const upload = await startUpload(content.length);
      const path = `/videos/${upload.public_id}`;

      for (const suffix of ['', '/stream', '/download', '/thumbnail']) {
        const response = await request(server())
          .get(`${path}${suffix}`)
          .expect(404);
        expect(response.body).toMatchObject({ error: 'VIDEO_NOT_FOUND' });
      }
      const status = await request(server())
        .get(`${path}/status`)
        .set(bearer(owner))
        .expect(200);
      expect(status.body).toEqual({
        public_id: upload.public_id,
        status: 'draft',
        error_reason: null,
      });
    });

    it('publishes the data of a ready video anonymously', async () => {
      const publicId = await publish();

      const response = await request(server())
        .get(`/videos/${publicId}`)
        .expect(200);

      expect(response.body).toMatchObject({
        public_id: publicId,
        title: 'Férias',
        status: 'ready',
        duration_seconds: 2,
        width: 320,
        height: 240,
        size_bytes: content.length,
        channel: { nickname: 'owner' },
        thumbnail_url: `/videos/${publicId}/thumbnail`,
        stream_url: `/videos/${publicId}/stream`,
        download_url: `/videos/${publicId}/download`,
      });
      expect(response.body).not.toHaveProperty('id');
    });

    it('streams byte ranges from the storage', async () => {
      const publicId = await publish();

      const url = await redirectTarget(`/videos/${publicId}/stream`);
      const range = await fetch(url, { headers: { Range: 'bytes=100-199' } });

      expect(range.status).toBe(206);
      expect(
        Buffer.from(await range.arrayBuffer()).equals(
          content.subarray(100, 200),
        ),
      ).toBe(true);
    });

    it('downloads the file as an attachment named after the title', async () => {
      const publicId = await publish();

      const url = await redirectTarget(`/videos/${publicId}/download`);
      const file = await fetch(url);

      expect(file.headers.get('content-disposition')).toBe(
        `attachment; filename="F_rias.mp4"; filename*=UTF-8''F%C3%A9rias.mp4`,
      );
      expect(Buffer.from(await file.arrayBuffer()).equals(content)).toBe(true);
    });

    it('serves the thumbnail', async () => {
      const publicId = await publish();

      const url = await redirectTarget(`/videos/${publicId}/thumbnail`);
      const thumbnail = await fetch(url);

      expect(thumbnail.headers.get('content-type')).toBe('image/jpeg');
    });
  });
});
