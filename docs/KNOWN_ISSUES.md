# Known Issues and Boundaries

Verify current source/configuration before acting; this file records known limitations, not a substitute for inspection.

## Current security and backend limitations

- Django settings contain hardcoded local secrets and DEBUG configuration; configuration hardening/rotation is separate authorized work. TOTP secrets are stored as a plain database field; there is no recovery-code workflow.
- Default Django cache is process-local and unsuitable for multi-worker 2FA. A deployment needs a shared cache with atomic `add`/`incr`; a Celery/Redis broker does not configure Django's cache.
- JWTs are stored in browser localStorage and remain exposed to XSS. Private uploads have format checks. Production use requires malware scanning with quarantine, request-size limits before multipart parsing, and storage quotas. [Security requirements](SECURITY.md)
- Moderation uses the API and an explicit `contracts.moderate_dispute` grant. Operational moderator assignment and the management dashboard remain deferred. [Dispute access](SECURITY.md#dispute-access)
- Direct ORM and SQL writes can bypass marketplace services. Run `python manage.py audit_marketplace` from `Backend/core` to inspect historical lifecycle inconsistencies before deciding how to address individual records.

## Frontend and product

- The binary proposal stylesheet has been recovered; production build and all 39 mocked production-preview regressions pass. Only the final default-delivery explanation and cover-letter feedback styles required reconstruction, so their original spacing cannot be guaranteed. An isolated blank-page startup timeout under Vite development mode remains unconfirmed; its three focused traced reruns passed. Use the opt-in Chrome production-preview configuration because installed Edge 111 lacks a required API. See [recovery provenance, results and commands](ENVIRONMENT_RECOVERY.md), including navigation repetitions and deferred Redis checks.

- [`Frontend/UI-NOTES.md`](../Frontend/UI-NOTES.md) documents current design and workflow behavior, fixture-based test boundaries, lint findings, and follow-up priorities. Confirm time-sensitive details against source before relying on them.
- Playwright fixtures mostly intercept APIs: they test frontend flows, not backend permissions, database integrity, email delivery or payments. `two-factor-live.spec.js` is opt-in and creates/deletes a temporary account; run only against a confirmed disposable/local database, never production.
- Marketplace filtering currently loads the collection before client-side filtering; consider server-side pagination/filtering when volume warrants it. Dashboard counts include paginated results.
- The delivery and approval API is available. Both dashboards open a shared contract workspace with private delivery history and version-specific reviews. File selection uses the documented default limits; the server enforces deployment-specific restrictions. Activity includes only recorded events. Nonparticipant actor names are unavailable in the activity response. Freelancer deadline totals initially cover a bounded preview because the API exposes plans per contract. Load more details to complete the count. Contract support loads cancellation history in pages of 20. A request can change in another session; conflicting decisions refresh the workspace. Marketplace ratings, payments, time tracking and messaging remain outside the current UI. Contract value is not paid earnings.
- During workspace acceptance, one mocked marketplace run timed out waiting for the initial proposal dialog. Three focused repetitions passed without changes; the cause remains unconfirmed. The production build still reports the existing main-chunk size warning.

- Account-view schema inference and enum naming diagnostics remain.

## Documentation and verification cautions

- Treat current source and committed migrations as authoritative. Use [project status](../PROJECT_STATUS.md) for the phase checkpoint.
- The Phase 2.5D dispute races use separate PostgreSQL connections and verify the persisted outcome for whichever operation wins. They do not force both lock-acquisition orders for each race. The live browser conflict scenario verifies recovery from an HTTP 409 after a stale confirmation.
- Do not deploy, reintroduce Render configuration, publish data, send real email, or enable external services without explicit request. Do not reset a development database or install dependencies to make checks pass.

## Historical verification records

Each record describes the implementation and test environment at that checkpoint.

### Phases 1 and 1.5 local verification (2026-12-07)

The owner authorized removal of disposable Job 2 and Bid 1. A single transaction checked the deletion cascade and removed those records, one job-category link and three job-skill links. The subsequent marketplace audit scanned 10 jobs and reported zero inconsistencies.

All migrations including `jobs.0005_positive_proposal_duration` are applied. Django reported no model drift or system-check issues. All 32 PostgreSQL backend tests passed, including competing hires, rollback, access control, account security and validation. The declared dependencies were installed in the project virtual environment and `pip check` passed.

A temporary local Redis server answered PING. A Celery worker on an isolated queue executed the registered hiring task with nonexistent record IDs. A separate controlled task sent one message via Django's configured SMTP backend to the sender's own mailbox. A read-only inbox search confirmed receipt by its unique marker. Normal hiring notifications still require a running broker and worker. The hiring task suppresses individual email errors, so its success status alone cannot confirm delivery to either participant.

During test teardown a Celery result object retried its Redis connection after the temporary server stopped. Both task results and the inbox receipt had already been verified.

### Phase 2.1A local verification (2026-12-09)

Migrations 0006–0008 succeeded first on a separate PostgreSQL database restored from a development dump, then on development under a marketplace write lock. Both had 10 jobs, 7 imported proposal versions with single milestones, 5 pinned contracts and zero marketplace audit findings. Checksums over all pre-existing job, bid and contract fields matched before and after each migration. The rehearsal copy and temporary archive were removed.

All 39 PostgreSQL backend tests passed, including upgrades from 0005, rejection of an inconsistent contract, snapshot immutability and competing hires. Django system and migration checks passed. The focused Playwright hiring test passed with mocked API responses. At Phase 2.1A, the proposal form created one milestone and custom plans were available through the API. The current form defaults to one milestone and supports custom plans. Legacy PATCH clients that omit a version ID cannot detect another edit made since they last read the proposal where the API allows the omission. [Current proposal UI](../Frontend/UI-NOTES.md#data-and-actions)

### Phase 2.1B local verification (2026-12-10)

Migration 0009 succeeded on a restored PostgreSQL copy and on local development. Both audits scanned 10 jobs with zero findings. No historical negotiation rounds were generated. All 50 backend tests passed. Django system and migration checks passed. The tests exercise negotiation and hiring on separate PostgreSQL connections, participant privacy, history retention, and transaction rollback. At the Phase 2.1B release negotiation was API-only. Phase 2.1C adds the participant workflow to the job-detail drawer. See [frontend verification instructions](../Frontend/UI-NOTES.md) for the isolated PostgreSQL browser test.

### Phase 2.1D local verification (2026-12-10)

Migration 0010 was rehearsed on a restored PostgreSQL copy and applied to development. Checksums over every pre-existing field matched for 10 jobs, 7 bids, 7 proposal versions, 7 proposed milestones and 5 contracts. Development had zero negotiation rounds. A separate migration test covered a resolved round. Both audits reported zero findings.

All 59 backend tests and 23 mocked browser tests passed. The live browser workflow used two synthetic accounts and a disposable PostgreSQL database. It completed two negotiation rounds, pinned version 4 at hiring and captured one hiring email in memory. Django system and migration checks, the production build and the diff whitespace check passed. The OpenAPI document validated and marketplace UUID fields and path parameters were checked. Existing account-view schema inference diagnostics and the Vite main-chunk size warning remain.

Numeric marketplace links expire at cutover. Development avatar URLs are served by Django's media handler. Private attachments require permission-checked downloads. Signup and recovery use generic responses, but synchronous email can still affect response time.

### Phase 2.2 local verification (2026-12-10)

The execution migration ran on a restored PostgreSQL copy before local development. Five contracts produced five milestones: two open, two closed with completed contracts and one cancelled with its contract. Each hire predated its imported proposal baseline, so all five milestone deadlines are unknown. Both audits scanned 10 jobs with zero findings. Checksums over every original field, including UUIDs, matched across all six marketplace tables.

All 68 PostgreSQL backend tests passed, including upgrade rollback, known-UUID access denials, concurrent hiring, negotiated snapshots and the execution write failure path. Sixteen mocked browser regressions passed. The separate live browser workflow negotiated twice, hired pinned version 4 and captured one hiring email in memory. OpenAPI validation covered both read endpoints, their UUID fields and the paginated list shape. Existing schema diagnostics for account views remain. The execution API currently uses the agreed scope as its title and records only contract-level closure outcomes.

### Phase 2.3 local verification (2026-12-11)

The delivery migration ran on a restored PostgreSQL copy and then on development. All seven existing marketplace tables matched their pre-migration checksums. The five existing milestones retained their outcomes and no delivery history was generated. The marketplace audit found zero inconsistencies across 10 jobs. The private storage audit reported zero orphan or missing objects.

All 79 PostgreSQL backend tests passed, including concurrent submissions, competing reviews, cancellation versus approval, private downloads and storage cleanup. All 16 mocked workspace regressions passed. The separate live browser workflow covered negotiation and hiring with in-memory email. The new delivery operations were tested through DRF. Django system and migration checks passed. OpenAPI validation covered UUIDs, multipart uploads and binary downloads. Account-view schema inference and enum naming diagnostics remain.

### Phase 2.4A local verification (2026-12-11)

Migration contracts.0003_mutual_cancellation ran on a separate PostgreSQL restore and then on development. Checksums matched for all existing columns of 11 marketplace tables, including six contracts, seven execution milestones and one activity. No cancellation history was generated. Both marketplace audits reported zero findings across 10 jobs.

All 87 PostgreSQL tests passed, including simultaneous cancellation requests, final approval versus cancellation, stale responses, partial approvals and rollback. All 16 mocked Playwright workspace regressions passed. DRF tests exercised the new API. Django system and migration checks passed. OpenAPI validation covered the cancellation UUIDs, paginated history and withdrawal operation. Schema inference diagnostics for 11 account views and enum naming warnings remain.

### Phase 2.4B local verification (2026-12-11)

Migration contracts.0004_disputes ran first on a separate PostgreSQL restore and then on development. The original columns of all 12 marketplace tables retained matching checksums. No disputes, evidence or moderator assignments were created. The marketplace audit found zero inconsistencies across 10 jobs. The private file audit reported zero orphaned or missing files and zero unexpected directories. Development had no attachment rows. Private file behavior was tested with temporary files.

All 99 PostgreSQL backend tests passed. Five dispute races used separate connections to cover duplicate openings, final approval, cancellation approval, competing moderator decisions and new evidence during resolution. All 16 mocked workspace regressions passed. Django checks and migration checks passed. OpenAPI validation covered eight dispute paths, public UUID references and private downloads. Eleven account views still have schema inference diagnostics and enum naming warnings remain.

Participants can open disputes, submit evidence and read decisions in Contract support. Moderator operations remain API-only. Workspace refresh retrieves changes made in another session. Grant the dedicated permission explicitly before using moderation. See [Security](SECURITY.md) for private file restrictions and production scanning requirements.

## Phase 3 readiness

- The Notifications history supports individual read acknowledgements. The API has no mark-all-read operation. Negotiation links open the proposal's negotiation history.
- Operational acceptance is blocked on a real Redis broker, independent Celery workers and Beat. Neither loopback address answered on port 6379 and no Redis server executable was found in the checked Windows paths or either installed WSL distribution. The local eager settings do not exercise the broker or scheduler. Review the [hiring cutover](ARCHITECTURE.md#notification-api-and-email-delivery) before deploying the new writer. Production email delivery is deferred to Phase 7. [Acceptance record](ENVIRONMENT_RECOVERY.md#phase-34-acceptance)
- Polling shares token refresh within a browser tab. SMTP cannot guarantee exactly-once delivery, even with unique email intent in PostgreSQL.
