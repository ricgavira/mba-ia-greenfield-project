---
kind: phase
name: phase-03-videos
sources_mtime:
  docs/project-plan.md: "2026-12-22T20:56:19-04:00"
  docs/decisions/technical-decisions-phase-03-videos.md: "2026-12-22T21:25:01-04:00"
  docs/decisions/technical-decisions-openapi-docs-nestjs.md: "2026-12-22T20:56:18-04:00"
  docs/phases/phase-01-configuracao-base/context.md: "2026-12-22T20:56:19-04:00"
  docs/phases/phase-02-auth/context.md: "2026-12-22T20:56:19-04:00"
  .claude/skills/testing-guide-nestjs-project/SKILL.md: "2026-12-22T20:56:18-04:00"
---

# phase-03-videos — Context

## Scope

**Phase name:** Fase 03 — Upload e Processamento de Vídeos

**Capabilities** (literal, `docs/project-plan.md`):

- Serviço de armazenamento de arquivos (vídeos e thumbnails)
- Serviço de processamento em segundo plano (filas)
- Upload de vídeos com suporte a arquivos de até 10GB sem impacto na performance
- Pré-cadastro automático do vídeo como rascunho ao iniciar o upload
- Processamento automático do vídeo após upload (extração de duração e metadados)
- Geração automática de thumbnail a partir de um frame do vídeo
- URL única por vídeo, sem conflito com outros vídeos
- Reprodução via streaming (sem necessidade de download completo)
- Download do vídeo pelo usuário

**Out of scope:** video editing, categories, visibility, draft publication, custom thumbnail, channel panel and public channel page (Fase 04); player page, view counting, suggestions and unlisted rules (Fase 05); any frontend.

**Deliverables:** upload de até 10GB funcional, processamento automático do vídeo, streaming funcionando, URLs únicas geradas.

**Affected subprojects:** `nestjs-project/`

**Deferred subprojects:** `next-frontend/` — the challenge statement limits this phase to the backend (API, worker and infrastructure).

**Sequencing notes:** Depends on Fase 01 and Fase 02.

**Neighbors (for boundary detection only):**

- **Phase 02:** Cadastro, Login e Gerenciamento de Conta
- **Phase 04:** Gerenciamento de Vídeos e Canal

## Decisions Index

| Ref | Source | Scope | Topic | Status | Decision | Libraries |
|-----|--------|-------|-------|--------|----------|-----------|
| phase-03-videos/TD-01 | phase | Backend | Queue technology | decided | A (BullMQ on Redis) | `bullmq`, `@nestjs/bullmq@^11`, `ioredis` |
| phase-03-videos/TD-02 | phase | Repo-wide | Object storage distribution for local development | decided | A (`pgsty/minio`, pinned) | — |
| phase-03-videos/TD-03 | phase | Backend | Bucket and object key organization | decided | A (one private bucket, keys grouped by video) | — |
| phase-03-videos/TD-04 | phase | Cross-layer | Upload strategy for files up to 10GB | decided | A (S3 multipart with presigned URLs) | `@aws-sdk/client-s3`, `@aws-sdk/s3-request-presigner` |
| phase-03-videos/TD-05 | phase | Backend | What triggers processing | decided | A (complete endpoint enqueues the job) | — |
| phase-03-videos/TD-06 | phase | Backend | Worker topology | decided | A (separate container, same codebase) | — |
| phase-03-videos/TD-07 | phase | Backend | Metadata extraction and thumbnail generation | decided | A (`child_process` over a presigned URL) | — |
| phase-03-videos/TD-08 | phase | Cross-layer | Unique video URL | decided | A (random short id from `node:crypto`) | — |
| phase-03-videos/TD-09 | phase | Cross-layer | Streaming and download delivery | decided | A (redirect to a short-lived presigned URL) | `@aws-sdk/s3-request-presigner` |
| phase-03-videos/TD-10 | phase | Backend | Status lifecycle and processing failure | decided | A (`draft → processing → ready / error`, retries in the queue) | — |
| phase-03-videos/TD-11 | phase | Cross-layer | Who can watch and download in this phase | decided | A (public by URL once `ready`) | — |
| phase-03-videos/TD-12 | phase | Backend | Cleanup of abandoned uploads | decided | A (expiry handled by the storage) | — |

_Source files:_

- phase-03-videos — `docs/decisions/technical-decisions-phase-03-videos.md` (scope_type: phase)

## Capability Coverage

| Capability (from project-plan.md) | Covered by |
|-----------------------------------|------------|
| Serviço de armazenamento de arquivos (vídeos e thumbnails) | phase-03-videos/TD-02, phase-03-videos/TD-03 |
| Serviço de processamento em segundo plano (filas) | phase-03-videos/TD-01, phase-03-videos/TD-06 |
| Upload de vídeos com suporte a arquivos de até 10GB sem impacto na performance | phase-03-videos/TD-04, phase-03-videos/TD-12 |
| Pré-cadastro automático do vídeo como rascunho ao iniciar o upload | phase-03-videos/TD-04, phase-03-videos/TD-10, phase-03-videos/TD-12 |
| Processamento automático do vídeo após upload (extração de duração e metadados) | phase-03-videos/TD-05, phase-03-videos/TD-07, phase-03-videos/TD-10 |
| Geração automática de thumbnail a partir de um frame do vídeo | phase-03-videos/TD-07 |
| URL única por vídeo, sem conflito com outros vídeos | phase-03-videos/TD-08 |
| Reprodução via streaming (sem necessidade de download completo) | phase-03-videos/TD-09, phase-03-videos/TD-11 |
| Download do vídeo pelo usuário | phase-03-videos/TD-09, phase-03-videos/TD-11 |

## Decisions Detail

### phase-03-videos/TD-01

**Recommendation:** Retries with backoff and long-running job handling come ready, with an official NestJS module on the installed major (11).

**Libraries:** `bullmq`, `@nestjs/bullmq@^11`, `ioredis`

### phase-03-videos/TD-02

**Recommendation:** It keeps MinIO as the statement requires and can be pinned; the application only speaks S3, so switching later is a Compose change.

**Libraries:** —

### phase-03-videos/TD-03

**Recommendation:** Both object types are private in this phase. Keys use the internal id, never the user's file name.

**Libraries:** —

### phase-03-videos/TD-04

**Recommendation:** No video byte touches the API, using only the storage that already exists. Limits to fix in the plan: 10 GiB maximum validated at creation and re-checked at completion, fixed part size within S3 bounds (5 MiB–5 GiB, at most 10,000 parts), and a short expiry for part URLs.

**Libraries:** `@aws-sdk/client-s3`, `@aws-sdk/s3-request-presigner`

**Revisions:**

- 2026-12-22 — The draft title is optional and defaults to the file name without extension. Rationale: keeps the upload start to one required step (validation AMB-1).
- 2026-12-22 — Any `video/*` content type is accepted; a file without a video stream ends in `error` during processing, and no format conversion happens. Rationale: `ffprobe` is the authority on what is a video (validation AMB-2).
- 2026-12-22 — Video routes get their own rate limit of 300 requests/minute per IP instead of the global 10. Rationale: a multipart upload issues many part-URL requests (validation ICC-1).

---

### phase-03-videos/TD-05

**Recommendation:** With multipart upload, completion is already an explicit API call. The plan must cover the failure between "status changed" and "job published" (the enqueue is not transactional).

**Libraries:** —

### phase-03-videos/TD-06

**Recommendation:** Matches the architecture diagram without duplicating code.

**Libraries:** —

### phase-03-videos/TD-07

**Recommendation:** Smallest dependency surface and no large temporary files.

**Libraries:** —

### phase-03-videos/TD-08

**Recommendation:** Short and unguessable; `nanoid` would do the same but its current major does not declare support for the project's Node version.

**Libraries:** —

### phase-03-videos/TD-09

**Recommendation:** Progressive playback with range requests, without loading the API. Formats the browser cannot play are not converted in this phase.

**Libraries:** `@aws-sdk/s3-request-presigner`

**Revisions:**

- 2026-12-22 — Stream and download routes use the same 300 requests/minute limit of the video routes. Rationale: players call the stream route repeatedly (validation ICC-1).

---

### phase-03-videos/TD-10

**Recommendation:** Transitions done with conditional updates so a redelivered job cannot move a `ready` video back.

**Libraries:** —

### phase-03-videos/TD-11

**Recommendation:** It satisfies the streaming and download capabilities as the product describes them, and Phase 04 can restrict it.

**Libraries:** —

### phase-03-videos/TD-12

**Recommendation:** Reclaims storage without new code. Deleting videos belongs to the management phase.

**Libraries:** —

## Inherited Decisions Detail

_Backend-relevant TDs only; TDs of the `phase-02-auth-frontend` slice are omitted because this phase has no frontend. `openapi-docs-nestjs` is an ad-hoc document included for its high correlation (the new endpoints must be documented)._

### phase-02-auth/TD-01

**Recommendation:** Argon2id — For a greenfield project in 2026, Argon2id is the OWASP-recommended choice. The native build dependency is a one-time Docker setup cost. The project has no legacy constraints favoring bcrypt. OWASP minimum: 19MiB memory, 2 iterations.

**Libraries:** `argon2@^0.41.x`

### phase-02-auth/TD-02

**Recommendation:** Option A (@nestjs/passport) — The project plan includes only email/password auth for now, but the plugin architecture costs little and future phases may add social login. Aligns with official NestJS docs, making onboarding and maintenance easier.

**Note:** Decision deliberately diverged from the Recommendation during implementation — custom guards were preferred over `@nestjs/passport` to keep the dependency surface smaller; social login is not on the near-term roadmap, so the plugin-architecture benefit did not justify the extra abstraction layer.

**Libraries:** `@nestjs/jwt@^11.0.0`

### phase-02-auth/TD-03

**Recommendation:** Option A (Refresh Token Rotation) — Provides the strongest security model with automatic theft detection. The DB write overhead is acceptable for a video platform (auth refresh is infrequent vs. video operations). PostgreSQL is already in the stack, so no new infrastructure needed. Race conditions can be mitigated with a short grace period for the old token.

**Libraries:** —

### phase-02-auth/TD-04

**Recommendation:** Option B (Random Opaque Tokens in DB) — Revocability is important: when a user requests a new password reset, previous tokens should be invalidated. The DB table is trivial to implement, and the tokens table can also serve future needs (e.g., API keys). Keeps email tokens decoupled from the JWT auth system.

**Libraries:** —

### phase-02-auth/TD-05

**Recommendation:** Option A (@nestjs-modules/mailer) — Best NestJS integration with minimal boilerplate. Supports SMTP (matching the architecture diagram), works with MailHog/Mailpit for local development without external dependencies, and scales to any SMTP provider in production. Template engine support (Handlebars) simplifies email formatting. No vendor lock-in.

**Libraries:** `@nestjs-modules/mailer@^2.x`, `handlebars@^4.x`

### phase-02-auth/TD-06

**Recommendation:** Option A (class-validator + class-transformer) — This is a backend-only project (no shared schemas with frontend), so Zod's single-source-of-truth advantage is less impactful. class-validator is the documented NestJS approach, and the project already uses decorators extensively (TypeORM entities, NestJS DI). Fewer integration surprises with NestJS 11.

**Libraries:** `class-validator@^0.14.x`, `class-transformer@^0.5.x`

### phase-02-auth/TD-07

**Recommendation:** Option A (Custom Domain Exception Filter) — Provides machine-readable error codes that the Next.js frontend can switch on, without the overhead of RFC 9457's URI-based type system. The project is single-consumer (first-party frontend), so a simple `{ statusCode, error, message }` format with domain codes balances clarity and simplicity. The custom filter cost is low — two small files.

**Libraries:** —

### phase-02-auth/TD-08

**Recommendation:** Option A (@nestjs/throttler) — Native NestJS integration is decisive: the guard system allows scoping rate limiting to `AuthModule` only via module-level `APP_GUARD`, with `@SkipThrottle()` for exemptions. The project is single-instance with no distributed requirements, so in-memory storage is sufficient. Using express-rate-limit would bypass NestJS's DI and guard lifecycle for no clear benefit.

**Libraries:** `@nestjs/throttler@^6.x`

### phase-02-auth/TD-09

**Recommendation:** Option B (Opaque) — Since DB lookup is mandatory (TD-03), JWT signature adds no security value. Opaque tokens are shorter, leak no data, and are simpler to generate.

**Note:** Decision deliberately diverged from the Recommendation — JWT was kept to reuse the access-token signing/verification infrastructure (`@nestjs/jwt`), trading token size and base64-readability for a single token format across the codebase.

**Libraries:** `@nestjs/jwt@^11.0.0`

### phase-02-auth/TD-10

**Recommendation:** Option A — The platform is a video sharing service with URL-based channel handles. A strict `[a-z0-9_]` allowlist is the simplest and most portable choice: no extra dependencies, no edge cases around hyphen positioning, and the `user_<random>` fallback provides a valid handle even for extreme email prefixes. Hyphens can always be added in a future iteration if user feedback justifies it.

**Libraries:** —

### phase-01-configuracao-base/TD-01

**Recommendation:** Option A (@nestjs/config) — Official, core-team-maintained, guaranteed NestJS 11 compatibility. The `registerAs()` factory pattern solves the TypeORM CLI sharing problem.

**Libraries:** `@nestjs/config@^4.x`

### phase-01-configuracao-base/TD-02

**Recommendation:** Option A (Joi) — First-class integration with `@nestjs/config` via `validationSchema`, zero custom wiring, native string-to-number coercion.

**Libraries:** `joi@^17.x`

### phase-01-configuracao-base/TD-03

**Recommendation:** Option B (Namespaced/grouped with registerAs) — Clear file boundaries per domain, typed injection via `ConfigType<typeof xxxConfig>`, natural scalability. The `registerAs()` factory is dual-purpose: DI token + plain importable function.

**Libraries:** —

### phase-01-configuracao-base/TD-04

**Recommendation:** Option A (Shared registerAs factory) — `data-source.ts` imports the factory, calls `dotenv.config()`, then calls the factory. Zero duplication, minimal code, no extra abstraction.

**Libraries:** `dotenv` (transitive via `@nestjs/config`)

### openapi-docs-nestjs/TD-01

**Recommendation:** **Option A (`@nestjs/swagger`)** — é a única opção que preserva as decisões anteriores (`class-validator` em TD-06 de phase-02-auth) sem re-platform; o CLI plugin com `classValidatorShim: true` aproveita os decoradores `class-validator` existentes para inferir schemas, mantendo o boilerplate baixo. Nestia tem mérito técnico real mas o custo de migração do stack de validação inviabiliza-a sem uma decisão upstream de supersede de TD-06. Manual authoring é descartado.

**Libraries:** @nestjs/swagger

### openapi-docs-nestjs/TD-02

**Recommendation:** **Option C (Ambos)** — o custo marginal sobre Option A é apenas um npm script (~15 linhas) e o benefício é uma fundação correta para futura integração FE (codegen offline) sem perder a UI interativa que dev/QA usam. Option B sozinho pune a experiência de desenvolvimento em dev/local; Option A sozinho compromete o pipeline de codegen futuro. Combinar é dominante.

**Libraries:** —

### openapi-docs-nestjs/TD-03

**Recommendation:** **Option B (Apenas em dev/staging)** — alinha com a postura defensiva já estabelecida em phase 02 e não compromete consumidores legítimos (o `openapi.json` commitado em TD-02 cumpre o papel de "spec consultável fora da UI"). Re-abrir como Option A ou C é trivial no futuro se um caso de uso de API pública aparecer.

**Libraries:** —

## Inherited Conventions

- Backend config uses `@nestjs/config` with namespaced `registerAs(name, () => ({...}))` factories — one file per domain in `src/config/`. _(from phase 01)_
- Env variables are validated by a Joi schema in `src/config/env.validation.ts`, passed to `ConfigModule.forRoot({ validationSchema, validationOptions: { allowUnknown: true, abortEarly: false } })`. _(from phase 01)_
- Config is injected into modules via `ConfigType<typeof xxxConfig>` and `@Inject(xxxConfig.KEY)`; the same factory is importable as a plain function for non-DI contexts (e.g., TypeORM CLI). _(from phase 01)_
- `data-source.ts` loads `.env` via `import 'dotenv/config'` at the top, then imports `databaseConfig` and calls it as a plain function. _(from phase 01)_
- Database connection parameters (host, port, etc.) are sourced from a single `databaseConfig` factory — never duplicated between `AppModule` and `data-source.ts`. _(from phase 01)_
- `TypeOrmModule.forRootAsync` is used (not `forRoot`), with `imports: [ConfigModule]`, `inject: [databaseConfig.KEY]`, `useFactory` returning options including `autoLoadEntities: true`, `synchronize: false`. _(from phase 01)_
- Domain errors extend `DomainException` and are mapped by the global filter to `{ statusCode, error, message }`; services never throw HTTP exceptions. _(from phase 02)_
- Global `ValidationPipe` (`whitelist`, `forbidNonWhitelisted`, `transform`); every endpoint is JWT-protected by default and opts out with `@Public()`. _(from phase 02)_
- Each domain owns its module, entities and services; a service never creates entities of another domain. _(from phase 02)_
- Test suffixes: `*.spec.ts` (no I/O), `*.integration-spec.ts` (real infra), `test/*.e2e-spec.ts`; suites share one database and run with `--runInBand`. _(from phase 02)_
- Schema changes go through TypeORM migrations in `src/database/migrations/`; a migration runner integration test verifies apply and revert. _(from phase 02)_
- Docker Compose service names are used as hosts; every npm/node command runs inside the `nestjs-api` container. _(from phase 01)_

## Inherited Deferred Capabilities

| Capability | Status | Origin phase | Rationale |
|-----------|--------|--------------|-----------|
| Telas de frontend | deferred | phase-01-configuracao-base | `next-frontend/` was not initialized; UI surfaces start in a later phase. |
| Telas de cadastro, login, confirmação de conta e recuperação de senha | deferred | phase-02-auth | Delivered later by the `phase-02-auth-frontend` slice. |

## Non-UI / Deferred Capabilities

_None._

## Testing Requirements

### nestjs-project

| Artifact type | Required layers |
|---------------|-----------------|
| Entity | Integration: constraints, defaults |
| Service with branching + DB | Unit (mock repo) + Integration (real DB) |
| Service with DB only | Integration |
| Service with side-effect dependency (storage, queue, email) | Integration against the real service |
| Module with configured imports | Unit: compilation test |
| Controller | E2E only |
| DTO | E2E: one validation wiring test per endpoint |
| Guard | E2E (+ Unit if complex) |
| Exception filter | Unit + E2E |
| Pipe / Interceptor | Unit and/or E2E |

Object storage and queue tests run against the real Compose services (phase-03-videos/TD-01, TD-02). This supersedes the local-filesystem note in the testing guide (`references/external-systems.md`).
