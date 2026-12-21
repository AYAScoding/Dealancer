# Local environment recovery

This checkpoint follows the restoration of the Dealancer folder after a computer reset. Phase 3 implementation has not started. Application workflows and normal settings are unchanged; the corrupted proposal stylesheet has been recovered as described below.

## Restored tools and configuration

- Python 3.13.12; use `python`, because the Python launcher did not discover the installation.
- Node.js 24.24.0 and npm 11.21.3. In PowerShell use `npm.cmd`; execution policy blocks `npm.ps1`.
- PostgreSQL 18.7, running as a local Windows service.
- Installed Chrome 159.0.8154.113 is used by the opt-in Playwright recovery configuration. That configuration builds and serves fresh production assets and refuses to reuse an existing server. Default tests still select Edge 111 with Vite development mode; that browser lacks `AbortSignal.any` required by existing proposal and hiring flows. No browser was installed or upgraded.
- The copied Python environment was preserved under the user's temporary directory as `Dealancer-env-pre-recovery-*`. The project environment now uses the installed Python. Matching backed-up package files were reused to avoid very slow downloads, then all requirements were verified offline with `pip install --no-index -r requirements.txt`, `pip check` and core imports. Package versions were preserved.
- Existing frontend dependencies match the lockfile and pass `npm.cmd ls --depth=0`; no frontend reinstall or package upgrade was needed.
- Local PostgreSQL credentials are in the ignored backend `.env` under `PGUSER` and `PGPASSWORD`. Do not put their values in documentation or logs.
- The configured development database did not exist and was created. No existing database was reset. The installed PostgreSQL role has database-creation permission and superuser privileges; the latter are not a requirement for ordinary Dealancer use.

The earlier development records were not included in the folder backup. One media file, six private delivery objects and one legacy photo remain. Keep these files: a new database cannot reconstruct their owners, contracts or delivery history. Do not delete audit findings as part of recovery.

## Manual local startup

For manual use while Redis is deferred, select `core.local_dev_settings`. It inherits the recovered PostgreSQL configuration and eager in-process tasks, but saves email to a private file mailbox instead of the test process's in-memory outbox. Normal `core.settings` and the automated recovery settings are unchanged.

Use two PowerShell terminals. No virtual-environment activation or execution-policy change is needed.

Backend terminal:

```powershell
Set-Location "C:\Users\Admin\Desktop\Engineering design\Dealancer\Backend\core"
..\env\Scripts\python.exe -X utf8 -B manage.py runserver localhost:8000 --noreload --settings=core.local_dev_settings
```

Frontend terminal:

```powershell
Set-Location "C:\Users\Admin\Desktop\Engineering design\Dealancer\Frontend"
$env:VITE_API_BASE_URL = "http://localhost:8000/api"
npm.cmd run dev -- --host localhost --port 5173 --strictPort
```

Open `http://localhost:5173`. The API is `http://localhost:8000/api/`. The explicit frontend API URL is public configuration, not a secret. Use the localhost address consistently; localhost and 127.0.0.1 have separate browser storage.

Stop each server with Ctrl+C in its terminal; Ctrl+Break also stops Django. If npm asks whether to terminate the batch job, answer Y. Do not start duplicate servers on occupied ports. PostgreSQL remains a Windows service. The backend command disables automatic reloading; restart it after Python changes. Vite retains frontend hot reload.

### Local messaging setup

The browser runner migrates its disposable database automatically. The manual server points at the existing development database, so it needs the messaging migration separately. In the backend directory, inspect the status and migration plan before applying it.

```powershell
..\env\Scripts\python.exe -B manage.py showmigrations messaging --settings=core.local_dev_settings
..\env\Scripts\python.exe -B manage.py migrate --plan --settings=core.local_dev_settings
```

If `messaging.0001_initial` is unchecked and the plan is the expected additive messaging migration, stop the local Django process, then run:

```powershell
..\env\Scripts\python.exe -B manage.py migrate messaging --noinput --settings=core.local_dev_settings
..\env\Scripts\python.exe -X utf8 -B manage.py runserver localhost:8000 --noreload --settings=core.local_dev_settings
```

If the migration is already checked but the backend was started before messaging was added, restart Django with the same command. With the current server, unauthenticated GET requests to `/api/conversations/` and `/api/messaging/unread/` return JSON 401. A Django route 404 on both paths indicates that the running process does not have the current URLs. An authenticated 404 on the conversation lookup for a proposal can be expected before its first message. The existing Vite process can stay running if it targets `http://localhost:8000/api`.

### Local notification setup

The disposable browser runner applies the notification migration automatically. For manual development, inspect the existing database from `Backend/core` before applying a pending migration.

```powershell
..\env\Scripts\python.exe -B manage.py showmigrations notifications --settings=core.local_dev_settings
..\env\Scripts\python.exe -B manage.py migrate --plan --settings=core.local_dev_settings
```

With the expected additive notification migration pending, stop the existing Dealancer Django process and apply it, then start one current backend process.

```powershell
..\env\Scripts\python.exe -B manage.py migrate notifications --noinput --settings=core.local_dev_settings
..\env\Scripts\python.exe -X utf8 -B manage.py runserver localhost:8000 --noreload --settings=core.local_dev_settings
```

If the migration is already applied, restart any stale `--noreload` server. A Django route 404 on `/api/notifications/?page=1` or `/api/notifications/unread/` indicates an outdated listener. The current unauthenticated endpoint returns JSON 401. A freshly migrated database can legitimately have empty notification history because the migration does not backfill old events. In-app notifications do not require a Celery worker, Beat or SMTP.

### Local registration and email

Client and freelancer registration work against the fresh development database. Each account needs its own email address, email verification and profile completion before marketplace access. Existing role and onboarding checks remain enforced.

Email is saved only under `Backend/core/.local-mailbox/`, outside public media and frontend files, and excluded from Git. No SMTP connection is used. Messages persist across backend restarts. Django stores MIME-formatted `.log` files, which can wrap or encode links. To open decoded messages, newest first, in Notepad, run from the repository root:

```powershell
Backend/env/Scripts/python.exe -X utf8 -B Backend/open_local_mail.py
```

The reader writes `inbox.txt` inside the same ignored mailbox and opens it without printing messages or authentication links in terminal output. Re-run it after registering or requesting another email. Copy the full `http://localhost:5173/verify-email/...` or password-reset link from Notepad into your browser. These are links, not numeric email codes. If two-factor authentication is enabled later, its six-digit codes come from the enrolled authenticator app. Keep the mailbox private: it contains authentication links.

The local settings redact verification credentials from Django request logs. The mailbox has no public Django route; an HTTP check returned 404, and the inspected Windows ACL had no broad-group allow rules.

### Startup verification

- PostgreSQL 18.7 service and database access passed, with zero pending migrations. Required local environment values were present; their contents were withheld.
- Vite returned HTTP 200 on localhost:5173; the frontend targeted localhost:8000. Browser-enforced CORS and an explicit preflight passed. An unauthenticated `/api/auth/me/` returned 401.
- A real browser, without API mocks, registered one synthetic client and one synthetic freelancer, followed their locally saved verification links, signed in, read the authenticated account and taxonomy endpoints, and reached the required profile-completion screen. The database contained the matching verified accounts and corresponding profiles.
- A synthetic password-reset request saved a local message pointing to the correct frontend origin. No external email was sent.
- The temporary accounts and only their test messages were removed. User accounts and restored uploads were not modified. The servers were left running for manual use.
- The inbox reader's MIME decoding and private output were checked with a synthetic local message. The test did not open Notepad or print its message contents.

Registration, verification and password-reset mail can be checked in the local mailbox. Phase 3.3 hiring writes a pending outbox record with the marketplace operation. Eager tasks do not start the periodic drain. Use the isolated PostgreSQL tests for delivery and retry checks. Do not start a worker with the local in-memory broker. Real Redis publication, worker consumption and scheduler recovery require separate verification.

## Explicit verification settings

`Backend/core/core/recovery_settings.py` inherits the normal settings and changes only the database credentials, randomized disposable test-database name, email backend and Celery execution for opt-in verification. Email stays in memory. Tasks execute eagerly with an in-memory broker/result backend, and task exceptions propagate. No Redis server or Celery worker is started.

Normal `core.settings` still uses its original hardcoded database credentials, SMTP configuration and Redis broker. The new `.env` PostgreSQL keys are read by the recovery module only. Plain `manage.py` commands therefore do not automatically select the recovery configuration. Never use registration, recovery or hiring against normal settings during this no-real-email verification.

From the repository root, after environment creation:

```powershell
Backend/env/Scripts/python.exe -m pip check
```

From `Backend/core`:

```powershell
../env/Scripts/python.exe -B manage.py check --settings=core.recovery_settings
../env/Scripts/python.exe -B manage.py makemigrations --check --dry-run --settings=core.recovery_settings
../env/Scripts/python.exe -B manage.py showmigrations --settings=core.recovery_settings
../env/Scripts/python.exe -B manage.py test --settings=core.recovery_settings --noinput
```

Only run `migrate` and `seed_metadata` after confirming the selected local database. Migrations recreate the schema, and the seed command supplies taxonomy; neither restores previous user data.

From `Frontend`:

```powershell
npm.cmd run build
npm.cmd run lint
npm.cmd run test:ui -- --config=playwright.recovery.config.js --workers=2 --output=test-results/production-baseline
```

For the existing disposable PostgreSQL browser runner, from the repository root:

```powershell
$env:DJANGO_SETTINGS_MODULE = "core.recovery_settings"
$env:DEALANCER_PLAYWRIGHT_CONFIG = "playwright.recovery.config.js"
Backend/env/Scripts/python.exe -X utf8 -B Frontend/tests/support/run_negotiation_live.py
Remove-Item Env:DJANGO_SETTINGS_MODULE
Remove-Item Env:DEALANCER_PLAYWRIGHT_CONFIG
```

The runner creates synthetic participants, temporary private storage and a disposable database. It additionally configures in-memory email/tasks itself. Restore prior environment values instead of removing them if the shell already had either variable. `DEALANCER_PLAYWRIGHT_CONFIG` is an optional runner argument override; leaving it unset preserves the original browser configuration. With the recovery configuration, the build inherits the runner's temporary API URL. This runner does not exercise a real Celery worker. Run browser suites sequentially because their default output directory is shared.

## Verification record

The following backend and integrated-browser results belong to the accepted environment-recovery checkpoint; backend tests were not rerun for the CSS-only repair. Current frontend results follow in the stylesheet section.

- PostgreSQL authentication, server version and database-creation privileges were verified.
- All committed migrations applied to the new development database. The migration drift check found no changes and the final pending-migration count was zero.
- The metadata seed created 12 skill categories and 140 skills. The development database has no accounts, jobs or contracts.
- All 99 backend tests passed in 75.950 seconds on disposable PostgreSQL. The uniquely named test database was removed.
- Django system checks, dependency checks and backend imports passed. A temporary recovery server returned 401 for unauthenticated jobs and 200 for a local CORS preflight.
- Celery registered the hiring task; an eager no-op invocation succeeded without email. This does not verify a worker or broker.
- The marketplace audit scanned zero jobs with zero findings. The private-file audit found six unreferenced preserved files, zero missing files and zero unexpected directories. Media/private/legacy-photo contents retained matching baseline hashes.
- Frontend direct dependencies passed `npm.cmd ls --depth=0`.
- Repository-wide ESLint passed.
- One existing mocked authentication browser test passed using local Vite and installed Edge.
- The initial mocked Chrome run had 38 passes, one mobile-navigation failure and six skipped opt-in integration cases. The navigation case passed its isolated rerun. Current repetitions and the production regression baseline are recorded below.
- The default integrated PostgreSQL browser workflow passed on Chrome. It verified proposal creation, two negotiation rounds, pinned proposal version 4 at hiring, immutable delivery versions, private downloads, revisions, automatic completion and unrelated-participant denials. Exactly one hiring email was captured in memory. Its temporary database was removed; its files and participants were disposable.
- The initial production build failed because `Frontend/src/pages/proposal-creation.css` contained committed binary data. Reachable history had no valid earlier version; the approved source-recovery work subsequently found intact source in unreachable Git objects.

## Proposal stylesheet recovery

The 7,213-byte file was binary content already present in Git HEAD, not an ordinary text-encoding mismatch. UTF-8, UTF-16 LE/BE, UTF-32 LE/BE and Windows-1252 decoding failed. Latin-1 could preserve the bytes mechanically but yielded control characters and no CSS markers. A lossless encoding conversion could not recover CSS. The original event that replaced the text is unknown; there is no evidence that the computer reset caused it.

An untouched copy remains outside tracked application files at:

`C:/Users/Admin/AppData/Local/Temp/Dealancer-css-recovery-20261219-060421/proposal-creation.css`

Original SHA-256: `900f5b18e0cc401cdea0795c889977f6b38ef61187a962f3befa8ad862b669a2`.

Targeted recovery inspected 548 unreachable trees for this exact path, then size-matched unreachable blobs. Two intact stylesheets were found. The selected blob is `69d616753bd7064b5cd8d1ef739f5ba93b2612cc`, from tree `96483de9f39c4aca5734fcf4f5a89a7a7b41de8e`. Its `ProposalCreation.jsx` is identical to current source; its editor already has the current fills, independent labels, contextual statuses, Plan ready summary and reduced-motion markup. All 6,572 source bytes were restored intact.

The preserved 88,835-byte compiled CSS and its accompanying JavaScript were checked before use. Both predate the current planner: they use `planner-key` and lack `planner-labels`, `planner-fill`, `planner-status`, `planner-ready` and `planner-info`. This bundle was not used to overwrite the current planner styles. Its SHA-256 is `c9ba66c1dd46addf124ac7daf0bbb3651918ca58512d6f8eebc2ebda214c330d`.

Only the final cover-letter feedback spacing (`creation-cover-feedback`) and default-delivery explanation (`planner-info` and its icon) lacked recoverable styles. These were reconstructed in 367 appended bytes using existing theme tokens. Their original spacing, type size and icon alignment cannot be proven exactly. The recovered layout, breakpoints, cards, planner and theme rules were preserved; JSX, shared styles, backend logic and dependencies were not changed.

### Frontend verification

- Production build passed with the existing warning for a main chunk larger than 500 kB.
- ESLint passed.
- The unchanged mobile-navigation regression passed ten sequential repetitions in Chrome against Vite development mode.
- The first complete development-mode run after repair had 38 passes, one startup timeout and six expected skips. The timeout occurred on a blank page before the milestone test found Submit a proposal, not on a planner assertion. That unchanged test then passed three focused repetitions with tracing. The intermittent development startup cause remains unconfirmed; no assertions, timeouts or application logic were weakened.
- The opt-in recovery configuration now verifies a freshly built production preview in Chrome, without reusing another server. The normal Edge/Vite configuration is unchanged.
- The final production-preview mocked suite passed all 39 executed tests in 1.0 minute; the six integration cases below were intentionally skipped. No failed cases or automatic retries were used in this final run. The test bodies and assertions were unchanged.
- Production preview was inspected at 1440×1000 and 390×844 in both light and dark themes. Desktop retained two columns; mobile retained one. No horizontal overflow, browser errors, console errors or failed requests occurred. Planner tracks had visible fills, and reduced-motion transitions were disabled. Four fixed-price custom-plan submissions and one hourly single-delivery submission passed against mocked APIs. These checks do not establish backend persistence or authorization.

Screenshots and measurements are generated, ignored artifacts under `Frontend/test-results/css-recovery/`: `desktop-light.png`, `desktop-dark.png`, `mobile-light.png`, `mobile-dark.png`, `desktop-light-milestones.png`, `mobile-dark-milestones.png` and `verification.json`.

The frontend build blocker is resolved and the production regression baseline is usable for approved Phase 3 work. The two reconstructed style blocks cannot be guaranteed pixel-identical to their lost final version. The isolated Vite development startup timeout is not proven fixed; it did not reproduce in the three traced reruns or the final production suite. Neither limitation justifies weakening tests. Redis/worker integration remains explicitly deferred, and Phase 3 requirements still need approval.

### Six expected integration exclusions

| Cases | Gate and purpose |
| --- | --- |
| 1 negotiated hiring/delivery workflow | `DEALANCER_NEGOTIATION_TEST=1`; run through the disposable PostgreSQL runner. It passed at the accepted backend-recovery checkpoint, not during this CSS-only phase. |
| 1 stale dispute opening | The same integration gate plus a target supplied by `DEALANCER_DISPUTE_CONFLICT_TEST=1` runner mode. |
| 3 moderator rulings | The integration gate plus seeded targets supplied by `DEALANCER_RESOLUTION_TEST=1` runner mode: REQUIRE_REVISION, APPROVE_SUBMISSION and CANCEL. |
| 1 live 2FA workflow | `RUN_LIVE_2FA=1`; requires local Django and creates/deletes a synthetic account in the selected database. |

These exclusions deliberately separate the mocked suite from database-integrated checks. They are not Redis failures. The dispute and live-2FA browser modes were not rerun for this CSS repair; prior backend coverage and historical verification remain separate evidence.

## Deferred checks

Without Redis, broker connectivity, task publication to Redis, Celery worker discovery/consumption, asynchronous hiring email execution and Redis result retrieval cannot be verified. Eager-task results cover local task logic only. WSL/Ubuntu and Redis installation remain deferred at the owner's request. No real SMTP delivery is authorized or tested.

## Phase 3.4 acceptance

The application checks passed at `7e08b509` with two additional acceptance tests added for finalization. The acceptance work left production code and the existing development database unchanged.

| Check | Result |
| --- | --- |
| `manage.py test messaging notifications jobs contracts users --settings=core.recovery_settings --noinput` | 131 existing tests passed on disposable PostgreSQL |
| `manage.py test notifications.test_cutover messaging.tests.MessagingTests.test_either_participant_can_initiate_after_hiring --settings=core.recovery_settings --noinput` | 2 additional tests passed on disposable PostgreSQL |
| Django checks and `makemigrations --check --dry-run` | Passed, with no model drift |
| Chrome production preview with `tests/messaging.spec.js tests/notifications.spec.js tests/workspace.spec.js tests/account-security.spec.js` | 49 mocked browser tests passed. Frontend lint and build passed. Vite still reports its existing chunk-size warning. |
| Isolated browser runner with `DEALANCER_MESSAGING_TEST=1` and separately with `DEALANCER_NOTIFICATION_TEST=1` | One live case passed in each mode. The runner verified a persisted conversation and read cursor after contract closure, and persisted proposal and hire read acknowledgements with the email intent still pending. |

The PostgreSQL tests verified participant-only UUID access, recipient isolation, messaging profile completion, monotonic unread cursors, idempotent retries, concurrent initiation and message sending versus closure. They also exercised proposal, negotiation, hiring, milestone, cancellation and dispute notifications, transaction rollback, deduplication, and consolidated closure email intent. The browser checks confirmed avatars and initials, light and dark themes, mobile layouts, deep links, bell preview, pagination, separate unread badges, no Notifications sidebar entry, and concurrent polling sharing one token refresh.

The hiring cutover rehearsal emulated a legacy writer in the pre-notification schema on a disposable database. The published legacy task waited in an isolated memory broker until an embedded Celery worker consumed it. A temporary file mailbox captured messages for the hired freelancer and the rejected applicant. Applying the notification migration did not backfill historical records. A subsequent hire succeeded while publication was configured to fail. It produced one pending intent for each expected recipient, and draining twice through the embedded worker captured exactly one email per intent. This exercised the compatibility handler and cutover order without executing a production cutover.

### Operational acceptance still open

Local probes found no reachable Redis listener on IPv4 or IPv6 loopback at port 6379. No Redis server executable was found on the Windows PATH, in the checked common install locations, or on the PATH in the installed Ubuntu and Ubuntu 24.04 WSL distributions. No service was installed or configured. The PostgreSQL tests exercised concurrent claims, transient and permanent failures, retry exhaustion and expired leases. They did not exercise those cases through real Redis or across independent Celery processes.

Before final release acceptance, provision or identify an isolated Redis broker and run independent Celery workers and one Beat scheduler against disposable PostgreSQL with a shared file mailbox or non-delivering SMTP sink. Exercise committed delivery, worker and broker outages and resumption, failure classification, exhaustion, lease recovery and concurrent claims over that setup. The [hiring cutover procedure](ARCHITECTURE.md#notification-api-and-email-delivery) remains a deployment prerequisite. Production email delivery and the production cutover are deferred to Phase 7. A crash after SMTP acceptance can lead to a duplicate on retry.

Context7 and Playwright MCP configuration remain absent. Existing repository Playwright tests do not require either MCP server.
