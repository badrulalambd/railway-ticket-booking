# Railway Ticket Booking System (Bangladesh)

Production-minded MVP for searching, booking and verifying train tickets.

> **Status: the server is a deliberate bare boot (2026-12-08).** All prebuilt
> server code was removed at the stakeholder's instruction — only the layered
> structure remains, and the server code will be **written manually**. No
> business features exist. The approved documents in [`docs/`](docs/) are the
> source of truth (see
> [Scope](#scope-what-is-intentionally-not-implemented)).

---

## Contents

- [Stack](#stack)
- [Repository layout](#repository-layout)
- [Prerequisites](#prerequisites)
- [Getting started](#getting-started)
- [Scripts](#scripts)
- [Environment configuration](#environment-configuration)
- [Health check](#health-check)
- [Verification status (honest)](#verification-status-honest)
- [Scope: what is intentionally NOT implemented](#scope-what-is-intentionally-not-implemented)
- [Documentation](#documentation)

---

## Stack

| Layer | Technology |
| --- | --- |
| Frontend | Next.js (App Router) + React + TypeScript, Tailwind CSS v4, shadcn/ui |
| Backend | Express 5 + TypeScript (ESM) — bare boot only; module skeleton in `Route → Controller → Service → Model` order |
| Data | MongoDB **Atlas** (native `mongodb` driver — no ODM) + Zod |
| Validation | Zod — approved for env config and the HTTP boundary (`docs/03`, `docs/04`); **not yet wired** |
| Tooling | ESLint (flat config) + Prettier, `tsx` for dev, `tsc` for build |

Architecture: **modular monolith** — two processes (client, server), one
repository, one database. Microservices and unrequested abstractions are
explicitly rejected (`docs/03-architecture-and-database.md` §1.1).

## Repository layout

```
railway-ticket-booking/
├── docs/                  # Approved-source documents (read before coding)
├── client/                # Next.js app (frontend)
│   └── src/app, src/components/ui, src/lib
├── server/                # Express API — BARE BOOT + empty layered structure
│   └── src/
│       ├── index.ts                 # the only code: starts an empty Express app on :4000
│       ├── config/ lib/ middleware/ shared/   # empty (.gitkeep) — awaiting your code
│       └── modules/health/          # reference example of the module pattern:
│           ├── health.routes.ts     #   Route → Controller → Service → Model
│           ├── health.controller.ts #   (comment headers only, no logic)
│           ├── health.service.ts
│           └── health.model.ts
├── package.json           # npm workspaces + root scripts
├── .env.example           # All environment variables (template)
├── .prettierrc / .prettierignore
└── README.md
```

Module rule (`docs/03` §2.1–§2.2): each module lives under
`server/src/modules/<module>/` as four flat files —
`<module>.routes.ts` → `<module>.controller.ts` → `<module>.service.ts` →
`<module>.model.ts` — and owns its collections; nothing outside a module
touches that module's data. `health` is the reference example (comments only,
zero logic); copy its shape for the next module.

## Prerequisites

- **Node.js ≥ 20** (verified on Node 24) and npm 11+
- **MongoDB Atlas** — the only supported backend (stakeholder decision,
  2026-12-08). Not connected to anything yet: no config/db code exists until
  you write it. The bare boot starts with or without `MONGODB_URI`.

## Getting started

```powershell
# 1. Install workspace dependencies (from the repository root)
npm install

# 2. Create your environment file (template only — nothing loads it yet)
Copy-Item .env.example server\.env
#    set MONGODB_URI to your Atlas connection string for when you write the
#    config/data layers; the bare boot ignores it today.
#    optionally: Copy-Item .env.example client\.env.local   (NEXT_PUBLIC_* vars)

# 3. Terminal A — API on :4000 (bare boot: no routes, no env loading)
npm run dev:server

# 4. Terminal B — Web app on :3000
npm run dev:client
```

## Scripts

| Command | What it does |
| --- | --- |
| `npm run dev:server` | API with watch/restart (`tsx watch`) on port 4000 |
| `npm run dev:client` | Next.js dev server on port 3000 |
| `npm run build` | Builds both workspaces (`next build`, `tsc`) |
| `npm run lint` | ESLint in both workspaces |
| `npm run typecheck` | `tsc --noEmit` in both workspaces |
| `npm run format` / `format:check` | Prettier write / verify |

## Environment configuration

All variables are documented in [`.env.example`](.env.example).

> **Status:** no code loads or validates these values right now — `config/`
> is empty (the previous Zod validator was removed in the restructure). The
> template is the contract your `config/env.ts` should implement:
> `MONGODB_URI` required (Atlas only), fail-fast, key names only in errors.

- Planned load order: repository-root `.env` → `server/.env` (later does not
  override).
- Files `.env`, `.env.local`, `server/.env`, `client/.env.local` are
  **git-ignored**; only `.env.example` is committed.
- Payment gateway, SMS/OTP and auth secrets are **absent on purpose** — those
  decisions are still open (`docs/01-requirements.md` §9 Q-1, Q-2).

## Health check

**Status: NOT implemented.** The endpoint was removed in the 2026-12-08
restructure; only its module structure remains
(`server/src/modules/health/`). This is the contract to reimplement:

```http
GET /api/v1/health
```

| Situation | Response |
| --- | --- |
| Process up, MongoDB connected | `200 {"status":"ok","checks":{"database":{"status":"connected"}}…}` |
| Process up, MongoDB unreachable | `503 {"status":"degraded", …, "checks.database.error": "<reason>"}` |

## Verification status (honest)

**Current — after the 2026-12-08 restructure (bare boot), in this
environment:**

| Check | Result |
| --- | --- |
| `npm run lint` (client + server) | ✅ success, no findings |
| `npm run typecheck` (server, `strict`, `noUncheckedIndexedAccess`) | ✅ success |
| `npm run format:check` | ✅ all files formatted |
| `npm run build` (client + server) | ✅ success — Next.js 16.5.1 compiled, `tsc` emitted from the bare boot |
| Bare boot starts (`node dist/index.js`) | ✅ logs `[server] listening on http://localhost:4000 (bare boot, no routes)` — with **no `.env` present** (config loading no longer exists) |
| `GET /` | ✅ **404** `Cannot GET /` — expected: zero routes |
| `GET /api/v1/health` | ✅ **404** — expected: endpoint removed, not yet rewritten |
| Verification cleanup | ✅ port 4000 free, no `.env` files left behind |
| Web app starts (`npm run dev:client`) | ✅ `GET /` → **HTTP 200** (2026-12-07; client untouched by the restructure) |
| OpenAPI file still valid YAML | ✅ parsed successfully |

**Superseded (pre-restructure) verifications** — these described code that
**no longer exists** (removed on your instruction to keep structure only) and
must be re-established when the code is rewritten: Zod fail-fast on missing
`MONGODB_URI`, health `503 degraded` with redacted-URI logging, uniform error
envelope, helmet headers, `GET /` → `200`. They are history, not current
claims.

No feature, test or integration is claimed to work beyond the rows above.

## Scope: what is intentionally NOT implemented

Per the approved exclusions (`docs/01-requirements.md` §6.2 X-1…X-19):

- cancellation, refunds, waitlists, ticket limits, quota pools
- booking / seat-hold / payment / ticket / verification flows
- admin catalog management, audit log, notifications, analytics
- authentication flows (Better Auth integration comes with the auth stage)

The project currently delivers: workspace scaffolding + tooling, a Next.js
client shell, and a **bare-boot server with an empty layered structure**
(`Route → Controller → Service → Model`). The previously added environment
validation, database connection, logger, centralized error handling and
health endpoint were **removed in the 2026-12-08 restructure** and are meant
to be rewritten manually.

## Documentation

| Document | Purpose |
| --- | --- |
| [`docs/01-project-discovery.md`](docs/01-project-discovery.md) | Problem, users, risks, assumption register |
| [`docs/01-requirements.md`](docs/01-requirements.md) | Roles, FR/NA/AC, exclusions |
| [`docs/02-workflows-and-business-rules.md`](docs/02-workflows-and-business-rules.md) | State machines, BR/VR/EC, SM-1 simplification |
| [`docs/03-architecture-and-database.md`](docs/03-architecture-and-database.md) | Architecture, collections, indexes, security |
| [`docs/04-api-and-ui-specification.md`](docs/04-api-and-ui-specification.md) | API contract + UI/UX states |
| [`docs/openapi.yaml`](docs/openapi.yaml) | Machine-readable API contract |

**Open decisions before feature work:** Q-1 (payment provider), Q-2 (SMS/OTP),
Q-5 (booking window), Q-9/Q-10 (verification semantics), Q-12/Q-13 (SM-1 and
numeric proposals), plus the dependency list in `docs/03` §9.
