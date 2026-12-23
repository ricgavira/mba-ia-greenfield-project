import { Inject, Injectable } from '@nestjs/common';
import type { ConfigType } from '@nestjs/config';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { VideoNotFoundException } from '../common/exceptions/domain.exception';
import videoConfig from '../config/video.config';
import { StorageService } from '../storage/storage.service';
import { attachmentDisposition } from './content-disposition.util';
import type {
  VideoDetailsDto,
  VideoStatusDto,
} from './dto/video-responses.dto';
import { Video, VideoStatus } from './entities/video.entity';
import { findOwnedVideo } from './video-access';

/** Read side of videos: public data, status and media URLs. */
@Injectable()
export class VideosService {
  constructor(
    @InjectRepository(Video)
    private readonly videos: Repository<Video>,
    private readonly storage: StorageService,
    @Inject(videoConfig.KEY)
    private readonly config: ConfigType<typeof videoConfig>,
  ) {}

  async getDetails(publicId: string): Promise<VideoDetailsDto> {
    const video = await this.findReady(publicId);
    const url = `/videos/${video.public_id}`;
    return {
      public_id: video.public_id,
      title: video.title,
      status: video.status,
      duration_seconds: video.duration_seconds!,
      width: video.metadata?.width ?? null,
      height: video.metadata?.height ?? null,
      size_bytes: video.size_bytes,
      created_at: video.created_at.toISOString(),
      channel: {
        nickname: video.channel.nickname,
        name: video.channel.name,
      },
      thumbnail_url: `${url}/thumbnail`,
      stream_url: `${url}/stream`,
      download_url: `${url}/download`,
    };
  }

  async getStatus(userId: string, publicId: string): Promise<VideoStatusDto> {
    const video = await findOwnedVideo(this.videos, userId, publicId);
    return {
      public_id: video.public_id,
      status: video.status,
      error_reason: video.error_reason,
    };
  }

  async getStreamUrl(publicId: string): Promise<string> {
    const video = await this.findReady(publicId);
    return this.presign(video.storage_key);
  }

  async getDownloadUrl(publicId: string): Promise<string> {
    const video = await this.findReady(publicId);
    return this.presign(
      video.storage_key,
      attachmentDisposition(video.title, video.original_filename),
    );
  }

  async getThumbnailUrl(publicId: string): Promise<string> {
    const video = await this.findReady(publicId);
    return this.presign(video.thumbnail_key!);
  }

  private async findReady(publicId: string): Promise<Video> {
    const video = await this.videos.findOne({
      where: { public_id: publicId, status: VideoStatus.READY },
      relations: { channel: true },
    });
    if (!video) throw new VideoNotFoundException();
    return video;
  }

  private presign(key: string, contentDisposition?: string): Promise<string> {
    return this.storage.presignPublicGet(key, {
      expiresInSeconds: this.config.mediaUrlExpirationSeconds,
      contentDisposition,
    });
  }
}
