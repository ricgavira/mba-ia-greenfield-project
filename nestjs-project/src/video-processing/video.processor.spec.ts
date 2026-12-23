import { Test } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import { Job, UnrecoverableError } from 'bullmq';
import queueConfig from '../config/queue.config';
import { StorageService } from '../storage/storage.service';
import { Video, VideoStatus } from '../videos/entities/video.entity';
import { VideoLifecycleService } from '../videos/video-lifecycle.service';
import type { ProcessVideoJobData } from '../videos/video-processing.producer';
import { InvalidMediaError, MediaService } from './media.service';
import { VideoProcessor } from './video.processor';

describe('VideoProcessor', () => {
  const videos = { findOneBy: jest.fn() };
  const storage = {
    getObjectSize: jest.fn(),
    presignInternalGet: jest.fn(),
    putObject: jest.fn(),
  };
  const media = { probe: jest.fn(), extractFrame: jest.fn() };
  const lifecycle = { markReady: jest.fn(), markError: jest.fn() };
  let processor: VideoProcessor;

  const job = (attemptsMade = 0): Job<ProcessVideoJobData> =>
    ({
      data: { videoId: 'video-id' },
      attemptsMade,
      opts: { attempts: 3 },
    }) as Job<ProcessVideoJobData>;

  beforeAll(async () => {
    const module = await Test.createTestingModule({
      providers: [
        VideoProcessor,
        { provide: getRepositoryToken(Video), useValue: videos },
        { provide: StorageService, useValue: storage },
        { provide: MediaService, useValue: media },
        { provide: VideoLifecycleService, useValue: lifecycle },
        { provide: queueConfig.KEY, useValue: { workerConcurrency: 1 } },
      ],
    }).compile();
    processor = module.get(VideoProcessor);
  });

  beforeEach(() => {
    jest.resetAllMocks();
    videos.findOneBy.mockResolvedValue({
      id: 'video-id',
      status: VideoStatus.PROCESSING,
      storage_key: 'videos/video-id/source',
    });
    storage.getObjectSize.mockResolvedValue(10);
  });

  it.each([VideoStatus.DRAFT, VideoStatus.READY, VideoStatus.ERROR])(
    'skips a video that is %s',
    async (status) => {
      videos.findOneBy.mockResolvedValue({ id: 'video-id', status });

      await processor.process(job());

      expect(media.probe).not.toHaveBeenCalled();
    },
  );

  it('does not retry invalid media', async () => {
    media.probe.mockRejectedValue(new InvalidMediaError('broken file'));

    await expect(processor.process(job())).rejects.toThrow(UnrecoverableError);
  });

  it('lets other failures be retried', async () => {
    media.probe.mockRejectedValue(new Error('storage unreachable'));

    const error = await processor.process(job()).catch((err: Error) => err);

    expect(error).not.toBeInstanceOf(UnrecoverableError);
    expect((error as Error).message).toBe('storage unreachable');
  });

  describe('onFailed', () => {
    it('keeps the video processing while attempts remain', async () => {
      await processor.onFailed(job(1), new Error('temporary'));

      expect(lifecycle.markError).not.toHaveBeenCalled();
    });

    it('records a generic reason after the last attempt', async () => {
      await processor.onFailed(job(3), new Error('ffmpeg failed: details'));

      expect(lifecycle.markError).toHaveBeenCalledWith(
        'video-id',
        'The video could not be processed',
      );
    });

    it('records the reason of invalid media at once', async () => {
      await processor.onFailed(job(1), new UnrecoverableError('broken file'));

      expect(lifecycle.markError).toHaveBeenCalledWith(
        'video-id',
        'broken file',
      );
    });
  });
});
