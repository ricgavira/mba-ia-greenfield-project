import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { Video } from './entities/video.entity';
import { VideoLifecycleService } from './video-lifecycle.service';

/** Video persistence shared by the API and the worker. */
@Module({
  imports: [TypeOrmModule.forFeature([Video])],
  providers: [VideoLifecycleService],
  exports: [TypeOrmModule, VideoLifecycleService],
})
export class VideosCoreModule {}
