import { OnWorkerEvent, Processor, WorkerHost } from '@nestjs/bullmq';
import { Inject, Logger, OnApplicationBootstrap } from '@nestjs/common';
import type { ConfigType } from '@nestjs/config';
import { InjectRepository } from '@nestjs/typeorm';
import { Job, UnrecoverableError } from 'bullmq';
import { Repository } from 'typeorm';
import queueConfig from '../config/queue.config';
import { StorageService } from '../storage/storage.service';
import { Video, VideoStatus } from '../videos/entities/video.entity';
import { videoThumbnailKey } from '../videos/video-keys';
import { VideoLifecycleService } from '../videos/video-lifecycle.service';
import type { ProcessVideoJobData } from '../videos/video-processing.producer';
import { VIDEO_PROCESSING_QUEUE } from '../videos/videos.constants';
import { InvalidMediaError, MediaService } from './media.service';
import {
  PROCESSING_FAILED_REASON,
  SOURCE_URL_EXPIRATION_SECONDS,
  THUMBNAIL_CONTENT_TYPE,
  THUMBNAIL_POSITION,
} from './video-processing.constants';

/** Consumes the processing queue: metadata, thumbnail and final status. */
@Processor(VIDEO_PROCESSING_QUEUE)
export class VideoProcessor
  extends WorkerHost
  implements OnApplicationBootstrap
{
  private readonly logger = new Logger(VideoProcessor.name);

  constructor(
    @InjectRepository(Video)
    private readonly videos: Repository<Video>,
    private readonly storage: StorageService,
    private readonly media: MediaService,
    private readonly lifecycle: VideoLifecycleService,
    @Inject(queueConfig.KEY)
    private readonly config: ConfigType<typeof queueConfig>,
  ) {
    super();
  }

  onApplicationBootstrap(): void {
    this.worker.concurrency = this.config.workerConcurrency;
  }

  async process(job: Job<ProcessVideoJobData>): Promise<void> {
    const video = await this.videos.findOneBy({ id: job.data.videoId });
    // Delivery is at least once: a finished video is left as it is.
    if (!video || video.status !== VideoStatus.PROCESSING) return;

    try {
      await this.processVideo(video);
    } catch (err) {
      if (err instanceof InvalidMediaError) {
        throw new UnrecoverableError(err.message);
      }
      throw err;
    }
  }

  /** Records the failure on the video once no further attempt will be made. */
  @OnWorkerEvent('failed')
  async onFailed(
    job: Job<ProcessVideoJobData> | undefined,
    error: Error,
  ): Promise<void> {
    if (!job) return;
    this.logger.error(
      `Video ${job.data.videoId}, attempt ${job.attemptsMade}: ${error.message}`,
    );

    const unrecoverable = error.name === 'UnrecoverableError';
    if (!unrecoverable && job.attemptsMade < (job.opts.attempts ?? 1)) return;

    try {
      await this.lifecycle.markError(
        job.data.videoId,
        unrecoverable ? error.message : PROCESSING_FAILED_REASON,
      );
    } catch (markError) {
      // Event handlers have no caller to rethrow to.
      this.logger.error(
        `Could not mark video ${job.data.videoId} as error`,
        (markError as Error).stack,
      );
    }
  }

  private async processVideo(video: Video): Promise<void> {
    if ((await this.storage.getObjectSize(video.storage_key)) === null) {
      throw new InvalidMediaError('The uploaded file is missing');
    }
    const sourceUrl = await this.storage.presignInternalGet(
      video.storage_key,
      SOURCE_URL_EXPIRATION_SECONDS,
    );
    const info = await this.media.probe(sourceUrl);
    const frame = await this.media.extractFrame(
      sourceUrl,
      info.duration_seconds * THUMBNAIL_POSITION,
      info.video_stream_index,
    );

    const thumbnailKey = videoThumbnailKey(video.id);
    await this.storage.putObject(thumbnailKey, frame, THUMBNAIL_CONTENT_TYPE);
    await this.lifecycle.markReady(video.id, {
      duration_seconds: info.duration_seconds,
      metadata: info.metadata,
      thumbnail_key: thumbnailKey,
    });
  }
}
