# phase-03-videos — Progress

**Status:** completed
**SIs:** 10/10 completed

### SI-03.1 — Dependencies, Configuration and Infrastructure Services
- **Status:** completed
- **Tests:** no new tests; unit/integration and e2e suites pass (154 / 52)
- **Observations:** Baseline suites failed before this phase (5 s hook timeout on the Windows bind mount); fixed by `testTimeout: 60000`. MinIO uses the community image `pgsty/minio` because `minio/minio` is no longer published.

### SI-03.2 — Storage Module
- **Status:** completed
- **Tests:** 5 passing (`src/storage`)
- **Observations:** —

### SI-03.3 — Video Entity and Migration
- **Status:** completed
- **Tests:** video entity 5 passing; migrations 2 passing
- **Observations:** `VideosCoreModule` moved here from SI-03.4: the app does not boot when `Channel` points to an unregistered entity. Existing specs gained `Video` in their entity lists. The migrations test was already failing before this phase (leftover enum type).

### SI-03.4 — Video Domain Core
- **Status:** completed
- **Tests:** public id 2, lifecycle 5, core module 1, channels findByUserId (39 passing in `src/videos` + `src/channels`)
- **Observations:** —

### SI-03.5 — Processing Queue Producer
- **Status:** completed
- **Tests:** 2 passing (`video-processing.producer`)
- **Observations:** `removeOnFail: true` so that a completion retry can republish the same job id.

### SI-03.6 — Upload Initiation with Draft Pre-registration
- **Status:** completed
- **Tests:** covered by `video-upload.service` unit and integration specs and `test/videos.e2e-spec.ts` (13 passing)
- **Observations:** Added `test/support/e2e-app.ts` shared by the video e2e specs.

### SI-03.7 — Part URLs, Resume and Completion
- **Status:** completed
- **Tests:** unit specs of completion, ownership and expiry; e2e of upload, resume and completion
- **Observations:** Storage `EntityTooSmall` is reported as `UPLOAD_SIZE_MISMATCH`.

### SI-03.8 — Video Data, Streaming and Download
- **Status:** completed
- **Tests:** `videos.service` unit 3 passing; e2e of details, 206 range, attachment download and thumbnail
- **Observations:** The e2e marks videos ready through the lifecycle service; the real worker is exercised in SI-03.9 and SI-03.10.

### SI-03.9 — Video Worker
- **Status:** completed
- **Tests:** 17 passing (media service 7, processor unit 7 and integration 2, worker module 1)
- **Observations:** Smoke run on the Compose `video-worker` container: upload reached `ready`. ffmpeg input is restricted to network protocols and container formats (uploaded playlists are rejected). A file whose container reports no duration ends in `error`.

### SI-03.10 — End-to-End Flow and Documentation
- **Status:** completed
- **Tests:** 2 passing (`test/video-processing.e2e-spec.ts`: ready with identical stream and download bytes; invalid file ends in `error`)
- **Observations:** `openapi.json` exported; `CLAUDE.md` files, testing guide notes and architecture diagram updated.

