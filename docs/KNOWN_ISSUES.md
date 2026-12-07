# Known Issues and Boundaries

Verify current source/configuration before acting; this file records known limitations, not a substitute for inspection.

## Security and backend

- Django settings contain hardcoded local secrets and DEBUG configuration; configuration hardening/rotation is separate authorized work. TOTP secrets are stored as a plain database field; there is no recovery-code workflow.
- Default Django cache is process-local and unsuitable for multi-worker 2FA. A deployment needs a shared cache with atomic `add`/`incr`; a Celery/Redis broker does not configure Django's cache.
- Marketplace API locking covers application writes. Direct ORM and Django admin edits can bypass lifecycle rules. Legacy inconsistent records require separate review. Proposal delivery duration and duplicate taxonomy IDs still need explicit validation.
- Backend `requirements.txt` omits Celery, a Redis client and a PostgreSQL driver although integrations/configuration reference them. A working local venv does not prove a clean install is reproducible. Resolve manifest gaps only in authorized dependency work.
- Completed freelancer-profile validation does not fully enforce intended minimum skills per category; see [BUSINESS_RULES.md](BUSINESS_RULES.md). Do not mistake photo-only draft support for completion validation.

## Frontend and product

- [`Frontend/UI-NOTES.md`](../Frontend/UI-NOTES.md) documents current design and workflow behavior, fixture-based test boundaries, lint findings, and follow-up priorities. Confirm time-sensitive details against source before relying on them.
- Playwright fixtures mostly intercept APIs: they test frontend flows, not backend permissions, database integrity, email delivery or payments. `two-factor-live.spec.js` is opt-in and creates/deletes a temporary account; run only against a confirmed disposable/local database, never production.
- Marketplace filtering currently loads the collection before client-side filtering; consider server-side pagination/filtering when volume warrants it. Dashboard counts include paginated results.
- Reviews, payment processing, delivery approval, time tracking and messaging are not implemented. Contract value is not paid earnings.

## Documentation and verification cautions

- Treat current source and committed migrations as authoritative. Root and Frontend READMEs contain outdated setup/roadmap claims; do not infer missing features from them.
- Do not deploy, reintroduce Render configuration, publish data, send real email, or enable external services without explicit request. Do not reset a development database or install dependencies to make checks pass.
