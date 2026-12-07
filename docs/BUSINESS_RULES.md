# Marketplace Business Rules

These are intended invariants for future changes, not claims that all legacy code already enforces them. Inspect current source and migrations before implementation.

## Users, profiles and taxonomy

- `CustomUser` has a UUID primary key, unique email login and role `CLIENT` or `FREELANCER`; registration creates the corresponding one-to-one profile. Preserve current profile-creation signals.
- `SkillCategory` owns skills; profiles and jobs select categories/skills. `FreelancerSkill` is unique per freelancer/skill pair. The legacy `jobs.Category` remains; current taxonomy uses `users.SkillCategory`. Do not create a competing taxonomy or delete legacy tables without a planned migration.
- Jobs require 1–2 categories and 0–5 skills per category; general categories with no skills are valid. Completed freelancer profiles require 1–3 categories with 1–5 skills each. A taxonomy update validates the submitted IDs together with the existing categories or skills omitted from the request. Clearing both collections returns the profile to an incomplete draft. Keep partial drafts and photo-only saves valid.
- Validate category/skill membership, duplicates, positive delivery duration, budget ordering and numeric bounds server-side. Validate PATCH using combined stored and submitted state; explicitly check `None` for numeric limits.

## Jobs, bids and contracts

- A job belongs to a client. A bid belongs to a freelancer and job, unique per pair. A contract links client, freelancer, one job and one accepted bid; job/accepted-bid links are one-to-one and accepted bid deletion is protected.
- Only freelancers may submit proposals, only to open jobs, never their own. Edits cannot reassign jobs or bypass bid lifecycle. Derive ownership from `request.user`; status, accepted bid and contract amount are server-controlled.
- States: jobs `OPEN`, `IN_PROGRESS`, `COMPLETED`, `CANCELLED`; bids `PENDING`, `ACCEPTED`, `REJECTED`, `WITHDRAWN`; contracts `ACTIVE`, `COMPLETED`, `CANCELLED`. Terminal records must not silently reopen.
- Hiring must atomically accept the selected pending bid, reject other pending bids, move the job to `IN_PROGRESS` and create exactly one matching contract at the accepted amount. Lock and recheck competing rows inside `transaction.atomic()` using `select_for_update()`; return a controlled conflict for stale requests. An atomic block or `get_or_create()` alone does not ensure competing hires are safe.
- Keep linked job/contract transitions consistent within one transaction. Current endpoints allow either participant to complete/cancel a contract; changing to client approval is a product change requiring explicit scope and tests.
- Queue hiring email/notifications after commit, preferably using `transaction.on_commit`. A queue failure must not report a committed hire as failed; tasks should be retry-safe and observable.
- Keep database uniqueness and foreign keys as well as serializer checks. Add constraints/migrations with focused tests and assess existing rows first. Use historical models in data migrations and plan rollback/data preservation. Review cascades before deleting users/jobs/bids linked to contracts; do not erase marketplace history to clear a constraint.

## Money and product boundaries

- Use `Decimal`/`DecimalField`, never floating-point calculations for money. The UI formats USD; currency conversion and payment processing do not exist.
- Do not imply contract value is paid earnings. Reviews, payment processing, delivery approval and time tracking are not implemented. Talent search, notifications, finances and messaging remain placeholders; do not present placeholders as functional.
