import { ApiProperty } from '@nestjs/swagger';
import { VideoStatus } from '../entities/video.entity';

export class UploadPlanDto {
  @ApiProperty({ description: 'Size of every part but the last, in bytes' })
  part_size: number;

  @ApiProperty()
  part_count: number;
}

export class UploadInitiatedDto {
  @ApiProperty({ example: 'q1w2e3r4t5Y' })
  public_id: string;

  @ApiProperty()
  title: string;

  @ApiProperty({ enum: VideoStatus, example: VideoStatus.DRAFT })
  status: VideoStatus;

  @ApiProperty({ type: UploadPlanDto })
  upload: UploadPlanDto;
}

export class PartUrlDto {
  @ApiProperty()
  part_number: number;

  @ApiProperty({ description: 'Presigned URL: send the part bytes with PUT' })
  url: string;
}

export class PartUrlsDto {
  @ApiProperty({ type: [PartUrlDto] })
  parts: PartUrlDto[];

  @ApiProperty({ description: 'Validity of the URLs, in seconds' })
  expires_in: number;
}

export class UploadedPartDto {
  @ApiProperty()
  part_number: number;

  @ApiProperty()
  size_bytes: number;
}

export class UploadedPartsDto {
  @ApiProperty({ type: [UploadedPartDto] })
  parts: UploadedPartDto[];
}

export class UploadCompletedDto {
  @ApiProperty({ example: 'q1w2e3r4t5Y' })
  public_id: string;

  @ApiProperty({ enum: VideoStatus, example: VideoStatus.PROCESSING })
  status: VideoStatus;
}

export class VideoStatusDto {
  @ApiProperty({ example: 'q1w2e3r4t5Y' })
  public_id: string;

  @ApiProperty({ enum: VideoStatus })
  status: VideoStatus;

  @ApiProperty({ type: String, nullable: true })
  error_reason: string | null;
}

export class VideoChannelDto {
  @ApiProperty()
  nickname: string;

  @ApiProperty()
  name: string;
}

export class VideoDetailsDto {
  @ApiProperty({ example: 'q1w2e3r4t5Y' })
  public_id: string;

  @ApiProperty()
  title: string;

  @ApiProperty({ enum: VideoStatus, example: VideoStatus.READY })
  status: VideoStatus;

  @ApiProperty()
  duration_seconds: number;

  @ApiProperty({ type: Number, nullable: true })
  width: number | null;

  @ApiProperty({ type: Number, nullable: true })
  height: number | null;

  @ApiProperty()
  size_bytes: number;

  @ApiProperty({ type: String, format: 'date-time' })
  created_at: string;

  @ApiProperty({ type: VideoChannelDto })
  channel: VideoChannelDto;

  @ApiProperty({ example: '/videos/q1w2e3r4t5Y/thumbnail' })
  thumbnail_url: string;

  @ApiProperty({ example: '/videos/q1w2e3r4t5Y/stream' })
  stream_url: string;

  @ApiProperty({ example: '/videos/q1w2e3r4t5Y/download' })
  download_url: string;
}
