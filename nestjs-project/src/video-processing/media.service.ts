import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { Injectable } from '@nestjs/common';
import type { VideoMetadata } from '../videos/entities/video.entity';
import {
  MEDIA_COMMAND_TIMEOUT_MS,
  MEDIA_INPUT_RESTRICTIONS,
  MEDIA_MAX_OUTPUT_BYTES,
  THUMBNAIL_MAX_WIDTH,
} from './video-processing.constants';

const run = promisify(execFile);

const INVALID_INPUT_PATTERN =
  /Invalid data found|moov atom not found|not on whitelist/i;

/** The file itself is the problem: retrying cannot help. */
export class InvalidMediaError extends Error {}

export interface MediaInfo {
  duration_seconds: number;
  video_stream_index: number;
  metadata: VideoMetadata;
}

interface ProbeStream {
  index: number;
  codec_type?: string;
  codec_name?: string;
  width?: number;
  height?: number;
  disposition?: { attached_pic?: number };
}

interface ProbeOutput {
  streams?: ProbeStream[];
  format?: { format_name?: string; duration?: string; bit_rate?: string };
}

/** Runs ffprobe and ffmpeg over an HTTP source, without downloading it. */
@Injectable()
export class MediaService {
  async probe(sourceUrl: string): Promise<MediaInfo> {
    const output = await this.execute('ffprobe', sourceUrl, [
      '-v',
      'error',
      ...MEDIA_INPUT_RESTRICTIONS,
      '-print_format',
      'json',
      '-show_format',
      '-show_streams',
      sourceUrl,
    ]);
    const { streams = [], format = {} } = JSON.parse(
      output.toString('utf-8'),
    ) as ProbeOutput;

    // Cover art in audio files is reported as a video stream.
    const video = streams.find(
      (stream) =>
        stream.codec_type === 'video' && !stream.disposition?.attached_pic,
    );
    if (!video) throw new InvalidMediaError('The file has no video stream');

    const duration = Number(format.duration);
    if (!(duration > 0)) {
      throw new InvalidMediaError('The video duration could not be read');
    }

    const audio = streams.find((stream) => stream.codec_type === 'audio');
    return {
      duration_seconds: duration,
      video_stream_index: video.index,
      metadata: {
        width: video.width ?? null,
        height: video.height ?? null,
        video_codec: video.codec_name ?? null,
        audio_codec: audio?.codec_name ?? null,
        format_name: format.format_name ?? null,
        bit_rate: format.bit_rate ? Number(format.bit_rate) : null,
      },
    };
  }

  /** JPEG of the frame at the given time. */
  async extractFrame(
    sourceUrl: string,
    atSeconds: number,
    streamIndex: number,
  ): Promise<Buffer> {
    const frame = await this.execute('ffmpeg', sourceUrl, [
      '-v',
      'error',
      ...MEDIA_INPUT_RESTRICTIONS,
      '-ss',
      atSeconds.toFixed(3),
      '-i',
      sourceUrl,
      '-map',
      `0:${streamIndex}`,
      '-frames:v',
      '1',
      '-vf',
      `scale='min(${THUMBNAIL_MAX_WIDTH},iw)':-2`,
      '-f',
      'image2pipe',
      '-c:v',
      'mjpeg',
      'pipe:1',
    ]);
    if (frame.length === 0) {
      throw new InvalidMediaError('No frame could be read from the video');
    }
    return frame;
  }

  private async execute(
    command: 'ffprobe' | 'ffmpeg',
    sourceUrl: string,
    args: string[],
  ): Promise<Buffer> {
    try {
      const { stdout } = await run(command, args, {
        encoding: 'buffer',
        timeout: MEDIA_COMMAND_TIMEOUT_MS,
        maxBuffer: MEDIA_MAX_OUTPUT_BYTES,
      });
      return stdout;
    } catch (err) {
      // The original error carries the command line, which includes the
      // presigned URL; it must not reach logs.
      const stderr = String((err as { stderr?: Buffer }).stderr ?? '')
        .replaceAll(sourceUrl, '<source>')
        .trim();
      if (INVALID_INPUT_PATTERN.test(stderr)) {
        throw new InvalidMediaError('The file is not a readable video');
      }
      throw new Error(`${command} failed: ${stderr.slice(-500)}`);
    }
  }
}
