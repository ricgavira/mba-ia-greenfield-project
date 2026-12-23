import type { Repository } from 'typeorm';
import { VideoNotFoundException } from '../common/exceptions/domain.exception';
import type { Video } from './entities/video.entity';

/**
 * Loads a video of the user's channel. A video of someone else is reported as
 * not found so that identifiers cannot be probed.
 */
export async function findOwnedVideo(
  videos: Repository<Video>,
  userId: string,
  publicId: string,
): Promise<Video> {
  const video = await videos.findOne({
    where: { public_id: publicId, channel: { user_id: userId } },
  });
  if (!video) throw new VideoNotFoundException();
  return video;
}
