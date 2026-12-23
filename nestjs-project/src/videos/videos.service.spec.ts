import { Test } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import { VideoNotFoundException } from '../common/exceptions/domain.exception';
import videoConfig from '../config/video.config';
import { StorageService } from '../storage/storage.service';
import { Video, VideoStatus } from './entities/video.entity';
import { VideosService } from './videos.service';

describe('VideosService', () => {
  const videos = { findOne: jest.fn() };
  const storage = { presignPublicGet: jest.fn() };
  let service: VideosService;

  const readyVideo = (title: string): Partial<Video> => ({
    title,
    original_filename: 'original.mp4',
    storage_key: 'videos/id/source',
    status: VideoStatus.READY,
  });

  const disposition = (): string => {
    const [, options] = storage.presignPublicGet.mock.calls[0] as [
      string,
      { contentDisposition: string },
    ];
    return options.contentDisposition;
  };

  beforeAll(async () => {
    const module = await Test.createTestingModule({
      providers: [
        VideosService,
        { provide: getRepositoryToken(Video), useValue: videos },
        { provide: StorageService, useValue: storage },
        {
          provide: videoConfig.KEY,
          useValue: { mediaUrlExpirationSeconds: 60 },
        },
      ],
    }).compile();
    service = module.get(VideosService);
  });

  beforeEach(() => jest.resetAllMocks());

  it('reports a video that is not ready as not found', async () => {
    videos.findOne.mockResolvedValue(null);

    await expect(service.getStreamUrl('abc12345678')).rejects.toThrow(
      VideoNotFoundException,
    );
    expect(videos.findOne).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { public_id: 'abc12345678', status: VideoStatus.READY },
      }),
    );
    expect(storage.presignPublicGet).not.toHaveBeenCalled();
  });

  it('names the download after the title with the original extension', async () => {
    videos.findOne.mockResolvedValue(readyVideo('My trip'));

    await service.getDownloadUrl('abc12345678');

    expect(disposition()).toBe(
      `attachment; filename="My trip.mp4"; filename*=UTF-8''My%20trip.mp4`,
    );
  });

  it('keeps non-ASCII titles and neutralizes unsafe characters', async () => {
    videos.findOne.mockResolvedValue(readyVideo(`Férias "2026"/(1).mp4`));

    await service.getDownloadUrl('abc12345678');

    expect(disposition()).toBe(
      'attachment; filename="F_rias _2026__(1).mp4"; ' +
        `filename*=UTF-8''F%C3%A9rias%20%222026%22_%281%29.mp4`,
    );
  });
});
