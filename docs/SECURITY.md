# Security Requirements

Apply this guide to authentication, authorization, uploads, private data, and security-sensitive integrations. Use relevant framework documentation for unfamiliar/version-sensitive behavior; never send secrets or private user data to Context7.

## Authentication and authorization

- Enforce authentication, role, profile-completion and ownership on the backend. Protected React routes and hidden controls are UX only. Scope list querysets explicitly: DRF object permissions do not automatically filter list rows.
- Only clients manage their own jobs or hire from their proposals; freelancers manage only their own eligible bids; contracts are visible only to participants unless an explicit admin workflow exists. Keep other freelancers' bids and private user fields out of public serializers. Keep onboarding metadata/security endpoints available to authenticated incomplete profiles.
- Use explicit serializer allowlists/read-only fields. Never trust client-supplied owner, role, staff/verification, status, accepted bid, amount, ratings or other privileged values.
- Test denied access with a second client and a second freelancer, not only anonymous requests.

## Credentials and two-factor authentication

- Use Django password hashing, validators and token utilities. Password resets use registration strength, non-enumerating responses, and distinguish invalid, expired and already-used links.
- Preserve login response `{user, tokens: {access, refresh}}` and 2FA challenge `{requires_2fa, ephemeral_token}`. Do not issue JWTs before OTP succeeds.
- 2FA challenges are signed, five-minute, single-use, credential/secret-bound, limited-attempt and throttled; require active/verified accounts. Keep OTPs as six-character strings and verify timezone-aware. Do not widen windows to mask clock drift.
- Keep ephemeral challenge/setup secrets in component memory, never localStorage, URLs, analytics or logs. Keep pending setup stable on retries; regenerate only on explicit restart. Never return an enrolled TOTP secret. Disable requires a current OTP; do not add a recovery bypass.
- Preserve JWT refresh rotation/blacklisting, bounded retries and logout cleanup. Avoid interceptor loops and blind retries of state-changing requests. JWTs currently use localStorage and remain exposed to XSS; an HttpOnly-cookie migration requires coordinated backend, CSRF, refresh, CORS and frontend changes.

## Input, browser and network safety

- Escape untrusted React text; do not render user content with unsafe HTML or `eval`. Validate external URL schemes. Do not fetch arbitrary user URLs server-side without SSRF controls.
- Keep CSRF protection for cookie/session authentication. CORS is not authentication; use narrow allowed hosts/origins. Never resolve permission problems through wildcard CORS, disabled checks or public DEBUG.
- Never commit, print or screenshot `.env` values, credentials, JWTs, passwords, OTPs, QR secrets or real account data. Vite environment variables are public. Use synthetic identities and redacted logs; do not copy hardcoded local credentials into code.

## Profile photos

Reuse `SafePhotoField`: JPG/JPEG/PNG extension allowlist plus actual image decoding, 2 MB and 12-million-pixel limits, single-frame/decompression-bomb checks, metadata stripping, and generated ≤512-pixel JPEG. Never trust browser MIME, filename or validation; reject SVG/HTML. Upload via shared Axios and `FormData` (browser supplies boundary). Save the new photo before deleting the old; clean up after commit, never accept caller filesystem paths, and revoke temporary preview URLs. Treat future private delivery attachments as a separate authorized feature with download/size limits.

For multi-worker deployments, Django process-local cache is insufficient for 2FA challenges; use a shared cache with atomic operations. Celery's Redis broker does not configure Django's cache. See [KNOWN_ISSUES.md](KNOWN_ISSUES.md) for current security limitations.
