import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { Video } from './entities/video.entity';

/** Video persistence shared by the API and the worker. */
@Module({
  imports: [TypeOrmModule.forFeature([Video])],
  exports: [TypeOrmModule],
})
export class VideosCoreModule {}
