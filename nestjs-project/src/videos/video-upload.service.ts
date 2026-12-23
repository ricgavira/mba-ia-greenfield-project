import { randomUUID } from 'node:crypto';
import { parse } from 'node:path';
import { Inject, Injectable } from '@nestjs/common';
import type { ConfigType } from '@nestjs/config';
import { InjectRepository } from '@nestjs/typeorm';
import { QueryFailedError, Repository } from 'typeorm';
import { ChannelsService } from '../channels/channels.service';
import {
  ChannelNotFoundException,
  InvalidPartNumberException,
  InvalidVideoStatusException,
  UploadExpiredException,
  UploadSizeMismatchException,
} from '../common/exceptions/domain.exception';
import videoConfig from '../config/video.config';
import {
  MultipartPartTooSmallError,
  MultipartUploadNotFoundError,
  StorageService,
  type StoredPart,
} from '../storage/storage.service';
import type { CreateVideoDto } from './dto/create-video.dto';
import type {
  PartUrlsDto,
  UploadCompletedDto,
  UploadedPartsDto,
  UploadInitiatedDto,
} from './dto/video-responses.dto';
import { Video, VideoStatus } from './entities/video.entity';
import { generatePublicId } from './public-id.util';
import { findOwnedVideo } from './video-access';
import { videoSourceKey } from './video-keys';
import { VideoLifecycleService } from './video-lifecycle.service';
import { VideoProcessingProducer } from './video-processing.producer';
import { PUBLIC_ID_MAX_ATTEMPTS } from './videos.constants';

const PG_UNIQUE_VIOLATION = '23505';

function isPublicIdCollision(err: unknown): boolean {
  if (!(err instanceof QueryFailedError)) return false;
  const driverError = err.driverError as { code?: string; detail?: string };
  return (
    driverError.code === PG_UNIQUE_VIOLATION &&
    (driverError.detail ?? '').includes('public_id')
  );
}

type NewDraft = Omit<Partial<Video>, 'public_id'>;

@Injectable()
export class VideoUploadService {
  constructor(
    @InjectRepository(Video)
    private readonly videos: Repository<Video>,
    private readonly channels: ChannelsService,
    private readonly storage: StorageService,
    private readonly lifecycle: VideoLifecycleService,
    private readonly producer: VideoProcessingProducer,
    @Inject(videoConfig.KEY)
    private readonly config: ConfigType<typeof videoConfig>,
  ) {}

  /** Pre-registers the video as a draft and opens the multipart upload. */
  async initiate(
    userId: string,
    dto: CreateVideoDto,
  ): Promise<UploadInitiatedDto> {
    const channel = await this.channels.findByUserId(userId);
    if (!channel) throw new ChannelNotFoundException();

    const id = randomUUID();
    const storageKey = videoSourceKey(id);
    // An upload left behind by a failure below expires in the storage.
    const uploadId = await this.storage.createMultipartUpload(
      storageKey,
      dto.content_type,
    );
    const video = await this.saveDraft({
      id,
      channel_id: channel.id,
      title: dto.title ?? (parse(dto.filename).name || dto.filename),
      original_filename: dto.filename,
      content_type: dto.content_type,
      size_bytes: dto.size_bytes,
      storage_key: storageKey,
      upload_id: uploadId,
    });

    return {
      public_id: video.public_id,
      title: video.title,
      status: video.status,
      upload: {
        part_size: this.config.partSizeBytes,
        part_count: this.partCount(video.size_bytes),
      },
    };
  }

  async presignParts(
    userId: string,
    publicId: string,
    partNumbers: number[],
  ): Promise<PartUrlsDto> {
    const video = await this.findDraft(userId, publicId);
    const partCount = this.partCount(video.size_bytes);
    if (partNumbers.some((partNumber) => partNumber > partCount)) {
      throw new InvalidPartNumberException();
    }

    const expiresIn = this.config.uploadUrlExpirationSeconds;
    const parts = await Promise.all(
      partNumbers.map(async (partNumber) => ({
        part_number: partNumber,
        url: await this.storage.presignUploadPart(
          video.storage_key,
          video.upload_id!,
          partNumber,
          expiresIn,
        ),
      })),
    );
    return { parts, expires_in: expiresIn };
  }

  /** Parts already stored, so an interrupted upload can be resumed. */
  async listParts(userId: string, publicId: string): Promise<UploadedPartsDto> {
    const video = await this.findDraft(userId, publicId);
    const parts = await this.storedParts(video);
    return {
      parts: parts.map((part) => ({
        part_number: part.partNumber,
        size_bytes: part.sizeBytes,
      })),
    };
  }

  /**
   * Assembles the object and hands the video to the worker. Safe to repeat
   * while processing: the job id prevents duplicates.
   */
  async complete(
    userId: string,
    publicId: string,
  ): Promise<UploadCompletedDto> {
    const video = await findOwnedVideo(this.videos, userId, publicId);
    if (video.status === VideoStatus.DRAFT) {
      await this.assembleObject(video);
      await this.lifecycle.startProcessing(video.id);
    } else if (video.status !== VideoStatus.PROCESSING) {
      throw new InvalidVideoStatusException();
    }
    await this.producer.enqueue(video.id);
    return { public_id: video.public_id, status: VideoStatus.PROCESSING };
  }

  private async assembleObject(video: Video): Promise<void> {
    // Already assembled by an earlier attempt that failed afterwards.
    if ((await this.storage.getObjectSize(video.storage_key)) !== null) return;

    const parts = await this.storedParts(video);
    const uploaded = parts.reduce((total, part) => total + part.sizeBytes, 0);
    if (uploaded !== video.size_bytes) throw new UploadSizeMismatchException();

    try {
      await this.storage.completeMultipartUpload(
        video.storage_key,
        video.upload_id!,
        parts,
      );
    } catch (err) {
      if (err instanceof MultipartPartTooSmallError) {
        throw new UploadSizeMismatchException();
      }
      if (err instanceof MultipartUploadNotFoundError) {
        throw new UploadExpiredException();
      }
      throw err;
    }
  }

  private async storedParts(video: Video): Promise<StoredPart[]> {
    try {
      return await this.storage.listParts(video.storage_key, video.upload_id!);
    } catch (err) {
      if (err instanceof MultipartUploadNotFoundError) {
        throw new UploadExpiredException();
      }
      throw err;
    }
  }

  private async findDraft(userId: string, publicId: string): Promise<Video> {
    const video = await findOwnedVideo(this.videos, userId, publicId);
    if (video.status !== VideoStatus.DRAFT) {
      throw new InvalidVideoStatusException();
    }
    return video;
  }

  private async saveDraft(draft: NewDraft): Promise<Video> {
    for (let attempt = 1; ; attempt++) {
      try {
        return await this.videos.save(
          this.videos.create({ ...draft, public_id: generatePublicId() }),
        );
      } catch (err) {
        if (!isPublicIdCollision(err) || attempt === PUBLIC_ID_MAX_ATTEMPTS) {
          throw err;
        }
      }
    }
  }

  private partCount(sizeBytes: number): number {
    return Math.ceil(sizeBytes / this.config.partSizeBytes);
  }
}
