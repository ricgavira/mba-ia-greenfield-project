import { INestApplication, ValidationPipe } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import request from 'supertest';
import { App } from 'supertest/types';
import { AppModule } from '../../src/app.module';
import { DomainExceptionFilter } from '../../src/common/filters/domain-exception.filter';
import { ValidationExceptionFilter } from '../../src/common/filters/validation-exception.filter';
import { MailService } from '../../src/mail/mail.service';

export interface E2eApp {
  app: INestApplication<App>;
  module: TestingModule;
}

/** Boots the API with the same global pipes and filters as `main.ts`. */
export async function createE2eApp(): Promise<E2eApp> {
  const module = await Test.createTestingModule({
    imports: [AppModule],
  }).compile();

  const app: INestApplication<App> = module.createNestApplication();
  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
    }),
  );
  app.useGlobalFilters(
    new DomainExceptionFilter(),
    new ValidationExceptionFilter(),
  );
  await app.init();
  return { app, module };
}

/** Registers, confirms and logs in a user, returning the access token. */
export async function signIn(
  { app, module }: E2eApp,
  email: string,
): Promise<string> {
  const password = 'password123';
  let confirmationToken = '';
  jest
    .spyOn(module.get(MailService, { strict: false }), 'sendConfirmationEmail')
    .mockImplementationOnce((_email, _name, token) => {
      confirmationToken = token;
      return Promise.resolve();
    });

  const server = app.getHttpServer();
  await request(server).post('/auth/register').send({ email, password });
  await request(server)
    .get('/auth/confirm-email')
    .query({ token: confirmationToken })
    .expect(204);
  const response = await request(server)
    .post('/auth/login')
    .send({ email, password })
    .expect(200);
  return (response.body as { access_token: string }).access_token;
}
