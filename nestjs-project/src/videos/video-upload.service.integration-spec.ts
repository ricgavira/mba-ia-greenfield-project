import { DataSource } from 'typeorm';
import { RefreshToken } from '../auth/entities/refresh-token.entity';
import { VerificationToken } from '../auth/entities/verification-token.entity';
import { ChannelsService } from '../channels/channels.service';
import { Channel } from '../channels/entities/channel.entity';
import storageConfig from '../config/storage.config';
import videoConfig from '../config/video.config';
import { StorageService } from '../storage/storage.service';
import {
  cleanAllTables,
  createTestDataSource,
} from '../test/create-test-data-source';
import { User } from '../users/entities/user.entity';
import { Video, VideoStatus } from './entities/video.entity';
import { VideoUploadService } from './video-upload.service';
import { VideoLifecycleService } from './video-lifecycle.service';
import type { VideoProcessingProducer } from './video-processing.producer';

const ALL_ENTITIES = [User, Channel, Video, RefreshToken, VerificationToken];

describe('VideoUploadService (integration)', () => {
  let dataSource: DataSource;
  let service: VideoUploadService;
  let storage: StorageService;
  let userId: string;

  beforeAll(async () => {
    dataSource = createTestDataSource(ALL_ENTITIES);
    await dataSource.initialize();
    storage = new StorageService(storageConfig());
    await storage.onModuleInit();
    const videos = dataSource.getRepository(Video);
    service = new VideoUploadService(
      videos,
      new ChannelsService(dataSource),
      storage,
      new VideoLifecycleService(videos),
      // The producer has its own test against Redis.
      { enqueue: jest.fn() } as unknown as VideoProcessingProducer,
      videoConfig(),
    );
  });

  afterAll(async () => {
    await cleanAllTables(dataSource);
    await dataSource.destroy();
  });

  beforeEach(async () => {
    await cleanAllTables(dataSource);
    const user = await dataSource.getRepository(User).save({
      email: 'uploader@example.com',
      password: 'hashed',
    });
    userId = user.id;
    await new ChannelsService(dataSource).createChannel(userId, user.email);
  });

  it('creates a draft row and a real multipart upload', async () => {
    const result = await service.initiate(userId, {
      filename: 'clip.mp4',
      content_type: 'video/mp4',
      size_bytes: 1024,
    });

    const video = await dataSource
      .getRepository(Video)
      .findOneByOrFail({ public_id: result.public_id });
    expect(video.status).toBe(VideoStatus.DRAFT);
    expect(video.storage_key).toBe(`videos/${video.id}/source`);
    await expect(
      storage.listParts(video.storage_key, video.upload_id!),
    ).resolves.toEqual([]);
  });
});
