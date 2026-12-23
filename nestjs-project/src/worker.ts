import { NestFactory } from '@nestjs/core';
import { WorkerModule } from './worker.module';

/** Video worker process: no HTTP server, only the queue consumer. */
async function bootstrap() {
  const app = await NestFactory.createApplicationContext(WorkerModule);
  app.enableShutdownHooks();
}
void bootstrap();
