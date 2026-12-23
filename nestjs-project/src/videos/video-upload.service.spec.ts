import { Test } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import { QueryFailedError } from 'typeorm';
import { ChannelsService } from '../channels/channels.service';
import {
  ChannelNotFoundException,
  InvalidPartNumberException,
  InvalidVideoStatusException,
  UploadExpiredException,
  UploadSizeMismatchException,
  VideoNotFoundException,
} from '../common/exceptions/domain.exception';
import videoConfig from '../config/video.config';
import {
  MultipartUploadNotFoundError,
  StorageService,
} from '../storage/storage.service';
import { Video, VideoStatus } from './entities/video.entity';
import { VideoUploadService } from './video-upload.service';
import { VideoLifecycleService } from './video-lifecycle.service';
import { VideoProcessingProducer } from './video-processing.producer';

const MIB = 1024 * 1024;
const PART_SIZE = 5 * MIB;

describe('VideoUploadService', () => {
  const videos = { findOne: jest.fn(), save: jest.fn(), create: jest.fn() };
  const channels = { findByUserId: jest.fn() };
  const storage = {
    createMultipartUpload: jest.fn(),
    presignUploadPart: jest.fn(),
    listParts: jest.fn(),
    getObjectSize: jest.fn(),
    completeMultipartUpload: jest.fn(),
  };
  const lifecycle = { startProcessing: jest.fn() };
  const producer = { enqueue: jest.fn() };
  let service: VideoUploadService;

  const video = (overrides: Partial<Video> = {}): Video =>
    ({
      id: 'video-id',
      public_id: 'abc12345678',
      status: VideoStatus.DRAFT,
      size_bytes: 6 * MIB,
      storage_key: 'videos/video-id/source',
      upload_id: 'upload-id',
      ...overrides,
    }) as Video;

  const part = (partNumber: number, sizeBytes: number) => ({
    partNumber,
    sizeBytes,
    etag: `etag-${partNumber}`,
  });

  const createDto = {
    filename: 'holiday trip.mp4',
    content_type: 'video/mp4',
    size_bytes: 12 * MIB,
  };

  beforeAll(async () => {
    const module = await Test.createTestingModule({
      providers: [
        VideoUploadService,
        { provide: getRepositoryToken(Video), useValue: videos },
        { provide: ChannelsService, useValue: channels },
        { provide: StorageService, useValue: storage },
        { provide: VideoLifecycleService, useValue: lifecycle },
        { provide: VideoProcessingProducer, useValue: producer },
        {
          provide: videoConfig.KEY,
          useValue: {
            partSizeBytes: PART_SIZE,
            uploadUrlExpirationSeconds: 600,
          },
        },
      ],
    }).compile();
    service = module.get(VideoUploadService);
  });

  beforeEach(() => {
    jest.resetAllMocks();
    channels.findByUserId.mockResolvedValue({ id: 'channel-id' });
    storage.createMultipartUpload.mockResolvedValue('upload-id');
    storage.presignUploadPart.mockResolvedValue('http://storage/part');
    videos.create.mockImplementation((draft: Partial<Video>) => draft);
    videos.save.mockImplementation((draft: Partial<Video>) =>
      Promise.resolve({ ...draft, status: VideoStatus.DRAFT }),
    );
  });

  describe('initiate', () => {
    it('uses the file name as title and computes the part count', async () => {
      const result = await service.initiate('user-id', createDto);

      expect(result.title).toBe('holiday trip');
      expect(result.upload).toEqual({ part_size: PART_SIZE, part_count: 3 });
    });

    it('keeps the given title', async () => {
      const result = await service.initiate('user-id', {
        ...createDto,
        title: 'My title',
      });

      expect(result.title).toBe('My title');
    });

    it('draws another public id after a collision', async () => {
      const collision = new QueryFailedError(
        'insert',
        [],
        Object.assign(new Error('duplicate'), {
          code: '23505',
          detail: 'Key (public_id)=(x) already exists.',
        }),
      );
      videos.save.mockRejectedValueOnce(collision);

      await service.initiate('user-id', createDto);

      expect(videos.save).toHaveBeenCalledTimes(2);
      const [first, second] = videos.create.mock.calls as [Video][];
      expect(first[0].public_id).not.toBe(second[0].public_id);
    });

    it('fails when the user has no channel', async () => {
      channels.findByUserId.mockResolvedValue(null);

      await expect(service.initiate('user-id', createDto)).rejects.toThrow(
        ChannelNotFoundException,
      );
      expect(storage.createMultipartUpload).not.toHaveBeenCalled();
    });
  });

  describe('presignParts', () => {
    it('rejects a part number beyond the part count', async () => {
      videos.findOne.mockResolvedValue(video());

      await expect(
        service.presignParts('user-id', 'abc12345678', [3]),
      ).rejects.toThrow(InvalidPartNumberException);
    });

    it('reports a video of someone else as not found', async () => {
      videos.findOne.mockResolvedValue(null);

      await expect(
        service.presignParts('other', 'abc12345678', [1]),
      ).rejects.toThrow(VideoNotFoundException);
    });

    it('is only allowed for drafts', async () => {
      videos.findOne.mockResolvedValue(
        video({ status: VideoStatus.PROCESSING }),
      );

      await expect(
        service.presignParts('user-id', 'abc12345678', [1]),
      ).rejects.toThrow(InvalidVideoStatusException);
    });
  });

  describe('listParts', () => {
    it('reports an upload removed by the storage as expired', async () => {
      videos.findOne.mockResolvedValue(video());
      storage.listParts.mockRejectedValue(new MultipartUploadNotFoundError());

      await expect(service.listParts('user-id', 'abc12345678')).rejects.toThrow(
        UploadExpiredException,
      );
    });
  });

  describe('complete', () => {
    beforeEach(() => {
      videos.findOne.mockResolvedValue(video());
      storage.getObjectSize.mockResolvedValue(null);
      storage.listParts.mockResolvedValue([part(1, PART_SIZE), part(2, MIB)]);
    });

    it('assembles the object, starts processing and queues the job', async () => {
      const result = await service.complete('user-id', 'abc12345678');

      expect(result.status).toBe(VideoStatus.PROCESSING);
      expect(storage.completeMultipartUpload).toHaveBeenCalled();
      expect(lifecycle.startProcessing).toHaveBeenCalledWith('video-id');
      expect(producer.enqueue).toHaveBeenCalledWith('video-id');
    });

    it('rejects when bytes are missing and keeps the draft', async () => {
      storage.listParts.mockResolvedValue([part(1, PART_SIZE)]);

      await expect(service.complete('user-id', 'abc12345678')).rejects.toThrow(
        UploadSizeMismatchException,
      );
      expect(lifecycle.startProcessing).not.toHaveBeenCalled();
      expect(producer.enqueue).not.toHaveBeenCalled();
    });

    it('does not assemble twice after a failed attempt', async () => {
      storage.getObjectSize.mockResolvedValue(6 * MIB);

      await service.complete('user-id', 'abc12345678');

      expect(storage.completeMultipartUpload).not.toHaveBeenCalled();
      expect(producer.enqueue).toHaveBeenCalledWith('video-id');
    });

    it('republishes the job of a video already processing', async () => {
      videos.findOne.mockResolvedValue(
        video({ status: VideoStatus.PROCESSING }),
      );

      await service.complete('user-id', 'abc12345678');

      expect(storage.getObjectSize).not.toHaveBeenCalled();
      expect(producer.enqueue).toHaveBeenCalledWith('video-id');
    });

    it.each([VideoStatus.READY, VideoStatus.ERROR])(
      'is not allowed when the video is %s',
      async (status) => {
        videos.findOne.mockResolvedValue(video({ status }));

        await expect(
          service.complete('user-id', 'abc12345678'),
        ).rejects.toThrow(InvalidVideoStatusException);
        expect(producer.enqueue).not.toHaveBeenCalled();
      },
    );
  });
});
