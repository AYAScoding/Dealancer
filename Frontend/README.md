# Dealancer

Dealancer is a local-first freelancing marketplace. Clients post jobs, compare proposals and hire a freelancer against an agreed proposal version. Freelancers define milestone plans, negotiate terms and track their applications through the React and Vite frontend.

The SPA uses React Router, a shared Axios client and CSS theme tokens for cream and emerald light mode and charcoal-green dark mode. Django REST Framework serves the API from a modular monolith backed by PostgreSQL. The users app owns accounts, profiles and two-factor authentication. Jobs owns proposals, negotiations and hiring. Contracts owns execution milestones, private deliveries, revision and approval history, mutual cancellation and disputes.

The backend supports contract execution through its API. Phase 2.5 brings those participant workflows into the dashboards and contract workspace. See [project status](../PROJECT_STATUS.md), [frontend development and UI notes](UI-NOTES.md) and [architecture and backend setup](../docs/ARCHITECTURE.md).
