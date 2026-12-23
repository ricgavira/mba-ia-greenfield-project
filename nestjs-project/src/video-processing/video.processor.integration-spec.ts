import { randomUUID } from 'node:crypto';
import { Job, UnrecoverableError } from 'bullmq';
import { DataSource, Repository } from 'typeorm';
import { RefreshToken } from '../auth/entities/refresh-token.entity';
import { VerificationToken } from '../auth/entities/verification-token.entity';
import { Channel } from '../channels/entities/channel.entity';
import queueConfig from '../config/queue.config';
import storageConfig from '../config/storage.config';
import { StorageService } from '../storage/storage.service';
import {
  cleanAllTables,
  createTestDataSource,
} from '../test/create-test-data-source';
import { generateSampleVideo } from '../test/generate-media';
import { User } from '../users/entities/user.entity';
import { Video, VideoStatus } from '../videos/entities/video.entity';
import { videoSourceKey, videoThumbnailKey } from '../videos/video-keys';
import { VideoLifecycleService } from '../videos/video-lifecycle.service';
import type { ProcessVideoJobData } from '../videos/video-processing.producer';
import { MediaService } from './media.service';
import { VideoProcessor } from './video.processor';

const ALL_ENTITIES = [User, Channel, Video, RefreshToken, VerificationToken];

describe('VideoProcessor (integration)', () => {
  let dataSource: DataSource;
  let videos: Repository<Video>;
  let storage: StorageService;
  let processor: VideoProcessor;
  let channelId: string;
  const keys: string[] = [];

  beforeAll(async () => {
    dataSource = createTestDataSource(ALL_ENTITIES);
    await dataSource.initialize();
    videos = dataSource.getRepository(Video);
    storage = new StorageService(storageConfig());
    await storage.onModuleInit();
    processor = new VideoProcessor(
      videos,
      storage,
      new MediaService(),
      new VideoLifecycleService(videos),
      queueConfig(),
    );
  });

  afterAll(async () => {
    await Promise.all(keys.map((key) => storage.deleteObject(key)));
    await cleanAllTables(dataSource);
    await dataSource.destroy();
  });

  beforeEach(async () => {
    await cleanAllTables(dataSource);
    const user = await dataSource.getRepository(User).save({
      email: 'processor@example.com',
      password: 'hashed',
    });
    const channel = await dataSource.getRepository(Channel).save({
      name: 'processor',
      nickname: 'processor',
      user_id: user.id,
    });
    channelId = channel.id;
  });

  async function processingVideo(content: Buffer): Promise<Video> {
    const id = randomUUID();
    const storageKey = videoSourceKey(id);
    keys.push(storageKey, videoThumbnailKey(id));
    await storage.putObject(storageKey, content, 'video/mp4');
    return videos.save({
      id,
      public_id: id.slice(0, 11),
      channel_id: channelId,
      title: 'Sample',
      original_filename: 'sample.mp4',
      content_type: 'video/mp4',
      size_bytes: content.length,
      storage_key: storageKey,
      status: VideoStatus.PROCESSING,
    });
  }

  const jobFor = (video: Video): Job<ProcessVideoJobData> =>
    ({
      data: { videoId: video.id },
      attemptsMade: 1,
      opts: { attempts: 3 },
    }) as Job<ProcessVideoJobData>;

  it('fills duration, metadata and thumbnail and marks the video ready', async () => {
    const video = await processingVideo(await generateSampleVideo());

    await processor.process(jobFor(video));

    const processed = await videos.findOneByOrFail({ id: video.id });
    expect(processed.status).toBe(VideoStatus.READY);
    expect(processed.duration_seconds).toBeCloseTo(2, 1);
    expect(processed.metadata).toMatchObject({ width: 320, height: 240 });
    expect(processed.thumbnail_key).toBe(videoThumbnailKey(video.id));
    expect(
      await storage.getObjectSize(processed.thumbnail_key!),
    ).toBeGreaterThan(0);
  });

  it('ends in error when the file is not a video', async () => {
    const video = await processingVideo(Buffer.from('just text\n'));

    const failure = await processor
      .process(jobFor(video))
      .catch((err: Error) => err);
    expect(failure).toBeInstanceOf(UnrecoverableError);
    await processor.onFailed(jobFor(video), failure as Error);

    const processed = await videos.findOneByOrFail({ id: video.id });
    expect(processed.status).toBe(VideoStatus.ERROR);
    expect(processed.error_reason).toBe('The file is not a readable video');
  });
});
