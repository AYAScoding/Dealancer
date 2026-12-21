# Dealancer Architecture

## System shape

Dealancer is a local-first, two-sided freelancing marketplace and a senior software engineering graduation project built primarily by one student. It is a React SPA backed by a Django REST Framework modular monolith and PostgreSQL. Optimize for a complete, secure, maintainable application within a realistic academic timeline, not enterprise-scale hypothetical traffic. Follow KISS/YAGNI: choose the simplest reliable solution, keep the monolith, and add patterns, layers, infrastructure, caching, queues or dependencies only for concrete requirements. Preserve security and data integrity. Dealancer is not a payment processor.

## Code ownership

- `Frontend/src/App.jsx`: public/protected routes; `context/AuthContext.jsx`: login, logout, current user and JWT lifecycle; `components/AppShell.jsx`: role-aware shell and navigation.
- `Frontend/src/components/ui.jsx`: shared accessible UI primitives; `src/index.css`: design tokens, themes, responsive rules and reduced motion; `src/services/`: shared Axios, pagination and error helpers; `src/pages/`: application screens.
- `Backend/core/core/`: Django settings, root URLs, WSGI/ASGI and Celery configuration.
- `Backend/core/users/`: UUID/email user, roles, profiles, skill taxonomy, auth/TOTP and profile-photo upload.
- `Backend/core/jobs/`: jobs, bids, contracts, filters, permissions and hiring notification tasks.
- `Backend/core/contracts/` owns execution milestones, submissions, private attachments, reviews, cancellations, disputes and activity. The Contract model and its participant-scoped viewset live in jobs.
- PostgreSQL ORM models and committed migrations define the schema. API roots include `/api/auth/`, `/api/jobs/`, `/api/bids/`, `/api/contracts/`, nested contract dispute history, `/api/disputes/`, categories and skills; schema/docs are `/api/schema/` and `/api/docs/`.

Participant workspaces use the public bid UUID at `/proposals/:id` and the public contract UUID at `/contracts/:id`. Job details link to the freelancer-only creation workspace at `/jobs/:id/proposal/new`, keyed by the public job UUID. These workspaces use the shared authenticated API client.

For UI states, theme behavior, current screens and mock-based frontend coverage, see [`Frontend/UI-NOTES.md`](../Frontend/UI-NOTES.md). It documents frontend details; verify current code before relying on any statement that may have changed.

## Design boundaries

- Keep React state local to components; keep shared authentication in `AuthContext`. Extract hooks/components for real duplication, not speculative frameworks.
- In DRF, views own request/response behavior and permissions, serializers validate input, and models/migrations enforce persistence constraints. Extract small services within the owning Django app when multi-model workflows grow or are reused; do not add a generic repository layer.
- Marketplace API writes affecting an existing job or its proposals acquire the job row lock first. The legacy status routes use the transition service in `jobs/services.py`, which permits only cancellation of an open, unhired job. Hiring registers its email task after commit. Use ORM composition and related-object loading (`select_related`, `prefetch_related`, annotations) to avoid N+1 queries and unbounded collection loading. Coordinate pagination changes with frontend counts.
- Preserve nested read fields and ID-array writes in serializers. Use `services/api.js`, shared UI exports, Lucide, existing theme tokens and responsive/accessibility conventions.
- Add additive migrations only. Do not rewrite applied migration history, silently switch databases, or reset user data. Check related rows/cascades and rollback/data implications before schema changes.

## Workflow and verification

Important integrations follow the actual architecture: frontend request → shared Axios client → DRF view/permission → serializer validation → ORM transaction/constraints → structured response. External task/email dispatch should occur after a successful transaction commit. UI fixture tests prove UI behavior, not backend authorization or persistence; use backend tests for those guarantees. Use [BUSINESS_RULES.md](BUSINESS_RULES.md) for workflow invariants and [SECURITY.md](SECURITY.md) for access-control requirements.

## Local backend setup

For the restored Windows machine, use the explicit no-email/no-Redis verification configuration and commands in [Environment recovery](ENVIRONMENT_RECOVERY.md). Normal application settings are unchanged.

Use Python 3.13 (the verified local version) and a virtual environment. From `Backend/core`, run `python -m pip install -r requirements.txt`. The local PostgreSQL server must match the database configuration in `core/settings.py`. Django's test runner needs a local database role with permission to create a disposable test database.

Supply `FRONTEND_URL`, `EMAIL_HOST_USER`, `EMAIL_HOST_PASSWORD`, and `DEFAULT_FROM_EMAIL` through the local environment or an untracked `Backend/core/.env`. Marketplace email delivery needs a Redis broker, Celery worker and one Beat scheduler. For local single-process development, start separate processes from `Backend/core` with `python -m celery -A core worker --pool=solo` and `python -m celery -A core beat`. Use a file or in-memory email backend for synthetic tests. See the [hiring cutover](#notification-api-and-email-delivery) before enabling a worker on an existing environment.

For existing databases, rehearse schema changes on a separate local copy before upgrading. Run the audit using code matching the installed schema. Apply migrations with `python manage.py migrate`, check the resulting data with `python manage.py audit_marketplace`, and run the backend suite with `python manage.py test`. Marketplace admin pages allow inspection. The API services own lifecycle changes.

### Proposal storage

`Bid` identifies one application. Its current-version pointer permits joined reads of flat API fields and ordered milestones. The original term columns remain synchronized compatibility mirrors. Submission and PATCH publish complete snapshots within the job-locked transaction. PostgreSQL triggers block updates and deletes of snapshot rows and prevent appending milestones to an already published version. The contract stores a protected version reference together with its original accepted-bid link and amount.

Migrations 0006–0008 expand the schema, import one baseline per existing bid, verify and pin existing contracts, then require the pin and protect history. The import timestamp records when the baseline was captured. Earlier revisions and original milestone breakdowns cannot be reconstructed. Run these migrations in a maintenance window with marketplace writers stopped or locked. Rolling back the new tables after live revisions would discard history; use a verified backup when rolling back an upgrade.

### Negotiation

`jobs/negotiations.py` acquires the shared job lock before validating a participant, round, and proposal snapshot. Counteroffers use the existing proposal publisher. The round and snapshot commit together. Responses and client reviews use explicit transitions independently of bid status. The latest round ID distinguishes two agreements even if both reference the same proposal version.

Migration 0009 adds negotiation storage without backfilling existing bids. PostgreSQL enforces one unresolved round per bid and protects request evidence, recorded responses, and terminal rows against editing or deletion. The admin provides inspection access. The marketplace audit checks round/version ownership, response and state consistency, unresolved rounds on closed or stale proposals, and agreement eligibility for negotiated hires.

## Public marketplace identifiers

Migration 0010 adds a unique UUID v4 column to each of the six marketplace tables. A PostgreSQL default supplies a separate UUID for each existing row as the column is added. This preserves timestamps, foreign keys and published history without disabling the immutability triggers. The database prevents later changes to the identifier.

The API keeps the existing resource paths and field names, including ID, job, proposal_version_id and negotiation_id. Clients must treat business identifiers as UUID strings. Nested milestones also expose an ID. Their display order comes from position. Views look up resources within the caller's permitted queryset. The hiring and negotiation services retain the internal job key for locking and compare the submitted public references with the eligible records under that lock. The audit uses public IDs in operator-facing findings.

Upgrade the database, backend and frontend together. Old numeric bookmarks and cached resource references expire at cutover. Users can retrieve new links from their dashboard. Reversing 0010 removes issued public IDs, so restore a backup if published links must survive rollback. The access policy and rules for future entities are in [Security](SECURITY.md).

## Contract execution

The contracts app owns execution milestones, submission versions, attachments, reviews, cancellation requests, disputes, evidence and activity. Contract, hiring and the participant-scoped contract viewset remain in jobs. Hiring pins the proposal, creates the contract and copies every source milestone in the existing job-locked transaction. Cancellation and final approval share the same job lock as hiring. PostgreSQL enforces a unique source, a unique position per contract, immutable terms and public identity, and prevents deletion. The admin is inspection-only.

Participant reads use GET /api/contracts/{contract_uuid}/milestones/ (50 per page, position order) and GET /api/contracts/{contract_uuid}/milestones/{milestone_uuid}/. The contract is resolved within the caller's queryset before the child is looked up. Each item includes its public id, contract and source_milestone UUIDs, agreed text and allocation, position, deadline, status and deadline_state. Deadline state is UPCOMING, OVERDUE, UNKNOWN or CLOSED. The existing contract response still returns the hired proposal's milestones in its original shape.

Apply contracts.0001_initial during a maintenance window with old marketplace writers stopped until the updated backend is running. It verifies historical hires and negotiations, copies the pinned plan, and aborts atomically on inconsistent evidence. The marketplace audit uses the same PostgreSQL consistency function to check each contract within its existing read-only snapshot. Back up before rollback. Removing the execution table discards issued execution UUIDs. See [business rules](BUSINESS_RULES.md) for deadline provenance and terminal status semantics.

## Delivery API

ContractViewSet scopes the contract to the authenticated participant. Its DeliveryActions mixin resolves milestones, submissions and attachments through that parent. Every path parameter below is a public UUID. Start at /api/contracts/{contract_uuid}/.

| Method and relative path | Behavior |
| --- | --- |
| GET activity/ | Newest events first, 20 per page |
| GET milestones/{milestone_uuid}/submissions/ | Newest versions first, 20 per page, including review and attachment metadata |
| POST milestones/{milestone_uuid}/submissions/ | Send description, optional links and files, and previous_submission_id when resubmitting |
| GET milestones/{milestone_uuid}/submissions/{submission_uuid}/ | Read an exact version |
| POST milestones/{milestone_uuid}/submissions/{submission_uuid}/review/ | Send version, decision (APPROVE or REQUEST_REVISION) and comment for revisions |
| GET milestones/{milestone_uuid}/submissions/{submission_uuid}/attachments/{attachment_uuid}/download/ | Participant-only binary download |

Use JSON for text and link submissions, or multipart form data with repeated files and links fields. A successful submission or review returns 201. Version numbers are local to the milestone. Milestone, submission and activity history remain available after closure.

The service stages private files before taking the shared job lock. It then verifies the participant, contract, milestone and current version again and commits evidence, activity and status changes together. A failed operation attempts to remove its staged objects. File storage and PostgreSQL have separate failure modes. Follow [Security](SECURITY.md) for recovery checks and deployment requirements.

Migration contracts.0002_deliveries preserves the existing agreements and terminal outcomes. PostgreSQL constrains version order, review identity, execution status and append-only evidence. The marketplace audit checks submission sequences, reviews, attachment counts and activity against the original plan. Stop old writers during migration and back up the database together with private files before any rollback.

## Mutual cancellation API

All routes below start at /api/contracts/{contract_uuid}/ and require a contract participant. Each request UUID identifies one cancellation attempt. History remains readable after closure.

| Method and path | Request and result |
| --- | --- |
| GET cancellations/ | Newest first, 20 per page |
| POST cancellations/ | Required reason, returns 201 with the pending request |
| POST cancellations/{request_uuid}/respond/ | APPROVE or DECLINE in decision, optional comment, returns 200 |
| POST cancellations/{request_uuid}/withdraw/ | No body, returns 200 |

Reason and comment each allow up to 5,000 characters. The response includes id, contract, requester_id, reason, status, responder_id, response_comment, created_at and resolved_at. Activity links to the request through cancellation_request_id. A wrong participant action returns 403, an inaccessible parent or mismatched child returns 404, and stale or conflicting state returns 409.

The cancellation service in contracts/cancellations.py takes the same job row lock as review and hiring, then reloads the contract and checks the exact request. A resolution, all affected statuses and activity commit together. Final approval expires any pending request inside the completion transaction. See [business rules](BUSINESS_RULES.md) for outcomes.

Migration contracts.0003_mutual_cancellation preserves prior activity and adds no historical requests. The partial unique constraint prevents duplicate pending requests. PostgreSQL protects request history. With contracts.0004_disputes, cancellation of an active contract requires either an approved mutual request or a recorded CANCEL ruling by an independent authorized moderator. The marketplace audit checks participants, parent status and linked events in the same snapshot as delivery evidence. Stop old writers during upgrade. Once new events exist, use a verified backup for rollback because the previous schema cannot represent them.

## Dispute API

Participants open cases and read contract history through /api/contracts/{contract_uuid}/disputes/. POST accepts reason, description (up to 10,000 characters), optional milestone_id and optional cancellation_request_id. GET returns paginated history. GET /api/disputes/ returns the caller's cases or the authorized moderator queue. Lists are newest first, 20 per page.

All paths below start at /api/disputes/{dispute_uuid}/. Every resource identifier is a public UUID.

| Method and path | Behavior |
| --- | --- |
| GET the dispute root | Case, participants, referenced cancellation, milestone and pinned submission when present |
| GET or POST statements/ | List evidence or add text (up to 10,000 characters) and optional repeated multipart files |
| GET statements/{statement_uuid}/attachments/{attachment_uuid}/download/ | Download evidence through its parent statement |
| GET submissions/{submission_uuid}/attachments/{attachment_uuid}/download/ | Download a file on the pinned submission only |
| POST start-review/ | Move OPEN to UNDER_REVIEW, no body |
| POST resolve/ | Send resolution and nonblank explanation (up to 4,000 characters). Include latest_statement_id when evidence exists. Submission decisions require submission_id and version. |

Creation returns 201. Moderator actions return 200. Malformed input returns 400, an unauthorized action on a visible case returns 403, hidden or mismatched resources return 404, and stale or frozen operations return 409. Refresh the case and newest statement before retrying.

The dispute service locks the job before reloading the contract or case. Resolution records the moderator's authority before invoking the shared locked review or cancellation logic. Status changes, evidence metadata and activity commit in one transaction. Competing final approvals, cancellations and disputes recheck eligibility after acquiring the lock. A new statement invalidates an older decision request. Private files use the existing staging and cleanup policy.

Migration contracts.0004_disputes adds no historical disputes. It extends the existing PostgreSQL delivery and cancellation checks to recognize the recorded moderator decision. Apply with old writers stopped. Back up the database and private files before upgrade. Once evidence exists, reverting to the old schema would lose it.
## Contract workspace navigation

The shared participant workspace has Milestones, Agreement, Activity and Contract support sections. Contract support separates Cancellation and Disputes using a URL section parameter. Existing request and case UUID links select the corresponding section and record. An unresolved dispute shows a workspace-wide freeze notice linking to the active case. Participant actions use the existing scoped APIs. Moderator decisions remain available through the permission-controlled API.

## Phase 3 messaging and notifications

The [business rules](BUSINESS_RULES.md#phase-3-messaging-and-notification-rules) are approved. Messaging is implemented. The notifications API, email outbox and notification frontend are implemented. See the [roadmap](../PROJECT_STATUS.md) for stage boundaries.

- Add small `messaging` and `notifications` Django apps to the existing monolith with additive migrations and no historical backfill. Store conversations with a database-unique Bid FK, messages with per-conversation ordering, recipient notifications, and an email outbox linked one-to-one to the notification selected for delivery. Conversation and message public identifiers follow the existing immutable UUIDv4 convention. Internal keys are for database joins.
- Scope the parent before lookup. For first-message creation and sends, enter an atomic transaction, lock the job first, reload the bid and matching contract, and revalidate eligibility before locking or creating the conversation. Commit the first message with its conversation. Enforce message sequence uniqueness and unique client message keys per conversation and sender. An identical replay can return the already committed message after closure. A new key cannot insert after closure, and reuse with different content conflicts.
- Use bounded inbox and history pages and seek pagination for message history and incremental polling. Scope search to the participant. A read acknowledgement resolves its message through the conversation and advances the caller's cursor monotonically. Reads never advance cursors implicitly. Cursor writes take only the conversation lock and never acquire the job lock afterward.
- Emit recipient notifications and critical email intent explicitly from marketplace services, within their PostgreSQL transaction. Deduplicate by recipient and a deterministic event key derived from the relevant bid, negotiation round, submission, cancellation, dispute, statement or contract outcome. Cut over hiring from its existing post-commit task after handling outstanding legacy tasks. Preserve existing recipients and committed-operation semantics without replaying historical hires.
- Drain the outbox periodically with existing Redis and Celery plus a scheduler. Claim bounded work in short transactions using row locks that skip already locked rows. Use expiring claims and claim tokens, send outside database locks, and finalize only the current claim. Persist bounded retry/backoff, recover expired claims, and surface failed deliveries and pending age to operators. Pending rows survive broker outages. SMTP acceptance followed by a crash can result in duplicate delivery on retry.
- Messaging and notification polling share the Axios client and its single in-flight token refresh per session. Chat counts are independent of notification counts. The role-aware shell exposes the notification bell, recent popover and dedicated history page. See [frontend notes](../Frontend/UI-NOTES.md#phase-3-messaging-and-notifications).

### Messaging API

All paths are relative to `/api/`. Identifiers in paths and responses are public UUIDs. Responses are private and carry no-store cache headers.

| Endpoint | Behavior |
| --- | --- |
| GET or POST `bids/{bid_id}/conversation/` | GET returns the existing conversation or 404. POST accepts `{body, client_message_id}` and returns `{conversation, message}` with 201. Replaying the exact first message returns 200. An authorized competing initiation returns 409 with `conversation_id`. |
| GET `conversations/` | Inbox ordered by last message timestamp, then a stable tie-breaker. Returns 20 items per page. Optional `q` searches job title, counterpart name and messages in scoped conversations. |
| GET `conversations/{id}/` | Returns bid, job and matching contract references, counterpart, timestamps, last message preview, unread count, `can_send` and `send_block_reason`. The counterpart in each conversation response has a public ID, display name and nullable `photo_url` using existing profile-photo storage. |
| GET or POST `conversations/{id}/messages/` | GET returns `{results, next}` with up to 50 messages in chronological order. Initial load starts at the latest page. Use either `before` or `after` with a same-conversation message UUID. Follow `next` in the selected direction. Optional `q` filters within this conversation. POST accepts `{body, client_message_id}` and returns the message with 201, or 200 for an identical replay. Only the sender sees the message's client key. |
| POST `conversations/{id}/read/` | Accepts `{through_message_id}`, advances only the caller's cursor, and returns the resulting message UUID and `unread_count`. GET requests do not acknowledge messages. |
| GET `messaging/unread/` | Returns `{unread_messages, unread_conversations}` across the caller's conversations. |

Search is case-insensitive and accepts 2–100 characters after trimming. Use the last message UUID from a history or polling page as the next `after` anchor, and continue from the same anchor if polling returns an empty page. An input or malformed query returns 400, a forbidden action on a visible resource returns 403, a hidden or mismatched resource returns 404, and a lifecycle or send-key conflict returns 409.

Migration `messaging.0001_initial` adds only the conversation and message tables, constraints and indexes, and applies the existing PostgreSQL UUID guard to both public identities. It depends on the jobs UUID migration. Existing marketplace rows require no backfill.

### Notification API and email delivery

All endpoints are authenticated, scoped to the recipient and return private, no-store responses. Identifiers in responses are public UUIDs. Navigation uses typed proposal, contract, negotiation, milestone, cancellation-request and dispute identifiers. Unused target fields are null. No outbox fields appear in the API.

| Endpoint | Behavior |
| --- | --- |
| GET `/api/notifications/` | Newest first, 20 items per page. Optional `unread=true` filters unread entries. Each item returns `id`, `event_type`, `title`, `summary`, `created_at`, `read_at` and `target`. |
| GET `/api/notifications/unread/` | Returns the caller's `unread_count`, independent of the messaging counter. |
| POST `/api/notifications/{uuid}/read/` | Marks one entry as read and returns it. Replays preserve the original timestamp. A foreign or unknown UUID returns 404. |

Migration `notifications.0001_initial` adds notification and email-intent tables, recipient and outbox indexes, and the existing UUID guard for notifications. It depends on the dispute and marketplace UUID migrations and does not backfill events.

The business transaction writes the in-app row and any critical email intent. The worker uses the existing Celery app and Redis broker, with Beat scheduling a drain every 30 seconds. Each run recovers up to 10 expired claims and claims up to 10 ready intents, one at a time, via PostgreSQL row locks that skip locked rows. Each claim has a two-minute lease. The worker releases the database lock before SMTP and updates only the row with its current claim token. The SMTP backend uses a 20-second socket timeout.

Transient failures and expired leases retry with exponential delay starting at one minute and capped at one hour, with jitter. After eight attempts, or a permanent failure, the intent stays in `FAILED`. PostgreSQL preserves pending intents through broker and worker outages. After recovery, Beat and the worker resume draining. Use `python manage.py email_outbox_status` from a restricted operator shell to inspect state totals, oldest undelivered intent and sanitized failure categories. There's no public outbox API or resend operation. SMTP acceptance followed by a crash before recording success can lead to a repeat delivery.

Before deploying the new hiring path, pause marketplace writers and drain previously queued `jobs.tasks.send_hiring_emails` tasks under the old writer configuration. Apply the additive migration, deploy the new code and start one Beat scheduler with the existing Celery worker. Resume marketplace writes after confirming the new writer and worker are active. The legacy handler remains registered for pre-cutover tasks. New hires only write outbox rows. Do not replay historical hires or send both ways for a new hire.

Phase 3.4 verified the application on disposable PostgreSQL with non-delivering email. Operational sign-off still requires an isolated real Redis broker, separate Celery worker processes and Beat with a shared file mailbox or local non-delivering SMTP sink. The production cutover and email delivery are deferred to Phase 7. [Acceptance record](ENVIRONMENT_RECOVERY.md#phase-34-acceptance)
