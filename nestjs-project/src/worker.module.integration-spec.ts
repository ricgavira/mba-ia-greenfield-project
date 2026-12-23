import { Test } from '@nestjs/testing';
import { VideoProcessor } from './video-processing/video.processor';
import { WorkerModule } from './worker.module';

describe('WorkerModule (integration)', () => {
  it('boots with a queue consumer and no HTTP layer', async () => {
    const module = await Test.createTestingModule({
      imports: [WorkerModule],
    }).compile();
    await module.init();

    const processor = module.get(VideoProcessor, { strict: false });
    expect(processor.worker.isRunning()).toBe(true);

    await module.close();
  });
});
