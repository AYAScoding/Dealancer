# Dealancer project status

The Phase 2 release tag `v0.2.0` points to the merge `d7edaaf`. Phase 3 started from `e80dabc`, the environment recovery commit on `main`. [Phase 2 acceptance record](#phase-25d3c-final-acceptance)

Phase 3.1 is complete. Phase 3.2 messaging is accepted at `11dedd7c`. The notification backend and outbox are checkpointed at `bde7228`, and the Phase 3.3 notification frontend and local integration fix are accepted. See the [business rules](docs/BUSINESS_RULES.md#phase-3-messaging-and-notification-rules), [notification API and hiring cutover](docs/ARCHITECTURE.md#notification-api-and-email-delivery), and [frontend notes](Frontend/UI-NOTES.md#phase-3-messaging-and-notifications).

| Stage | Scope | Status |
| --- | --- | --- |
| 3.1 | Architecture, documentation and branch preparation | Complete |
| 3.2 | Messaging backend and frontend | Complete |
| 3.3 | Notifications backend, email outbox and frontend | Complete |
| 3.4 | Integration, security acceptance and merge | Application acceptance complete. Operational recovery verification deferred |

**Phase 3.4 acceptance.** At `7e08b509`, all 131 existing Django regressions and two additional acceptance tests passed on disposable PostgreSQL. All 49 mocked Chrome tests and both disposable PostgreSQL browser scenarios passed. The hiring cutover rehearsal passed with an isolated memory broker, embedded Celery worker and temporary file mailbox. Final release acceptance stays open until real Redis, independent Celery workers and Beat pass the outage and recovery checks. No Redis listener or existing server executable was found. Production email delivery is deferred to Phase 7. [Acceptance scope and operational prerequisites](docs/ENVIRONMENT_RECOVERY.md#phase-34-acceptance)

**Phase 3.2 backend verification.** All 63 targeted messaging and marketplace regression tests passed on disposable PostgreSQL, including concurrent initiation and both send-versus-final-approval lock orders. Django checks passed and the migration dry run found no drift. OpenAPI validation completed with existing account serializer and marketplace schema diagnostics. The new migration was exercised on the disposable database.

**Phase 3.2 frontend verification.** The Chrome production-preview run passed all 44 mocked messaging, workspace and account checks. The focused live browser scenario passed with synthetic participants on disposable PostgreSQL, preserving one conversation through hiring and cancellation and verifying three messages and the read cursor. The production build retained its existing chunk-size warning. [Frontend notes](Frontend/UI-NOTES.md#phase-3-messaging-and-notifications)

**Counterpart avatars.** All 15 messaging backend tests passed on disposable PostgreSQL. The live Chrome scenario passed with two distinct profile-photo uploads, initials before upload, and verified image loading in the inbox, header and message history after reload in light and dark themes. No migration was needed.

**Phase 3.3 backend verification.** All 114 notification, messaging, jobs and contract tests passed on disposable PostgreSQL. The focused notification suite also passed all 17 tests. Django checks and migration drift checks passed. One live Chrome negotiation and hiring workflow passed on disposable PostgreSQL and verified a pending hiring email intent without sending it. Redis was unreachable, so real broker, worker and scheduler recovery remain unverified.

**Phase 3.3 notification frontend verification.** The five focused mocked Chrome tests passed, with light and dark desktop and mobile captures. The companion run passed all 44 existing workspace, messaging and account tests. One live Chrome test on disposable PostgreSQL verified client proposal and freelancer hiring notifications, workspace links and persisted read acknowledgements. The email intent remained pending. The local development check verified both roles against the migrated database, which had no notification records. [Local setup](docs/ENVIRONMENT_RECOVERY.md#local-notification-setup)

**Environment recovery and frontend baseline.** Python, Node/npm and PostgreSQL are operational. The accepted backend checkpoint passed all 99 tests and the disposable PostgreSQL browser workflow with in-memory email/tasks. The binary proposal stylesheet is now recovered from an intact Git object, with only two small UI blocks reconstructed. Production build and ESLint passed. The fresh production-preview Chrome regression run passed all 39 mocked tests, with six expected integration exclusions. Navigation passed ten focused repetitions; an intermittent development startup timeout remains unconfirmed. Redis, WSL and Celery worker recovery remain deferred. The recovery commit preserved normal application settings, marketplace business logic and participant workflows. [Recovery provenance, screenshots, verification and limitations](docs/ENVIRONMENT_RECOVERY.md)

**Manual local startup.** Opt-in `core.local_dev_settings` supports Django on localhost:8000 and Vite on localhost:5173, with a private file mailbox and eager tasks. Live browser registration, local verification, sign-in and authenticated reads passed for both roles; synthetic accounts/messages were removed. A local inbox reader opens decoded emails in Notepad. No real email, business-rule changes, commit or push was performed. [Start/stop commands and email access](docs/ENVIRONMENT_RECOVERY.md#manual-local-startup)

| Completed phase | Delivered |
| --- | --- |
| 1 and 1.5 | Transactional hiring, synchronized contract transitions, validation, admin protections and historical audit |
| 2.1A-D | Immutable proposal versions, negotiations, marketplace UI integration and participant-scoped UUID access |
| 2.2 and 2.3 | Execution milestones, private versioned deliveries, revision requests and automatic completion on final approval |
| 2.4A and 2.4B | Mutual cancellation, disputes, private evidence and independent moderator decisions |

**Phase 2.4B backend checkpoint (11 December 2026, `b9ed96a`).** 99 PostgreSQL backend tests and 16 mocked frontend workspace tests passed. Migration `contracts.0004_disputes` was rehearsed and applied locally. The marketplace and private-file audits reported zero findings. OpenAPI validated with account-view and enum diagnostics. [Verification history and current limitations](docs/KNOWN_ISSUES.md)

**Phase 2.5A client dashboard.** The client dashboard has role-specific navigation, proposal decisions, milestone progress and a read-only contract summary.  Operational moderator assignment and the management/admin dashboard are deferred. [Participant UI priorities](Frontend/UI-NOTES.md)

**Phase 2.5A frontend verification.** The production build and all 18 mocked workspace tests passed. A separate live browser workflow negotiated and hired against disposable PostgreSQL, then verified the client counts, milestone progress and contract summary. Changed frontend files passed ESLint. Repository-wide lint still reports the existing synchronous state reset in JobDetail.jsx.

**Phase 2.5B checkpoint (`3ef8dac`).** The freelancer dashboard shows participant-scoped contracts, deadlines and proposal decisions. This checkpoint introduced the shared summary drawer subsequently replaced by the contract workspace.

**Phase 2.5B verification (13 December 2026).** All 20 mocked workspace tests passed, including client regressions. The live negotiation and hiring browser test passed against disposable PostgreSQL. After hiring, the freelancer saw one active contract, one upcoming deadline, zero pending proposals, two unapproved milestones and the agreed terms. Desktop light, desktop dark, collapsed navigation and mobile screenshots were inspected. The production build and changed-file ESLint passed. Vite reported its existing bundle-size warning.

**Phase 2.5C.1.** Both participant dashboards now open a protected, bookmarkable contract workspace with execution milestones, the pinned agreement and paginated activity. At this checkpoint the workspace was read-only. [Participant UI details](Frontend/UI-NOTES.md)

**Workspace verification (13 December 2026).** All 22 mocked workspace tests and the disposable PostgreSQL browser workflow passed. Both participants opened the agreement after hiring proposal version 4. Production build, changed-file ESLint and Git whitespace checks passed. Desktop light/dark and mobile screenshots were inspected. The existing Vite chunk-size warning remains.

**Phase 2.5C.2.** Added versioned deliveries, private downloads, revision requests and final approval feedback to the shared contract workspace on top of checkpoint `64274ef`. [Delivery workflow](Frontend/UI-NOTES.md)

**Delivery verification.** All 23 mocked workspace tests passed. The disposable PostgreSQL browser workflow downloaded and compared a private TXT file, revised and resubmitted the first delivery, approved both milestones and verified persisted versions, review decisions and completed contract/job records. Build, changed-file ESLint and Git whitespace checks passed. The existing Vite chunk-size warning remains.

**Delivery UI refinement.** The workspace now includes individual delivery links, a keyboard-accessible file picker and drop area, typed attachment rows and expandable version cards with review feedback.

Refinement verification: 24 mocked browser tests passed. The disposable PostgreSQL browser workflow passed with link editing, duplicate filenames, drag-and-drop selection, private download, revision and final approval. Production build and changed-file ESLint passed. Desktop light/dark and mobile screenshots were inspected for both participant workflows.

**Proposal workspace.** Existing proposals now open at a protected UUID route with structured terms, negotiation history and job brief. The existing editor and negotiation actions still handle revisions, counteroffers and explicit hiring. Delivery URL controls and heading alignment were refined.
Proposal workspace verification: 26 mocked browser regressions passed, including historical hourly proposals, withdrawal, paginated rounds and stale hiring decisions. The disposable PostgreSQL browser workflow passed through negotiation, exact-version hiring, delivery, revision and automatic completion. Production build, changed-file ESLint and Git whitespace checks passed. Desktop light/dark and mobile proposal screenshots were inspected. The existing bundle-size warning remains.

**Phase 2.5C.3 acceptance (14 December 2026).** Accepted for local participant use on checkpoint `958613c`, ready for Phase 2.5D planning. A new four-account live PostgreSQL run verified both workspaces, hiring version 4, delivery and revision history, final job/contract completion, all five default attachment extensions and six foreign-resource denials. Nineteen targeted Django tests passed, including database agreement and evidence protections. Build, changed-file ESLint and Git whitespace checks passed. The new mocked regression run passed 25 of 26; the single drawer timeout passed three focused reruns. The preceding checkpoint recorded 26 of 26. [Limitations](docs/KNOWN_ISSUES.md)

**Phase 2.5D.1.** Contract support introduced mutual cancellation for both participants, with pinned request links, explicit approval confirmation and paginated history. Phase 2.5D.2 subsequently added participant dispute opening and evidence. [Participant workflow](Frontend/UI-NOTES.md)

**Phase 2.5D.1 verification (14 December 2026).** All 28 mocked workspace browser tests passed. The separate disposable PostgreSQL browser run verified requests from both participants, withdrawal, decline, revision and milestone approval during a pending request, and mutual cancellation. Persisted job and contract statuses were cancelled, the approved milestone retained both reviewed versions, its attachment still downloaded with identical contents, and the unfinished milestone closed. Production build and changed-file ESLint passed. Desktop light, desktop dark and mobile support screenshots were inspected. The existing bundle-size warning remains.

**Phase 2.5D.2.** Contract support includes participant dispute opening, private statements, pinned submission evidence, history and moderator outcomes. Both dashboards link to the specific case. Moderation remains permission-controlled through the existing API. [Workspace behavior](Frontend/UI-NOTES.md)

**Phase 2.5D.2 verification (14 December 2026).** All 31 mocked Playwright regressions passed, including case and statement pagination, the four resolution displays, interrupted openings and stale statements. The disposable PostgreSQL browser run verified cancellation obsolescence, a rejected cancellation during the freeze, a pinned version 1 download, persisted private statement evidence, an independent permitted moderator’s RESUME decision and subsequent contract completion. Production build, changed-file ESLint and Git whitespace checks passed. Desktop light/dark and mobile screenshots were inspected. Live coverage of the remaining decisions and concurrency is deferred to 2.5D.3.

**Contract support navigation (15 December 2026).** Cancellation and Disputes have separate, bookmarkable views within the shared workspace. Case and request links preserve the exact record. Seven focused mocked browser regressions passed across both participant roles, including refresh, stale actions, and mobile layouts. Production build and changed-file ESLint passed. [Frontend navigation notes](Frontend/UI-NOTES.md)

**Phase 2.5D.3a moderator resolution verification (15 December 2026).** Three focused browser scenarios passed against disposable PostgreSQL. Both participants saw the ruling, recorded review where applicable, and read-only evidence. The freelancer downloaded the preserved delivery and statement files and resubmitted after a revision ruling. Moderator approval of the last milestone completed the job and contract. Moderator cancellation preserved approved work, closed the unfinished milestone and created no review for the pinned delivery. The runner verified persisted statuses, moderator attribution and evidence. Live concurrency verification remains deferred to 2.5D.3b. [Run instructions](Frontend/UI-NOTES.md)

**Phase 2.5D.3b authorization and concurrency verification (15 December 2026).** All 12 targeted `contracts.test_disputes` tests passed on disposable PostgreSQL. They covered known foreign and mismatched UUIDs, moderator grants and independence, rollback, private evidence integrity, and five races using separate database connections. The races checked duplicate opening, opening versus final or cancellation approval, competing rulings, and new evidence versus a resolution referencing the previous statement. One focused browser test passed against disposable PostgreSQL. A stale dispute confirmation received HTTP 409, refreshed to the winning case and freeze notice, and sent one write. The runner confirmed one persisted case and opening activity. Changed-file ESLint and Git whitespace checks passed. [Browser run instructions](Frontend/UI-NOTES.md)

## Phase 2.5D.3c final acceptance

Phase 2.5D is accepted for local use as of 15 December 2026. All 38 mocked Playwright regressions and all 99 backend tests on disposable PostgreSQL passed. The production build, ESLint on the changed Playwright spec, and Git whitespace checks passed. The build retained the existing chunk-size warning. The reviewed diff contains test and documentation changes.

Acceptance reuses the recorded live participant results for mutual cancellation, dispute freeze and `RESUME`, all three other moderator rulings, and recovery from stale dispute confirmation. The five PostgreSQL races verify the persisted outcome for whichever operation acquires the lock first. The tests do not force both lock-acquisition orders for each race. Moderator operations remain API-only. [Live verification instructions](Frontend/UI-NOTES.md) · [Remaining limitations](docs/KNOWN_ISSUES.md)

## Post-hiring workspace fix

The proposal workspace discarded the accepted-bid response and waited for proposal and negotiation reads before showing success. Those requests had no deadline, and the success handler left the client on the proposal page. Hiring now shows a pending status, resolves the exact hired contract through the participant-scoped API and opens it with a success notice. Uncertain responses reconcile against the original bid and version. If verification fails, the client can check status without repeating the hire.

Three targeted mocked Playwright tests passed, covering pending and duplicate-click behavior, exact-version contract navigation, and recovery after a committed hire returns an error and the first contract lookup fails. Changed-file ESLint, production build and Git whitespace checks passed. The existing build chunk-size warning remains. [Hiring UI behavior](Frontend/UI-NOTES.md#data-and-actions)

The disposable PostgreSQL browser workflow passed and confirmed the redirect used the authorized contract UUID and pinned proposal version 4. An earlier concurrent test run timed out during proposal revision before reaching hiring. The standalone rerun passed the full workflow.

## Proposal creation workspace

The freelancer-only job-scoped workspace replaces the initial proposal drawer. It reuses the proposal editor, offers a default single delivery, and shows cumulative deadline and fixed-price allocation tracks for custom plans. A confirmed submission opens the returned proposal UUID with a success notice. The existing proposal and hiring flows remain available, and the contract header displays `1 day` for a one-day proposal. [Workspace behavior](Frontend/UI-NOTES.md#data-and-actions)

Eight targeted mocked browser checks passed for creation navigation, exact submission redirection, fixed-price and hourly plans, shared and invalid deadlines, adding and removing milestones, hiring recovery, and singular duration. Desktop light and mobile dark captures were inspected. The disposable PostgreSQL browser workflow passed with a fixed-price plan, verified both saved allocations and deadlines and the returned proposal UUID, then negotiated and hired the pinned proposal and completed the contract. Changed-file ESLint and Git whitespace checks passed. The production build passed with the existing chunk-size warning.

The Delivery milestones refinement adds animated fills, independent marker positions, contextual track feedback, and a Plan ready summary above the fields. Two focused mocked browser checks passed for fixed-price and hourly validation, including shared deadlines, partial and exceeded limits, and exact allocations. Desktop light and mobile dark captures were inspected, including an incomplete timeline and over-budget state. Changed-file ESLint and Git whitespace checks passed.

The default Delivery milestones view now presents a single Divide project into milestones action below the single-delivery explanation. Cover letter guidance is attached to its input. Three focused mocked browser checks passed for the default submission payload, marker and validation behavior, and hourly submission. Desktop light and mobile dark captures were inspected. Changed-file ESLint and Git whitespace checks passed.
