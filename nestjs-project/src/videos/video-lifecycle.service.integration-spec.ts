import { DataSource, Repository } from 'typeorm';
import { RefreshToken } from '../auth/entities/refresh-token.entity';
import { VerificationToken } from '../auth/entities/verification-token.entity';
import { Channel } from '../channels/entities/channel.entity';
import {
  cleanAllTables,
  createTestDataSource,
} from '../test/create-test-data-source';
import { User } from '../users/entities/user.entity';
import { Video, VideoStatus } from './entities/video.entity';
import { VideoLifecycleService } from './video-lifecycle.service';

const ALL_ENTITIES = [User, Channel, Video, RefreshToken, VerificationToken];

const RESULT = {
  duration_seconds: 2,
  metadata: {
    width: 320,
    height: 240,
    video_codec: 'h264',
    audio_codec: null,
    format_name: 'mp4',
    bit_rate: 1000,
  },
  thumbnail_key: 'videos/x/thumbnail.jpg',
};

describe('VideoLifecycleService (integration)', () => {
  let dataSource: DataSource;
  let videos: Repository<Video>;
  let service: VideoLifecycleService;
  let videoId: string;

  beforeAll(async () => {
    dataSource = createTestDataSource(ALL_ENTITIES);
    await dataSource.initialize();
    videos = dataSource.getRepository(Video);
    service = new VideoLifecycleService(videos);
  });

  afterAll(async () => {
    await cleanAllTables(dataSource);
    await dataSource.destroy();
  });

  beforeEach(async () => {
    await cleanAllTables(dataSource);
    const user = await dataSource.getRepository(User).save({
      email: 'lifecycle@example.com',
      password: 'hashed',
    });
    const channel = await dataSource.getRepository(Channel).save({
      name: 'lifecycle',
      nickname: 'lifecycle',
      user_id: user.id,
    });
    const video = await videos.save({
      public_id: 'lifecycle01',
      channel_id: channel.id,
      title: 'Lifecycle',
      original_filename: 'a.mp4',
      content_type: 'video/mp4',
      size_bytes: 1,
      storage_key: 'videos/x/source',
      upload_id: 'upload-1',
    });
    videoId = video.id;
  });

  const load = () => videos.findOneByOrFail({ id: videoId });

  it('moves a draft to processing and drops the upload id', async () => {
    expect(await service.startProcessing(videoId)).toBe(true);

    const video = await load();
    expect(video.status).toBe(VideoStatus.PROCESSING);
    expect(video.upload_id).toBeNull();
  });

  it('stores the processing result when marking ready', async () => {
    await service.startProcessing(videoId);

    expect(await service.markReady(videoId, RESULT)).toBe(true);

    const video = await load();
    expect(video.status).toBe(VideoStatus.READY);
    expect(video.duration_seconds).toBe(2);
    expect(video.metadata).toEqual(RESULT.metadata);
    expect(video.thumbnail_key).toBe(RESULT.thumbnail_key);
  });

  it('stores a truncated reason when marking error', async () => {
    await service.startProcessing(videoId);

    expect(await service.markError(videoId, 'x'.repeat(600))).toBe(true);

    const video = await load();
    expect(video.status).toBe(VideoStatus.ERROR);
    expect(video.error_reason).toHaveLength(500);
  });

  it('does not finish a video that is still a draft', async () => {
    expect(await service.markReady(videoId, RESULT)).toBe(false);
    expect(await service.markError(videoId, 'reason')).toBe(false);
    expect((await load()).status).toBe(VideoStatus.DRAFT);
  });

  it('never moves a ready video back', async () => {
    await service.startProcessing(videoId);
    await service.markReady(videoId, RESULT);

    expect(await service.markReady(videoId, RESULT)).toBe(false);
    expect(await service.markError(videoId, 'late failure')).toBe(false);
    expect(await service.startProcessing(videoId)).toBe(false);
    expect((await load()).status).toBe(VideoStatus.READY);
  });
});
