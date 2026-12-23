# phase-03-videos — Progress

**Status:** in_progress
**SIs:** 5/10 completed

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
- **Status:** pending
- **Tests:** —
- **Observations:** —

### SI-03.7 — Part URLs, Resume and Completion
- **Status:** pending
- **Tests:** —
- **Observations:** —

### SI-03.8 — Video Data, Streaming and Download
- **Status:** pending
- **Tests:** —
- **Observations:** —

### SI-03.9 — Video Worker
- **Status:** pending
- **Tests:** —
- **Observations:** —

### SI-03.10 — End-to-End Flow and Documentation
- **Status:** pending
- **Tests:** —
- **Observations:** —

