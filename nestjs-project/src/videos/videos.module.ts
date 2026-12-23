import { BullModule } from '@nestjs/bullmq';
import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { ChannelsModule } from '../channels/channels.module';
import videoConfig from '../config/video.config';
import { StorageModule } from '../storage/storage.module';
import { VideoProcessingProducer } from './video-processing.producer';
import { VideoUploadService } from './video-upload.service';
import { VideosCoreModule } from './videos-core.module';
import { VIDEO_PROCESSING_QUEUE } from './videos.constants';
import { VideosController } from './videos.controller';
import { VideosService } from './videos.service';

@Module({
  imports: [
    ConfigModule.forFeature(videoConfig),
    BullModule.registerQueue({ name: VIDEO_PROCESSING_QUEUE }),
    VideosCoreModule,
    ChannelsModule,
    StorageModule,
  ],
  controllers: [VideosController],
  providers: [VideosService, VideoUploadService, VideoProcessingProducer],
})
export class VideosModule {}
