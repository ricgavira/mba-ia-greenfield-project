import { BullModule } from '@nestjs/bullmq';
import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import queueConfig from '../config/queue.config';
import { StorageModule } from '../storage/storage.module';
import { VideosCoreModule } from '../videos/videos-core.module';
import { VIDEO_PROCESSING_QUEUE } from '../videos/videos.constants';
import { MediaService } from './media.service';
import { VideoProcessor } from './video.processor';

@Module({
  imports: [
    ConfigModule.forFeature(queueConfig),
    BullModule.registerQueue({ name: VIDEO_PROCESSING_QUEUE }),
    VideosCoreModule,
    StorageModule,
  ],
  providers: [VideoProcessor, MediaService],
})
export class VideoProcessingModule {}
