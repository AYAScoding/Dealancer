# Security Requirements

Apply this guide to authentication, authorization, uploads, private data, and security-sensitive integrations. Use relevant framework documentation for unfamiliar/version-sensitive behavior; never send secrets or private user data to Context7.

## Authentication and authorization

- Enforce authentication, role, profile-completion and ownership on the backend. Protected React routes and hidden controls are UX only. Scope list querysets explicitly: DRF object permissions do not automatically filter list rows.
- Only clients manage their own jobs or hire from their proposals; freelancers manage only their own eligible bids; contracts are visible only to participants unless an explicit admin workflow exists. Keep other freelancers' bids and private user fields out of public serializers. Keep onboarding metadata/security endpoints available to authenticated incomplete profiles.
- Use explicit serializer allowlists/read-only fields. Never trust client-supplied owner, role, staff/verification, status, accepted bid, amount, ratings or other privileged values.
- Test denied access with a second client and a second freelancer, not only anonymous requests.

## Public identities and resource access

Marketplace routes and payloads use UUID v4 strings in the existing `id` and relationship fields. Jobs, bids, versions, proposed milestones, negotiation rounds and contracts retain their database primary keys for joins. PostgreSQL generates unique public IDs and rejects edits. Category and skill IDs remain integers. Accounts already use UUID primary keys and profile reads and writes resolve the caller through `request.user`.

Open job briefs are discoverable to authenticated users with complete profiles. After a job closes, its owner and freelancers who applied can still read the brief. Each freelancer sees only their own proposal. The client sees proposals only on their own job. Both contract participants can read their contract. Private lookups are scoped before resolving the ID. A wrong-role participant can receive 403, an unrelated caller receives 404, and a stale version on an authorized workflow receives 409.

Apply the same rules to contract milestones, submissions, attachments (including downloads), cancellations, disputes and future payments. Derive participants from stored relationships. Resolve children through the authorized parent and recheck the selected version or round under the shared job lock before writes. Test lists, detail reads, writes and nested actions using known foreign UUIDs.

## Credentials and two-factor authentication

- Use Django password hashing, validators and token utilities. Apply registration-strength password validation to resets. Registration and recovery responses should protect account existence. Invalid verification and reset links return a generic error. Logout can revoke only the authenticated account's refresh token. Keep raw HTTP errors out of console logs because their request configuration can contain credentials.
- Preserve login response `{user, tokens: {access, refresh}}` and 2FA challenge `{requires_2fa, ephemeral_token}`. Do not issue JWTs before OTP succeeds.
- 2FA challenges are signed, five-minute, single-use, credential/secret-bound, limited-attempt and throttled; require active/verified accounts. Keep OTPs as six-character strings and verify timezone-aware. Do not widen windows to mask clock drift.
- Keep ephemeral challenge/setup secrets in component memory, never localStorage, URLs, analytics or logs. Keep pending setup stable on retries; regenerate only on explicit restart. Never return an enrolled TOTP secret. Disable requires a current OTP; do not add a recovery bypass.
- Preserve JWT refresh rotation/blacklisting, bounded retries and logout cleanup. Avoid interceptor loops and blind retries of state-changing requests. JWTs currently use localStorage and remain exposed to XSS; an HttpOnly-cookie migration requires coordinated backend, CSRF, refresh, CORS and frontend changes.

## Input, browser and network safety

- Escape untrusted React text; do not render user content with unsafe HTML or `eval`. Validate external URL schemes. Do not fetch arbitrary user URLs server-side without SSRF controls.
- Keep CSRF protection for cookie/session authentication. CORS is not authentication; use narrow allowed hosts/origins. Never resolve permission problems through wildcard CORS, disabled checks or public DEBUG.
- Never commit, print or screenshot `.env` values, credentials, JWTs, passwords, OTPs, QR secrets or real account data. Vite environment variables are public. Use synthetic identities and redacted logs; do not copy hardcoded local credentials into code.

## Profile photos

Reuse `SafePhotoField`: JPG/JPEG/PNG extension allowlist plus actual image decoding, 2 MB and 12-million-pixel limits, single-frame/decompression-bomb checks, metadata stripping, and generated ≤512-pixel JPEG. Never trust browser MIME, filename or validation; reject SVG/HTML. Upload via shared Axios and `FormData` (browser supplies boundary). Save the new photo before deleting the old; clean up after commit, never accept caller filesystem paths, and revoke temporary preview URLs. Delivery and dispute files use the private storage and authorized download routes described below.

For multi-worker deployments, Django process-local cache is insufficient for 2FA challenges; use a shared cache with atomic operations. Celery's Redis broker does not configure Django's cache. See [KNOWN_ISSUES.md](KNOWN_ISSUES.md) for current security limitations.

## Cancellation history

Reasons and response comments are private to the two contract participants and authorized moderators inspecting an explicitly referenced request. Scope every request through the authorized contract, then check the exact pending request and actor under the job lock. Derive identities, status and timestamps on the server. The admin is inspection-only. PostgreSQL prevents edits to original request evidence, changes after resolution and deletion. The participant deciding a request must differ from its requester.

## Private delivery files

The deliveries storage alias uses Backend/core/private_deliveries, outside MEDIA_ROOT. Keep this directory private to the application account, outside web-server media and static mappings, and excluded from Git. The backend generates object names. A participant must follow the authorized contract, milestone, submission and attachment chain to download. Responses force a binary attachment, disable sniffing and prohibit caching. Keep the same access checks when replacing the Django storage alias with private object storage.

The [live browser runner](../Frontend/UI-NOTES.md) exercises the API with unrelated, profile-complete accounts and known participant resource identifiers. It also checks private download contents against synthetic originals.

Set SUBMISSION_MAX_FILE_BYTES (default 26214400), SUBMISSION_MAX_FILES (default 5), and SUBMISSION_FILE_TYPES (comma-separated subset of pdf,txt,png,jpg,jpeg) in the backend environment. PNG and JPEG files undergo image verification and decoding with a 25-million-pixel ceiling. Text must be UTF-8. PDF checks inspect header and end markers only. Descriptions are limited to 10,000 characters and each version accepts up to ten HTTP(S) links without credentials. Links are stored as text and the server never fetches them.

Production requires malware scanning with quarantine until a clean result, request-size limits before multipart parsing, and storage quotas. This local implementation validates file formats. It does not scan for malware.

Run python manage.py audit_delivery_files during a quiet period. It covers both delivery and dispute attachments. The read-only command lists unreferenced generated names, missing attachment UUIDs and unexpected directories in the dedicated flat storage namespace. A crash or failed cleanup can leave an orphan. In-flight uploads can also appear unreferenced. Recheck findings after uploads finish and investigate before removal. A missing file requires recovery from backup.

## Dispute access

Grant contracts.moderate_dispute explicitly to a trusted active account or group through Django permissions. The migration assigns no moderators. Staff and superuser flags alone do not authorize the dispute API or dispute admin records. Restrict permission administration to trusted operators. Django admin is inspection-only for disputes, statements and attachments. A moderator who is a contract participant can act as a participant only on that case.

The moderator permission grants case-wide access to the dispute queue, statements, private evidence and explicitly linked delivery or cancellation evidence. It does not expand the general contract queryset. Both participants can read each other's statements and files, including after closure. Only participants can add evidence. Never publish storage keys or serve the private directory through media routes. The upload restrictions, malware scanning requirement and recovery procedure above also apply to dispute files.

The service rechecks permission, nonparticipation and state under the shared job lock. Database triggers protect immutable evidence and verify an independent moderator grant when each transition occurs. Historical decisions remain valid after permission removal. The marketplace audit checks evidence links, actors, event counts, outcomes and attachment metadata. The private file audit checks physical presence separately.

## Phase 3 messaging and notification access

Messaging and notification authorization, public identity, and read-state isolation are implemented in the backend.

- Require an authenticated, active, verified account with a complete profile for every messaging operation, including history, search, lists, unread counts and read acknowledgements. Apply the gate in DRF and preserve the frontend profile gate.
- Scope conversation access to the job owner and bidding freelancer. Scope messages and cursor targets through the authorized conversation, and scope notifications through their recipient. Staff and dispute moderation do not grant chat access. Return 404 for unrelated or hidden resources. Public UUIDv4 identifiers are unique and immutable. They identify resources without authorizing access. Never expose internal database IDs.
- Derive sender, participants and recipient from stored relationships and the authenticated user. Validate message text and render it with React escaping. Keep private content out of logs and email summaries. Expose only the caller's unread state. Keep outbox rows and sensitive delivery data out of participant APIs and log sanitized failure codes.
- Phase 3.4 verified foreign and mismatched UUID denial, recipient-scoped history and read actions, messaging profile gates, monotonic cursors, retry keys and terminal lifecycle races on disposable PostgreSQL. Browser checks verified the profile gate and a single JWT refresh across parallel polling requests within one tab. The browser tests do not substitute for backend authorization checks. [Acceptance record](ENVIRONMENT_RECOVERY.md#phase-34-acceptance)
- Marketplace email contains a generic outcome and excludes cancellation reasons, dispute evidence and private message text. Only the scoped notification API can mark recipient entries read. Delivery snapshots are private. The operator status command exposes aggregates and sanitized failure categories, without addresses or email contents.
