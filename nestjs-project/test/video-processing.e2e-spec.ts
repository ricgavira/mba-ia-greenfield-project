import { setTimeout as sleep } from 'node:timers/promises';
import { getQueueToken } from '@nestjs/bullmq';
import { Test, TestingModule } from '@nestjs/testing';
import { Queue } from 'bullmq';
import request from 'supertest';
import { DataSource } from 'typeorm';
import { cleanAllTables } from '../src/test/create-test-data-source';
import { generateSampleVideo } from '../src/test/generate-media';
import { VIDEO_PROCESSING_QUEUE } from '../src/videos/videos.constants';
import { WorkerModule } from '../src/worker.module';
import { createE2eApp, signIn, type E2eApp } from './support/e2e-app';

/** Full lifecycle with the real queue, worker, storage and database. */
describe('Video processing (e2e)', () => {
  let context: E2eApp;
  let worker: TestingModule;
  let dataSource: DataSource;
  let token: string;

  const server = () => context.app.getHttpServer();
  const bearer = () => ({ Authorization: `Bearer ${token}` });

  beforeAll(async () => {
    context = await createE2eApp();
    dataSource = context.module.get(DataSource);
    await cleanAllTables(dataSource);
    await context.module
      .get<Queue>(getQueueToken(VIDEO_PROCESSING_QUEUE), { strict: false })
      .obliterate({ force: true });

    worker = await Test.createTestingModule({
      imports: [WorkerModule],
    }).compile();
    await worker.init();

    token = await signIn(context, 'creator@example.com');
  });

  afterAll(async () => {
    await worker.close();
    await cleanAllTables(dataSource);
    await context.app.close();
  });

  /** Uploads a file the way a client does: API for URLs, storage for bytes. */
  async function upload(content: Buffer): Promise<string> {
    const started = await request(server())
      .post('/videos')
      .set(bearer())
      .send({
        filename: 'sample.mp4',
        content_type: 'video/mp4',
        size_bytes: content.length,
      })
      .expect(201);
    const { public_id } = started.body as { public_id: string };

    const urls = await request(server())
      .post(`/videos/${public_id}/upload/part-urls`)
      .set(bearer())
      .send({ part_numbers: [1] })
      .expect(200);
    const [{ url }] = (urls.body as { parts: { url: string }[] }).parts;
    const stored = await fetch(url, {
      method: 'PUT',
      body: new Uint8Array(content),
    });
    expect(stored.status).toBe(200);

    await request(server())
      .post(`/videos/${public_id}/upload/completion`)
      .set(bearer())
      .expect(202);
    return public_id;
  }

  async function waitForFinalStatus(
    publicId: string,
  ): Promise<{ status: string; error_reason: string | null }> {
    for (let attempt = 0; attempt < 120; attempt++) {
      const response = await request(server())
        .get(`/videos/${publicId}/status`)
        .set(bearer())
        .expect(200);
      const body = response.body as {
        status: string;
        error_reason: string | null;
      };
      if (body.status !== 'processing') return body;
      await sleep(500);
    }
    throw new Error(`Video ${publicId} is still processing`);
  }

  const followRedirect = async (path: string): Promise<Response> => {
    const response = await request(server()).get(path).expect(302);
    return fetch(response.headers.location);
  };

  it('processes an upload until it can be watched and downloaded', async () => {
    const content = await generateSampleVideo();

    const publicId = await upload(content);
    expect((await waitForFinalStatus(publicId)).status).toBe('ready');

    const details = await request(server())
      .get(`/videos/${publicId}`)
      .expect(200);
    expect(details.body).toMatchObject({
      width: 320,
      height: 240,
      title: 'sample',
    });
    expect(
      (details.body as { duration_seconds: number }).duration_seconds,
    ).toBeCloseTo(2, 1);

    for (const path of ['stream', 'download']) {
      const file = await followRedirect(`/videos/${publicId}/${path}`);
      expect(Buffer.from(await file.arrayBuffer()).equals(content)).toBe(true);
    }
    const thumbnail = await followRedirect(`/videos/${publicId}/thumbnail`);
    expect(Buffer.from(await thumbnail.arrayBuffer()).subarray(0, 2)).toEqual(
      Buffer.from([0xff, 0xd8]),
    );
  });

  it('ends in error when the uploaded file is not a video', async () => {
    const publicId = await upload(Buffer.from('this is not a video\n'));

    expect(await waitForFinalStatus(publicId)).toEqual({
      public_id: publicId,
      status: 'error',
      error_reason: 'The file is not a readable video',
    });
    await request(server()).get(`/videos/${publicId}`).expect(404);
  });
});
