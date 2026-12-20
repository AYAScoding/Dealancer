# Marketplace Business Rules

These are intended invariants for future changes, not claims that all legacy code already enforces them. Inspect current source and migrations before implementation.

## Users, profiles and taxonomy

- `CustomUser` has a UUID primary key, unique email login and role `CLIENT` or `FREELANCER`; registration creates the corresponding one-to-one profile. Preserve current profile-creation signals.
- `SkillCategory` owns skills; profiles and jobs select categories/skills. `FreelancerSkill` is unique per freelancer/skill pair. The legacy `jobs.Category` remains; current taxonomy uses `users.SkillCategory`. Do not create a competing taxonomy or delete legacy tables without a planned migration.
- Jobs require 1–2 categories and 0–5 skills per category; general categories with no skills are valid. Completed freelancer profiles require 1–3 categories with 1–5 skills each. A taxonomy update validates the submitted IDs together with the existing categories or skills omitted from the request. Clearing both collections returns the profile to an incomplete draft. Keep partial drafts and photo-only saves valid.
- Validate category/skill membership, duplicates, positive delivery duration, budget ordering and numeric bounds server-side. Validate PATCH using combined stored and submitted state; explicitly check `None` for numeric limits.

## Jobs, bids and contracts

- Open jobs are visible to eligible marketplace users. Closed job briefs remain visible to the posting client and freelancers who applied. Only the posting client can read competing proposals. Each applicant retains access to their own proposal and negotiation history. Contract details are participant-only.
- A job belongs to a client. A bid belongs to a freelancer and job, unique per pair. A contract links client, freelancer, one job and one accepted bid; job/accepted-bid links are one-to-one and accepted bid deletion is protected.
- Only freelancers may submit proposals, only to open jobs, never their own. Edits cannot reassign jobs or bypass bid lifecycle. Derive ownership from `request.user`; status, accepted bid and contract amount are server-controlled.
- States: jobs `OPEN`, `IN_PROGRESS`, `COMPLETED`, `CANCELLED`; bids `PENDING`, `ACCEPTED`, `REJECTED`, `WITHDRAWN`; contracts `ACTIVE`, `COMPLETED`, `CANCELLED`. Terminal records must not silently reopen.
- Hiring must atomically accept the selected pending bid, reject other pending bids, move the job to `IN_PROGRESS` and create exactly one matching contract at the accepted amount. Lock and recheck competing rows inside `transaction.atomic()` using `select_for_update()`; return a controlled conflict for stale requests. An atomic block or `get_or_create()` alone does not ensure competing hires are safe.
- Keep linked job/contract transitions consistent within one transaction. An active contract can be cancelled by mutual consent or an independent moderator's dispute ruling. Only approval of the last outstanding milestone completes a contract and its job.
- A queue failure must not report a committed hire as failed. The current hiring email task is queued after commit. Phase 3 will persist in-app notifications and email intent inside the marketplace transaction, with email dispatched asynchronously after commit.
- Keep database uniqueness and foreign keys as well as serializer checks. Add constraints/migrations with focused tests and assess existing rows first. Use historical models in data migrations and plan rollback/data preservation. Review cascades before deleting users/jobs/bids linked to contracts; do not erase marketplace history to clear a constraint.

## Proposal versions and direct hire

- A published version contains the cover letter, decimal proposal amount, positive estimated duration and budget type. Each milestone has a scope and a cumulative due day from contract start. Positions follow input order. Due days may coincide, never decrease, and end on the final proposal day.
- Fixed-price milestone amounts sum exactly to the proposed amount. Hourly milestones have no price and the existing hourly proposal amount retains its meaning. A job with proposals keeps its budget type.
- Submit `milestones` as a list of objects with `scope`, `due_day` and (for fixed price) `amount`. Omitting the list on creation generates one milestone. An edit publishes a new snapshot. A flat edit to a single milestone adjusts its amount and final day; multi-milestone edits preserve the plan unless a replacement list is supplied. Incompatible totals or deadlines are rejected.
- Bid responses include flat terms, `proposal_version_id` and ordered milestones. Before negotiation, PATCH may include the current proposal_version_id to detect stale edits. After a resolved negotiation it is required. Direct hiring of version 2 or later requires the current proposal_version_id. A stale ID returns 409. An empty-body hire remains valid for an unrevised bid with no negotiation history. Contract responses expose `hired_version` and contractual terms from that snapshot.
- Withdraw a published proposal or cancel its job to retain history. Hard deletion of a bid or a job containing proposals is blocked. Proposed milestones record immutable terms. Negotiation state belongs to the round. Hiring copies the agreed plan into separate contract milestones whose execution statuses track delivery and review.

## Proposal negotiation

Only the job owner and the bidding freelancer can read a bid's negotiation history. Mutations require an open job, pending bid, the authorized role, and the expected current proposal version. Each request targets an immutable snapshot. Comments record discussion. Accepting a request means agreement to its existing structured terms. To change scope, money, deadlines or milestones, the freelancer must counter with a complete revised proposal.

| Endpoint under `/api/bids/{bid_id}/` | Action |
| --- | --- |
| `GET negotiations/` | Participant history, newest first, 20 per page. Returns the target and counter snapshots with ordered milestones. |
| `POST negotiations/` | Client opens a round with `proposal_version_id` and `comment`. After the first round, include the latest resolved `previous_round_id`. |
| `POST negotiations/{round_id}/respond/` | Freelancer sends `proposal_version_id`, `decision` (ACCEPT, DECLINE, COUNTER), and an optional comment. COUNTER requires `terms` with cover_letter, proposed_amount, estimated_days, and milestones. |
| `POST negotiations/{round_id}/review/` | Client sends the counter's version ID as `proposal_version_id` and `decision` (AGREE, DECLINE, REQUEST_CHANGES). REQUEST_CHANGES requires a new comment and returns the new round. |
| `POST accept/` | With negotiation history, the client must identify the latest AGREED round as `negotiation_id` and its exact current `proposal_version_id`. |

A bid can have one round awaiting a participant at a time. Multiple bids for the same job can have open rounds or agreements. Accepting existing terms or agreeing to a counter records an agreement only. Declining closes the round and leaves the bid pending. Further changes supersede the counter and start a round on its snapshot. A newer round or proposal revision invalidates earlier hiring eligibility. Ordinary bid edits are blocked during unresolved rounds and require the current version ID after a resolved round.

Explicit hiring closes unresolved competing rounds in the hiring transaction. Withdrawal and cancellation also close unresolved rounds. Completed responses and agreements stay in history. Stale state, round, or version returns HTTP 409. History remains available after withdrawal, rejection or cancellation.

## Money and product boundaries

- Use `Decimal`/`DecimalField`, never floating-point calculations for money. The UI formats USD; currency conversion and payment processing do not exist.
- Do not imply contract value is paid earnings. Marketplace ratings, payment processing and time tracking remain outside the delivery workflow. Talent search, notifications, finances and messaging remain placeholders; do not present placeholders as functional.

## Contract milestone execution (Phase 2.2)

Hiring creates one execution milestone per milestone in the pinned proposal, in the same transaction. Each starts OPEN and can run in parallel. Position is display order. The proposal has a single agreed scope field, so the execution title and scope both copy its full text. Fixed prices copy exactly. Hourly allocations remain null.

A due day measures elapsed 24-hour days from the UTC contract creation timestamp. Equal offsets yield equal deadlines. A legacy contract that predates its imported baseline has no evidenced milestone deadline and exposes null. A genuinely published snapshot dated after the hire is inconsistent and stops backfill. The API derives overdue status at read time for outstanding milestones with a known deadline, including work awaiting review or revisions.

Legacy CLOSED_WITH_CONTRACT and CANCELLED_WITH_CONTRACT rows describe historical parent outcomes. They carry no implied submission or approval.

## Deliveries and reviews (Phase 2.3)

The assigned freelancer submits a description and optional links or private files. Each milestone starts OPEN. A first submission creates version 1 and moves the milestone to SUBMITTED. Late delivery is allowed. The contract client normally reviews the latest version. A dispute ruling can also issue that review. Each version receives at most one review. REQUEST_REVISION requires a nonblank comment and moves the milestone to REVISION_REQUESTED. A resubmission must name that exact prior submission and creates the next immutable version. Revision rounds within the agreed milestone scope are unlimited. The API requires a revision explanation and preserves the agreed scope. It cannot determine whether a requested change falls within that scope. Participants can raise a scope dispute.

APPROVE makes the milestone APPROVED. When every milestone in the pinned plan is approved, the same transaction completes the job and contract. Both manual completion endpoints return 409. Terminal contracts are read-only.

Stale submissions, duplicate reviews and closed-contract writes return 409. The submission UUID identifies the snapshot and the version number confirms what the client saw. The previous_submission_id on a revision prevents an old browser tab from publishing work against a newer request.

## Mutual cancellation (Phase 2.4A)

Either participant may request cancellation of an active, undisputed contract with a nonblank reason. One request may be PENDING at a time. Work, deadlines, submissions and reviews continue. Only the requester can withdraw. Only the other participant may approve or decline, with an optional response comment. WITHDRAWN and DECLINED leave the contract active. A later request has a fresh UUID and cannot be resolved through an earlier request.

Approval changes the request to APPROVED, cancels the contract and job, and closes OPEN, SUBMITTED and REVISION_REQUESTED milestones as CANCELLED_WITH_CONTRACT. Approved milestones, submissions, files and reviews remain intact. The linked CANCELLED activity records the approving participant. If final milestone approval wins the job lock first, completion makes the pending request OBSOLETE with no responder. The final reviewer triggers that activity. The losing operation receives 409.

The old contract cancellation action and job status change both return 409 for hired work. The owner can still cancel an open job before hiring. Historical cancellations retain their original evidence without retroactive consent records.

## Dispute resolution (Phase 2.4B)

Either participant can open a dispute on an active contract. Reasons are CANCELLATION, EXCESSIVE_REVISIONS, SCOPE_VIOLATION, DELIVERY_QUALITY, INACTIVITY and OTHER. The opening description is required. An optional milestone pins its latest submission at opening. An optional cancellation reference identifies the request being discussed. Any pending cancellation becomes OBSOLETE immediately, even when the discussion concerns another request. Resuming work requires a fresh cancellation request for any later mutual cancellation.

One OPEN or UNDER_REVIEW dispute freezes submissions, reviews and cancellation actions across the contract. Work remains readable. Both participants may submit statements and private attachments until resolution. Deadlines retain their agreed timestamps. An independent moderator starts review, then an independent moderator issues a written decision. The two moderators may differ. The exact latest evidence must be acknowledged when resolving.

| Decision | Effect |
| --- | --- |
| RESUME | Lift the freeze and keep milestone states unchanged. |
| REQUIRE_REVISION | Record a revision review with the explanation on the pinned, current, unreviewed submission. |
| APPROVE_SUBMISSION | Approve that same eligible submission. The last approval completes the job and contract. |
| CANCEL | Cancel the job and contract and close unfinished milestones. Preserve approved work and all evidence. |

The ruling records the actual moderator as reviewer. A previously reviewed version cannot be reviewed again. If there is no eligible submission, the available outcomes are RESUME and CANCEL. RESOLVED disputes remain readable and immutable. No financial, refund or appeal action follows a decision.

## Phase 3 messaging and notification rules

Messaging is implemented in the backend and frontend. Persistent notifications and the critical-email outbox are pending.

- One private conversation per Bid survives proposal revisions and hiring. On an open, unhired job, only the client may initiate after proposal submission while the bid is pending. Either participant may initiate for the matching accepted bid on an active contract with an in-progress job. The first message and conversation commit together. Both participants may send once initiated while eligible, including during pending cancellation and active disputes.
- Rejected and withdrawn proposals, cancelled jobs (even with pending bids), and completed or cancelled contracts retain read-only message history. A hire through a different bid grants no messaging rights on competing bids. Participants may still update their own read state for existing history.
- All messaging operations retain the existing authenticated account and profile-completion requirements. Messages are plain text, nonblank, and at most 5,000 characters. Chat uses HTTP polling with paginated history, scoped search and private unread cursors. WebSockets are outside Phase 3. Count only messages from the other participant beyond the caller's cursor. Phase 3 excludes attachments, read receipts, typing indicators and online presence.
- Persist recipient notifications in the same transaction as the marketplace outcome. Use deterministic keys per recipient and event. Chat only affects messaging unread counts.

| Event | In-app recipients | Critical email recipients |
| --- | --- | --- |
| Proposal submitted | Job owner | None |
| Hire and hiring-related proposal rejection | Hired freelancer and each rejected applicant receive their respective outcome | Same recipients |
| Negotiation request or request for changes | Freelancer | None |
| Freelancer negotiation response | Client | None |
| Client counteroffer decision | Freelancer | None |
| Milestone submission or resubmission | Client | None |
| Milestone revision request or approval | Freelancer | None |
| Contract completion or cancellation | Both participants | Both participants |
| Cancellation requested | Other participant | Other participant |
| Cancellation withdrawn or declined | Other participant | None |
| Cancellation approved | Both participants through the contract-cancelled entry linked to the request | Both through the contract-cancelled email |
| Dispute opened | Other participant | Other participant |
| Dispute review starts | Both participants | None |
| Dispute evidence submitted | Other participant | None |
| Dispute resolved | Both participants | Both participants, consolidated with closure email when applicable |

A dispute ruling that completes or cancels a contract retains distinct resolution and closure entries in-app and produces one consolidated critical email per recipient. A ruling that records a milestone review also emits the corresponding in-app review event. Automatic cancellation obsolescence is covered by the triggering event. Account verification and password reset are separate from marketplace notifications.
