# Railway Ticket Booking System (Bangladesh)

Production-minded MVP for searching, booking and verifying train tickets.

> **Status: initialization complete — no business features yet.**
> The approved documents in [`docs/`](docs/) are the source of truth. This
> repository intentionally contains **no booking, payment, ticket or
> verification logic** until their stages are approved (see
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
| Backend | Express 5 + TypeScript (ESM), centralized error handling |
| Data | MongoDB **Atlas** (native `mongodb` driver — no ODM) + Zod |
| Validation | Zod (environment config today; HTTP boundary per `docs/04`) |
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
├── server/                # Express API (modular monolith)
│   └── src/config, src/lib, src/middleware, src/modules, src/shared
├── package.json           # npm workspaces + root scripts
├── .env.example           # All environment variables (template)
├── .prettierrc / .prettierignore
└── README.md
```

Module rule (`docs/03` §2.2): business modules live under
`server/src/modules/<module>/` and own their collections; nothing outside a
module touches that module's collections (accessed through `getDb()`).

## Prerequisites

- **Node.js ≥ 20** (verified on Node 24) and npm 11+
- **MongoDB Atlas** — the only supported backend (stakeholder decision,
  2026-12-08). A connection string in `MONGODB_URI` is **required**; the API
  refuses to start without it. Even with an unreachable Atlas URI the API
  starts and `/health` reports `503` (see [Health check](#health-check)).

## Getting started

```powershell
# 1. Install workspace dependencies (from the repository root)
npm install

# 2. Create your environment file and set your Atlas URI (REQUIRED)
Copy-Item .env.example server\.env
#    then edit server\.env and replace MONGODB_URI with your Atlas connection
#    string — the API exits with a config error if it is missing.
#    optionally: Copy-Item .env.example client\.env.local   (NEXT_PUBLIC_* vars)

# 3. Terminal A — API on :4000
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

All variables are documented in [`.env.example`](.env.example) and validated
at boot by `server/src/config/env.ts` (Zod, fail-fast, **key names only** in
error output — values are never echoed).

- Load order: repository-root `.env` → `server/.env` (later does not override).
- `MONGODB_URI` is **required** (Atlas `mongodb+srv://` or `mongodb://` URI) —
  there is no localhost default; a missing/invalid value aborts boot with a
  message naming only the key, never the value.
- Connection strings are redacted (userinfo + query string stripped) before
  any logging.
- Files `.env`, `.env.local`, `server/.env`, `client/.env.local` are
  **git-ignored**; only `.env.example` is committed.
- Payment gateway, SMS/OTP and auth secrets are **absent on purpose** — those
  decisions are still open (`docs/01-requirements.md` §9 Q-1, Q-2).

## Health check

```http
GET /api/v1/health
```

| Situation | Response |
| --- | --- |
| Process up, MongoDB connected | `200 {"status":"ok","checks":{"database":{"status":"connected"}}…}` |
| Process up, MongoDB unreachable | `503 {"status":"degraded", …, "checks.database.error": "<reason>"}` |

Every response carries an `X-Correlation-Id` header, echoed as `correlationId`
in error envelopes. Security headers (helmet), a CORS allow-list and JSON
body size limits are applied globally.

## Verification status (honest)

Initialized 2026-12-07; **re-run 2026-12-08 after the native-driver change
(Amendment A)** in this environment:

| Check | Result |
| --- | --- |
| `npm install` (root workspace) | ✅ success; `mongoose` fully removed (0 refs in lockfile), `mongodb@7.10.0` installed (`npm ls` clean) |
| `npm run lint` (client + server) | ✅ success, no findings (2026-12-08) |
| `npm run typecheck` (server, `strict`, `noUncheckedIndexedAccess`) | ✅ success (2026-12-08) |
| `npm run format:check` | ✅ all files formatted (2026-12-08) |
| `npm run build` (client + server) | ✅ success — Next.js 16.5.1 compiled, `tsc` emitted (2026-12-08) |
| Boot **without** `MONGODB_URI` | ✅ fail-fast: process exits `1` with `[config] Invalid environment configuration -> MONGODB_URI: Required` — key name only, no values (2026-12-08) |
| Boot with placeholder Atlas URI (built output, `node dist/index.js`) | ✅ listening on :4000 (2026-12-08) |
| `GET /api/v1/health` with unreachable Atlas URI | ✅ **503 `degraded`**, `"error":"querySrv ECONNREFUSED _mongodb._tcp.railway-verify.invalid.mongodb.net"` (2026-12-08) |
| Connection-string redaction in logs | ✅ logged URI had userinfo and query string stripped: `mongodb+srv://railway-verify.invalid.mongodb.net/railway_booking` (2026-12-08) |
| `GET /` (API root) | ✅ `200 {"name":"railway-ticket-booking-api",…}` (2026-12-08) |
| `GET /health` (root) | ✅ verified **404** with the standard envelope — the previously documented "alias" claim was false and has been removed from README and the health route (2026-12-08) |
| Unknown route (`POST /nope`) | ✅ uniform error envelope `{"error":{code,message,correlationId}}` (2026-12-07) |
| Security headers present | ✅ helmet headers + `X-Correlation-Id` observed (2026-12-07) |
| Web app starts (`npm run dev:client`) | ✅ listening on :3000, `GET /` returned **HTTP 200** (2026-12-07; default template page — no product UI yet) |
| Graceful shutdown path (`SIGINT` → `disconnectDatabase()`) | ⚠️ **not runtime-verified** — the harness kills processes without delivering signals; code compiles and typechecks only |
| MongoDB **connected (200)** health path | ❌ **not verified** — needs a real Atlas URI; no local `mongod`/Docker exists here (and Atlas is now the only supported backend) |
| OpenAPI file still valid YAML after formatting | ✅ parsed successfully |

No feature, test or integration is claimed to work beyond the rows above.

## Scope: what is intentionally NOT implemented

Per the approved exclusions (`docs/01-requirements.md` §6.2 X-1…X-19):

- cancellation, refunds, waitlists, ticket limits, quota pools
- booking / seat-hold / payment / ticket / verification flows
- admin catalog management, audit log, notifications, analytics
- authentication flows (Better Auth integration comes with the auth stage)

This stage delivered only: project scaffolding, environment configuration,
centralized error handling and a health endpoint.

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
