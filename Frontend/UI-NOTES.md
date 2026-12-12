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

- Dashboard counts are calculated from the current user's jobs, bids, and contracts, including paginated API results. Contract value is not represented as paid earnings.
- Marketplace filters and sorting are functional and stored in the URL. The current implementation loads the collection before filtering; move to server-side pagination/filtering when volume warrants it.
- The job-detail drawer supports structured proposal submission, revision, negotiation and final hiring. Freelancer proposal rows in the dashboard deep-link to the same drawer. A single delivery follows the flat proposal terms until the freelancer customizes the milestones. Fixed-price allocations are checked in integer cents; hourly plans use deliverables and cumulative due days.
- Negotiation history loads the newest page first and displays rounds in chronological order. Earlier pages are available on demand. Comparing a counteroffer shows both snapshots, including milestone changes. HTTP 409 refreshes the job and history and requires a fresh decision. Final hiring sends the reviewed version and, for negotiated bids, its eligible agreement ID. A failed hire response is reconciled against the accepted bid and version.
- Both roles can see their contracts. The dashboard still offers legacy completion and cancellation controls. On active contracts these return HTTP 409. Final milestone approval completes the contract. Participants can request mutual cancellation through the API.
- Proposal submission uses the returned bid instead of creating a temporary fake bid.
- Public copy does not claim unimplemented payments, verification badges, partner relationships, or live marketplace statistics.

## Development and verification

From `Frontend`:

```powershell
npm run dev
npm run build
npm run lint
npm run test:ui
```

The browser suite uses Microsoft Edge and port 5174. It can start Vite itself or reuse an existing server at that address. Tests intercept API requests with isolated fixtures; they do not mutate the development database. Screenshots are written to ignored `test-results/`.

From the repository root on Windows, run `Backend/env/Scripts/python.exe -B Frontend/tests/support/run_negotiation_live.py` for the integrated proposal workflow. The runner creates a uniquely named local PostgreSQL test database, logs in two synthetic users, serves the SPA on port 5187 and points its shared API client at an isolated Django server. It verifies the pinned contract version, two negotiation rounds and one captured hiring email before dropping the database. Screenshots are written to the live test's directory under `Frontend/test-results/`.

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


## Phase 2.5 participant workspace

1. Link the client and freelancer dashboards to their contracts and replace the legacy action buttons with milestone progress and role-appropriate next actions.
2. Show agreed scope, deadlines, delivery history and private downloads. Let freelancers submit and resubmit work and clients request revisions or approve the current delivery.
3. Surface mutual cancellation requests, dispute status, participant evidence and activity. Refresh affected records after HTTP 409. Keep frozen contracts readable.

Operational moderator assignment and the management/admin dashboard are deferred.
