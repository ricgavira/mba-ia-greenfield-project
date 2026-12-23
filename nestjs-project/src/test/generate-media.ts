import { execFile } from 'node:child_process';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';

const run = promisify(execFile);

async function generate(filename: string, args: string[]): Promise<Buffer> {
  const directory = await mkdtemp(join(tmpdir(), 'media-'));
  try {
    const output = join(directory, filename);
    await run('ffmpeg', ['-v', 'error', ...args, output]);
    return await readFile(output);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}

/** Two-second 320x240 test pattern, H.264 in MP4. */
export const generateSampleVideo = (): Promise<Buffer> =>
  generate('sample.mp4', [
    '-f',
    'lavfi',
    '-i',
    'testsrc=duration=2:size=320x240:rate=25',
    '-pix_fmt',
    'yuv420p',
    '-c:v',
    'libx264',
  ]);

/** Audio only, no video stream. */
export const generateSampleAudio = (): Promise<Buffer> =>
  generate('sample.m4a', [
    '-f',
    'lavfi',
    '-i',
    'sine=duration=1',
    '-c:a',
    'aac',
  ]);
