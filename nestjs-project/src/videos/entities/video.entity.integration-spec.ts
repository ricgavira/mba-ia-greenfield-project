import { DataSource, Repository } from 'typeorm';
import { RefreshToken } from '../../auth/entities/refresh-token.entity';
import { VerificationToken } from '../../auth/entities/verification-token.entity';
import { Channel } from '../../channels/entities/channel.entity';
import {
  cleanAllTables,
  createTestDataSource,
} from '../../test/create-test-data-source';
import { User } from '../../users/entities/user.entity';
import { Video, VideoStatus } from './video.entity';

const ALL_ENTITIES = [User, Channel, Video, RefreshToken, VerificationToken];
const TEN_GIB = 10 * 1024 * 1024 * 1024;

describe('Video entity (integration)', () => {
  let dataSource: DataSource;
  let videoRepository: Repository<Video>;
  let channel: Channel;

  beforeAll(async () => {
    dataSource = createTestDataSource(ALL_ENTITIES);
    await dataSource.initialize();
    videoRepository = dataSource.getRepository(Video);
  });

  afterAll(async () => {
    await cleanAllTables(dataSource);
    await dataSource.destroy();
  });

  beforeEach(async () => {
    await cleanAllTables(dataSource);
    const user = await dataSource.getRepository(User).save({
      email: 'video_owner@example.com',
      password: 'hashed',
    });
    channel = await dataSource.getRepository(Channel).save({
      name: 'video owner',
      nickname: 'video_owner',
      user_id: user.id,
    });
  });

  const newVideo = (overrides: Partial<Video> = {}): Video =>
    videoRepository.create({
      public_id: 'abc12345678',
      channel_id: channel.id,
      title: 'My video',
      original_filename: 'my-video.mp4',
      content_type: 'video/mp4',
      size_bytes: 1024,
      storage_key: 'videos/x/source',
      ...overrides,
    });

  it('starts as a draft with processing fields empty', async () => {
    const { id } = await videoRepository.save(newVideo());

    const saved = await videoRepository.findOneByOrFail({ id });

    expect(saved.status).toBe(VideoStatus.DRAFT);
    expect(saved.thumbnail_key).toBeNull();
    expect(saved.duration_seconds).toBeNull();
    expect(saved.metadata).toBeNull();
    expect(saved.error_reason).toBeNull();
    expect(saved.created_at).toBeInstanceOf(Date);
  });

  it('reads a 10 GiB size back as a number', async () => {
    const { id } = await videoRepository.save(
      newVideo({ size_bytes: TEN_GIB }),
    );

    const saved = await videoRepository.findOneByOrFail({ id });

    expect(saved.size_bytes).toBe(TEN_GIB);
  });

  it('rejects a repeated public_id', async () => {
    await videoRepository.save(newVideo());

    await expect(videoRepository.save(newVideo())).rejects.toThrow(
      /duplicate key/,
    );
  });

  it('requires an existing channel', async () => {
    await expect(
      videoRepository.save(
        newVideo({ channel_id: '00000000-0000-0000-0000-000000000000' }),
      ),
    ).rejects.toThrow(/foreign key/);
  });

  it('is listed by its channel', async () => {
    await videoRepository.save(newVideo());

    const loaded = await dataSource.getRepository(Channel).findOneOrFail({
      where: { id: channel.id },
      relations: ['videos'],
    });

    expect(loaded.videos.map((video) => video.title)).toEqual(['My video']);
  });
});
