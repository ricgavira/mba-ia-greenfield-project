import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Post,
  Redirect,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiOperation,
  ApiResponse,
  ApiTags,
  getSchemaPath,
} from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import type { JwtPayload } from '../auth/auth.types';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { Public } from '../auth/decorators/public.decorator';
import { ApiErrorEnvelope } from '../common/openapi/api-error-envelope.dto';
import { CreatePartUrlsDto } from './dto/create-part-urls.dto';
import { CreateVideoDto } from './dto/create-video.dto';
import {
  PartUrlsDto,
  UploadCompletedDto,
  UploadedPartsDto,
  UploadInitiatedDto,
  VideoDetailsDto,
  VideoStatusDto,
} from './dto/video-responses.dto';
import { VideoUploadService } from './video-upload.service';
import { VIDEO_THROTTLE } from './videos.constants';
import { VideosService } from './videos.service';

interface Redirection {
  url: string;
  statusCode: number;
}

const errorSchema = { $ref: getSchemaPath(ApiErrorEnvelope) };

const UNAUTHORIZED = {
  status: 401,
  description: 'Missing or invalid access token',
  schema: errorSchema,
};
const NOT_FOUND = {
  status: 404,
  description: 'Video not found (VIDEO_NOT_FOUND)',
  schema: errorSchema,
};
const WRONG_STATUS = {
  status: 409,
  description: 'Not allowed in the current status (INVALID_VIDEO_STATUS)',
  schema: errorSchema,
};
const UPLOAD_EXPIRED = {
  status: 410,
  description: 'Upload removed from storage (UPLOAD_EXPIRED)',
  schema: errorSchema,
};
const TOO_MANY = {
  status: 429,
  description: 'Too many requests',
  schema: errorSchema,
};

@ApiTags('videos')
@Throttle(VIDEO_THROTTLE)
@Controller('videos')
export class VideosController {
  constructor(
    private readonly uploads: VideoUploadService,
    private readonly videos: VideosService,
  ) {}

  @Post()
  @ApiBearerAuth('access-token')
  @ApiOperation({
    summary: 'Start a video upload',
    description:
      'Creates the video as a draft and opens a multipart upload. The file is sent straight to the object storage.',
  })
  @ApiResponse({ status: 201, type: UploadInitiatedDto })
  @ApiResponse({
    status: 400,
    description: 'Invalid body (VALIDATION_ERROR)',
    schema: errorSchema,
  })
  @ApiResponse(UNAUTHORIZED)
  @ApiResponse({
    status: 404,
    description: 'User has no channel (CHANNEL_NOT_FOUND)',
    schema: errorSchema,
  })
  @ApiResponse(TOO_MANY)
  create(
    @CurrentUser() user: JwtPayload,
    @Body() dto: CreateVideoDto,
  ): Promise<UploadInitiatedDto> {
    return this.uploads.initiate(user.sub, dto);
  }

  @Post(':publicId/upload/part-urls')
  @HttpCode(HttpStatus.OK)
  @ApiBearerAuth('access-token')
  @ApiOperation({
    summary: 'Get upload URLs for parts',
    description: 'Returns one presigned PUT URL per requested part number.',
  })
  @ApiResponse({ status: 200, type: PartUrlsDto })
  @ApiResponse({
    status: 400,
    description: 'VALIDATION_ERROR or INVALID_PART_NUMBER',
    schema: errorSchema,
  })
  @ApiResponse(UNAUTHORIZED)
  @ApiResponse(NOT_FOUND)
  @ApiResponse(WRONG_STATUS)
  @ApiResponse(TOO_MANY)
  createPartUrls(
    @CurrentUser() user: JwtPayload,
    @Param('publicId') publicId: string,
    @Body() dto: CreatePartUrlsDto,
  ): Promise<PartUrlsDto> {
    return this.uploads.presignParts(user.sub, publicId, dto.part_numbers);
  }

  @Get(':publicId/upload/parts')
  @ApiBearerAuth('access-token')
  @ApiOperation({
    summary: 'List uploaded parts',
    description: 'Parts already stored, used to resume an interrupted upload.',
  })
  @ApiResponse({ status: 200, type: UploadedPartsDto })
  @ApiResponse(UNAUTHORIZED)
  @ApiResponse(NOT_FOUND)
  @ApiResponse(WRONG_STATUS)
  @ApiResponse(UPLOAD_EXPIRED)
  @ApiResponse(TOO_MANY)
  listParts(
    @CurrentUser() user: JwtPayload,
    @Param('publicId') publicId: string,
  ): Promise<UploadedPartsDto> {
    return this.uploads.listParts(user.sub, publicId);
  }

  @Post(':publicId/upload/completion')
  @HttpCode(HttpStatus.ACCEPTED)
  @ApiBearerAuth('access-token')
  @ApiOperation({
    summary: 'Finish the upload',
    description:
      'Assembles the uploaded parts and queues the video for processing.',
  })
  @ApiResponse({ status: 202, type: UploadCompletedDto })
  @ApiResponse(UNAUTHORIZED)
  @ApiResponse(NOT_FOUND)
  @ApiResponse(WRONG_STATUS)
  @ApiResponse(UPLOAD_EXPIRED)
  @ApiResponse({
    status: 422,
    description: 'Missing or extra bytes (UPLOAD_SIZE_MISMATCH)',
    schema: errorSchema,
  })
  @ApiResponse(TOO_MANY)
  complete(
    @CurrentUser() user: JwtPayload,
    @Param('publicId') publicId: string,
  ): Promise<UploadCompletedDto> {
    return this.uploads.complete(user.sub, publicId);
  }

  @Get(':publicId/status')
  @ApiBearerAuth('access-token')
  @ApiOperation({
    summary: 'Get processing status',
    description: 'Status of one of the own videos, with the failure reason.',
  })
  @ApiResponse({ status: 200, type: VideoStatusDto })
  @ApiResponse(UNAUTHORIZED)
  @ApiResponse(NOT_FOUND)
  @ApiResponse(TOO_MANY)
  getStatus(
    @CurrentUser() user: JwtPayload,
    @Param('publicId') publicId: string,
  ): Promise<VideoStatusDto> {
    return this.videos.getStatus(user.sub, publicId);
  }

  @Public()
  @Get(':publicId')
  @ApiOperation({
    summary: 'Get a video',
    description: 'Data of a published (ready) video.',
  })
  @ApiResponse({ status: 200, type: VideoDetailsDto })
  @ApiResponse(NOT_FOUND)
  @ApiResponse(TOO_MANY)
  getDetails(@Param('publicId') publicId: string): Promise<VideoDetailsDto> {
    return this.videos.getDetails(publicId);
  }

  @Public()
  @Get(':publicId/stream')
  @Redirect()
  @ApiOperation({
    summary: 'Stream a video',
    description:
      'Redirects to the storage, which answers Range requests with 206.',
  })
  @ApiResponse({ status: 302, description: 'Redirect to the media URL' })
  @ApiResponse(NOT_FOUND)
  @ApiResponse(TOO_MANY)
  async stream(@Param('publicId') publicId: string): Promise<Redirection> {
    return this.redirectTo(await this.videos.getStreamUrl(publicId));
  }

  @Public()
  @Get(':publicId/download')
  @Redirect()
  @ApiOperation({
    summary: 'Download a video',
    description:
      'Redirects to the storage, which sends the file as attachment.',
  })
  @ApiResponse({ status: 302, description: 'Redirect to the file URL' })
  @ApiResponse(NOT_FOUND)
  @ApiResponse(TOO_MANY)
  async download(@Param('publicId') publicId: string): Promise<Redirection> {
    return this.redirectTo(await this.videos.getDownloadUrl(publicId));
  }

  @Public()
  @Get(':publicId/thumbnail')
  @Redirect()
  @ApiOperation({
    summary: 'Get the thumbnail',
    description: 'Redirects to the JPEG frame extracted from the video.',
  })
  @ApiResponse({ status: 302, description: 'Redirect to the image URL' })
  @ApiResponse(NOT_FOUND)
  @ApiResponse(TOO_MANY)
  async thumbnail(@Param('publicId') publicId: string): Promise<Redirection> {
    return this.redirectTo(await this.videos.getThumbnailUrl(publicId));
  }

  private redirectTo(url: string): Redirection {
    return { url, statusCode: HttpStatus.FOUND };
  }
}
