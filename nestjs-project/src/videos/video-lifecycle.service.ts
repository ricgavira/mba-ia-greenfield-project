import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import {
  Video,
  VideoStatus,
  type VideoMetadata,
} from './entities/video.entity';
import { MAX_ERROR_REASON_LENGTH } from './videos.constants';

export interface ProcessingResult {
  duration_seconds: number;
  metadata: VideoMetadata;
  thumbnail_key: string;
}

/**
 * Status transitions of a video. Each one is a conditional update, so a
 * repeated or concurrent event cannot move a video backwards.
 * Every method returns whether the video actually changed.
 */
@Injectable()
export class VideoLifecycleService {
  constructor(
    @InjectRepository(Video)
    private readonly videos: Repository<Video>,
  ) {}

  async startProcessing(videoId: string): Promise<boolean> {
    const result = await this.videos.update(
      { id: videoId, status: VideoStatus.DRAFT },
      { status: VideoStatus.PROCESSING, upload_id: null },
    );
    return result.affected === 1;
  }

  async markReady(
    videoId: string,
    processing: ProcessingResult,
  ): Promise<boolean> {
    const result = await this.videos.update(
      { id: videoId, status: VideoStatus.PROCESSING },
      { status: VideoStatus.READY, ...processing },
    );
    return result.affected === 1;
  }

  async markError(videoId: string, reason: string): Promise<boolean> {
    const result = await this.videos.update(
      { id: videoId, status: VideoStatus.PROCESSING },
      {
        status: VideoStatus.ERROR,
        error_reason: reason.slice(0, MAX_ERROR_REASON_LENGTH),
      },
    );
    return result.affected === 1;
  }
}
