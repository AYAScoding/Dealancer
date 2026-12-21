# Dealancer Frontend

## Design foundation

- Aim for a professional, intuitive and consistent experience across client and freelancer journeys. Prioritize visual hierarchy, typography, spacing, accessibility and clear interaction feedback; reuse the shared system and avoid unnecessary redesign or decorative complexity.
- `src/components/Brand.jsx` uses the supplied full wordmark, with the standalone symbol for narrow public navigation, collapsed sidebars and the favicon. The landing uses locally optimized editorial photographs and service still lifes. Project examples illustrate the services offered. The shared auth layout uses the original emerald satin backdrop.
- Shared workspace navigation for clients and freelancers lives in `src/components/AppShell.jsx`. `src/components/RouteContent.jsx` applies a short Motion entrance on pathname changes and honors reduced motion.
- Theme tokens, responsive layout rules, and reduced-motion support live in `src/index.css`. The light palette uses warm cream and emerald, and the dark palette uses charcoal-green surfaces and mint accents.
- Reusable buttons, surfaces, badges, feedback states, tabs, and accessible native-dialog drawers live in `src/components/ui.jsx`.
- `src/components/ThemeSelector.jsx` toggles between Light and Dark. Light is the default, including for previously automatic preferences. The icon shows the next theme. `index.html` applies the stored preference before React mounts.
- Existing authentication, profile, and job-post forms retain their backend contracts. The `.legacy-page` adapter brings these forms into the new theme without replacing their validation logic.
- The unused Vite starter stylesheet was removed. Profile navigation is now owned by the shared shell.

## Data and actions

- The client overview reads the owner's job, incoming bid and contract lists. Its three cards show open jobs, active contracts and incoming pending proposals on open jobs that permit a client decision. The freelancer overview follows pagination on the caller's contracts and bids. Contract value is not represented as paid earnings.
- Marketplace filters and sorting are functional and stored in the URL. The current implementation loads the collection before filtering; move to server-side pagination/filtering when volume warrants it.
- New proposals open at the freelancer-only `/jobs/:id/proposal/new` workspace with the project brief alongside the editor. A confirmed submission opens the returned proposal UUID with a success notice. Existing proposals open at `/proposals/:id`, with tabs for current terms, paginated negotiation history and the job brief. Legacy job links with a proposal query redirect only when the job response includes that bid.
- A single delivery follows the proposal terms until the freelancer selects Divide project into milestones. The planner then shows the editable plan and an Add milestone button. The Time bar fills to the furthest valid cumulative deadline and allows shared dates. The fixed-price Budget bar fills to the sum of entered allocations in integer cents. Its markers use cumulative positions and show individual amounts. Compact labels stack at nearby positions, and each track reports its own remaining work, invalid limit or matched state. The Plan ready summary appears above milestone fields once the proposal is valid. Hourly plans show the Time track only.
- Negotiation history loads the newest page first and displays rounds in chronological order. Earlier pages are available on demand. Comparing a counteroffer shows both snapshots, including milestone changes. HTTP 409 refreshes the job and history and requires a fresh decision. Final hiring sends the reviewed version and, for negotiated bids, its eligible agreement ID. The workspace shows a pending state and sends one hire request. The API returns the accepted bid. The UI finds the matching job, bid and hired version in the participant's contracts, then opens that contract with a success notice. An uncertain response refreshes the proposal before matching the contract. If verification or lookup fails, Check hiring status performs reads only.
- Both participants open a shared contract workspace with agreed terms, execution milestones, deadlines and cancellation or dispute context. Final milestone approval completes the contract. Participants can request mutual cancellation in Contract support.
- Proposal submission uses the returned bid instead of creating a temporary fake bid.
- Public copy does not claim unimplemented payments, verification badges, partner relationships, or live marketplace statistics.

## Development and verification

From `Frontend`:

On the restored Windows environment, use `npm.cmd` for these commands because PowerShell blocks `npm.ps1`. See [Environment recovery](../docs/ENVIRONMENT_RECOVERY.md) for current verification results and blockers.

```powershell
npm run dev
npm run build
npm run lint
npm run test:ui
```

The browser suite uses Microsoft Edge and port 5174. It can start Vite itself or reuse an existing server at that address. Tests intercept API requests with isolated fixtures; they do not mutate the development database. Screenshots are written to ignored `test-results/`.

From the repository root on Windows, run `Backend/env/Scripts/python.exe -B Frontend/tests/support/run_negotiation_live.py` for the integrated participant workspace workflow. The runner creates a uniquely named local PostgreSQL test database, logs in two synthetic participants and two unrelated profile-complete users, serves the SPA on port 5187 and points its shared API client at an isolated Django server. It checks the pinned hire, immutable delivery versions, private downloads and automatic completion before dropping the database. Direct workspace navigation and nested downloads are also exercised as unrelated clients and freelancers. File samples and private storage are temporary. Screenshots are written to the live test's directory under `Frontend/test-results/`.

Theme fixtures cover the light default and persistence of the selected mode. A saved dark preference applies before React mounts.

## Profile photos and two-factor authentication

Photo uploads save independently from the profile form. The browser checks JPG/PNG and 2 MB limits; the backend validates image content and creates a resized JPEG. Server validation messages appear next to the upload controls. Browser preview URLs are released when replaced or unmounted.

The Security section supports inline enrollment, QR/manual entry, verification, and OTP-protected disabling. Login holds its five-minute challenge in component state; JWTs are stored only after confirmation. Refreshing the login screen starts the credentials step again. Setup secrets are discarded when setup finishes or is cancelled.

Backend confirmation rejects malformed codes, inactive users, changed credentials, expired or reused challenges, and challenges with five failed attempts. Authentication operations are also rate limited. Challenge state uses Django's configured cache: local development uses the default process-local cache. A deployment with multiple workers must configure a shared cache with atomic `add` and `incr` operations, such as Redis. Restarting or clearing the cache expires pending challenges.

Backend regression command, from `Backend/core`: `python manage.py test users.test_account_security`.
Frontend regression command, from `Frontend`: `npm run test:ui`.
There are no recovery codes in this implementation; users must retain access to their authenticator.

## Asset source

`public/project-connection.svg` is original artwork for Dealancer. The workflow section uses `public/workspace.jpg` and is sourced from Unsplash:
https://images.unsplash.com/photo-1497366754035-f200968a6e72

Hero photography under the [Pexels License](https://www.pexels.com/license/): [web development by cottonbro studio](https://www.pexels.com/photo/6804595/), [data analysis by Nataliya Vaitkevich](https://www.pexels.com/photo/7173026/), and [server engineering by Christina Morillo](https://www.pexels.com/photo/1181354/). The AI category uses an original feedforward neural-network illustration.


## Client overview (Phase 2.5A)

The client sidebar reuses the authenticated account card, responsive drawer and theme switch. Settings opens the existing two-factor security panel. Overview links to jobs, incoming proposals and contracts. Proposal links open the participant-scoped proposal workspace.

The API supplies negotiation, milestone, cancellation and dispute histories separately. The overview checks the latest round for six eligible bids at a time. A plus sign marks a lower bound while more proposals await checking. The client can check the next batch or refresh the workspace. Proposals awaiting the freelancer are excluded. The attention list previews up to four items from the checked proposals and three recent active contracts. A dispute freezes delivery and cancellation actions.

Progress counts approved execution milestones. The summary shows the first milestone page and omits the progress bar on incomplete plans. Project rows use freelancer initials because the contract response has no freelancer photo or project thumbnail. Open contract leads to the shared, participant-scoped workspace. Incoming cancellation requests link to Contract support. Participants can read dispute decisions in Contract support. Issuing a ruling requires the independent moderator API.

## Freelancer overview (Phase 2.5B)

Active contracts include disputed work. Pending proposals use bid status independently of the latest negotiation round. The deadline card counts outstanding execution milestones due within the next seven days, including submitted work and frozen contracts. Select the card for overdue and upcoming milestones in deadline order. Times display in the browser's locale. Open the contract summary for undated milestones.

The initial preview checks three active contracts and four pending proposals. Load more details checks another batch, then additional milestone pages. A plus sign marks a partial deadline count. Incomplete milestone plans show a coverage message in place of progress. Refresh the workspace to reconcile changes made elsewhere.

Conditions awaiting the freelancer link to the proposal. Counteroffers awaiting the client appear under Awaiting client. An agreed proposal still requires client hiring. Disputed contracts expose case context and deadlines. Milestone attention items link to the corresponding execution milestone in the workspace.

## Participant contract workspace

The participant workspace at `/contracts/:id` opens execution milestones in agreed order. The `milestone` query parameter selects a milestone, including on mobile. Agreement shows the pinned plan and links to the job brief. Activity pages through recorded events, newest first. The contract payload omits a separate pricing-model field. Its immutable original plan identifies the model through the allocation rule: fixed-price milestones all have amounts, including zero, and hourly milestones all have null amounts. An absent or inconsistent plan displays an unavailable pricing model. The contract header and milestone allocations preserve cents. Empty or incomplete execution data does not produce a percentage.

The selected milestone loads its latest submissions before enabling participant actions. Freelancers can submit descriptions, HTTP(S) links and private files. Revised deliveries identify the previous version. Client reviews target the exact submission and version, with explicit approval confirmation or written revision feedback. A conflict or uncertain write triggers fresh reads before another decision. Progress and completion follow the returned contract and milestones. Each link has its own URL field. Browse or drop private files, then remove individual selections before submitting. Files with identical names remain separate. Version cards show review state and time, with the newest delivery expanded. Older versions load on demand. Authenticated downloads use the nested attachment endpoint.

Contract support uses the same authorized contract and its newest cancellation history page to determine the pending request. Older pages load on demand. A dashboard link pins the request UUID; a resolved link cannot authorize a decision on its replacement. A pending request permits ordinary work. The requester may withdraw, and the other participant may decline or explicitly confirm approval. Conflict and uncertain-write messages trigger authoritative reads before another decision.

Set `DEALANCER_CANCELLATION_TEST=1` for the focused disposable browser scenario, which verifies withdrawal, decline, continued delivery review and cancellation with approved work preserved. The default live scenario still checks automatic completion.

Participants can open a dispute in Contract support and optionally link a milestone or cancellation. Opening requires confirmation. The workspace refreshes case and cancellation state together. Both parties can add private evidence until an independent moderator resolves the case. The case detail supplies the exact pinned submission. Each download uses its dispute-specific attachment route. History pages load on demand. Use Refresh contract support to see another participant’s evidence or a moderator decision.

For the focused disposable PostgreSQL browser workflow, set `DEALANCER_DISPUTE_TEST=1` and run the existing negotiation runner. This mode creates an independent test moderator in the temporary database. Operational moderator assignment and the management/admin dashboard are deferred.

Set `DEALANCER_RESOLUTION_TEST=1` and run the same runner for Phase 2.5D.3a. It seeds three contracts with one approved milestone each, then runs only the live `REQUIRE_REVISION`, `APPROVE_SUBMISSION` and `CANCEL` scenarios. Both participant workspaces show the ruling and preserved evidence. The runner checks private download contents, available actions and persisted outcomes, including the moderator's identity on submission reviews. The PostgreSQL database and private storage are disposable.

Set `DEALANCER_DISPUTE_CONFLICT_TEST=1` and run the same runner for the Phase 2.5D.3b browser check. Both participants prepare a dispute before one submits. The stale confirmation receives a real HTTP 409, refreshes to the winning case and shows the freeze without replaying the write. The runner checks that only one case and opening activity persist. The separate-connection lock races run in `contracts.test_disputes`.
### Contract support navigation

Cancellation and Disputes share the Contract support tab. A plain support link opens Disputes while a case is unresolved and Cancellation otherwise. The selected section is recorded in the URL for refresh and browser history. Existing request and case links select their corresponding section and retain the record UUID. The amber freeze notice links to the active case from either section and from the other contract tabs.

## Phase 3 messaging and notifications

Messages is available from the shared sidebar and from participant proposal and contract workspaces. The inbox and conversation sit side by side on desktop. On mobile the inbox opens first, followed by a full-width conversation with a back link and persistent composer. Both themes use the shared Dealancer tokens. The inbox, header and incoming messages use the authorized counterpart's existing profile photo. Outgoing messages use the signed-in user's photo. Both fall back to name initials when the photo is absent or fails to load.

The protected workspace uses server-side inbox and thread search, bounded history pages, and a plain-text composer with a 5,000-character counter. Sending the first message starts the conversation. An initiation conflict opens the existing thread with the draft intact. Drafts stay in memory while the Messages workspace is open. Retrying unchanged text reuses its UUID. The server's lifecycle flags control the read-only state. Only focused, ordinary history at the bottom of the thread advances the read cursor. Search and inbox previews do not.

The focused thread polls for messages after its most recent UUID about every five seconds. The inbox and sidebar counts poll about every 15 seconds. Polling pauses while hidden or offline and refreshes on return. The shared Axios client coordinates same-session refresh and replays at most one rejected request with the original payload. Separate browser tabs do not share the in-flight refresh.

The shared top bar exposes a Notifications bell for profile-complete participants. Its popover previews the five newest entries. Each row can be marked read separately, and opening a linked entry also marks it read. Opening the popover alone leaves all entries unread. History at `/notifications` supports All and Unread filters with server pagination. Notification counts and chat counts remain separate. The current API provides no mark-all action.

Typed notification targets use existing workspace routes for proposals, negotiation history, contracts, milestones, cancellation requests and disputes. Older negotiation rounds and cancellation records remain available through the destination workspace's history controls. Unknown links show an unavailable message.

For notification UI checks on Windows, run `npm.cmd run test:ui -- --config=playwright.recovery.config.js tests/notifications.spec.js` from `Frontend`. The isolated PostgreSQL browser runner also accepts `DEALANCER_NOTIFICATION_TEST=1` to verify proposal and hiring notifications, deep links and persisted read state with synthetic accounts and email held in the outbox.

Phase 3.4 reran 49 mocked Chrome checks across messaging, notifications, workspace and account flows. The checks exercised both themes, mobile layouts, separate unread badges, profile gating and parallel polling through a single JWT refresh. The two live Chrome scenarios on disposable PostgreSQL verified cross-role messaging with uploaded photos and initials fallback, plus proposal and hiring alerts with persisted read acknowledgements.

For the mocked checks on the recovered Windows setup, run `npm.cmd run test:ui -- --config=playwright.recovery.config.js tests/messaging.spec.js --workers=2 --output=test-results/messaging` from `Frontend`. It captures light and dark desktop and mobile screenshots. For the live check, set `DEALANCER_MESSAGING_TEST=1`, `DEALANCER_PLAYWRIGHT_CONFIG=playwright.recovery.config.js` and `DJANGO_SETTINGS_MODULE=core.recovery_settings`, then use the existing isolated PostgreSQL browser runner above. The runner verifies the persisted thread, read cursor and closure with synthetic participants and in-memory email.
