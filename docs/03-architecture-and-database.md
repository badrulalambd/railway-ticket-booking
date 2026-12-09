# 03 — Architecture & Database Design

| Field | Value |
| --- | --- |
| Status | **Draft — awaiting approval** |
| Stage | Architecture & data design (no code) |
| Author | Software Architecture |
| Date | 2026-12-07 |
| Predecessors | `01-project-discovery.md`, `01-requirements.md`, `02-workflows-and-business-rules.md` |
| Mandate | **Modular monolith. No microservices. No unnecessary abstractions.** Business rules in §02 remain the source of truth; this document says *how* they are carried, not *what* they are. |
| Amendment A | **2026-12-08 — approved by stakeholder:** the data layer uses the **official MongoDB native driver**, not Mongoose. Reason given: stakeholder instruction (Atlas-only backend, no ODM). Consequences recorded in §4. This supersedes the Mongoose rows in §1.1, §2.1, §4, §7, §8 and §9 where they conflict. |

> **Approval rule:** every proposed dependency, index and structural decision below is marked. Dependencies listed in §9 were **proposals** at the time of writing; the initialization stage (2026-12-07) subsequently installed the core stack — see §9 for the install status of each item.

> **Implementation status (amended 2026-12-08, restructure):** the server source was reduced to a **bare boot** (`src/index.ts` — starts an empty Express app, no env loading, no routes) plus an **empty layered skeleton** (`modules/health/health.{routes,controller,service,model}.ts` as the reference example of the Route → Controller → Service → Model pattern, comment headers only). All previously written code (Zod env validation, `lib/db.ts`, logger, error-handling middleware, health endpoint) was **removed at the stakeholder's instruction and will be written manually**. **No business module has been implemented** — the collections, indexes and flows below remain design, not code.

---

## 1. System Overview

### 1.1 Shape

Two deployable processes + one database, one repository, one CI pipeline:

```
Browser ──> Next.js (frontend + BFF-less static/SSR pages) ──> Express API ──> MongoDB
                                        │                         │
                                        └── Better Auth session ──┘
```

| Part | Choice | Why it fits the mandate |
| --- | --- | --- |
| Frontend | **Next.js (App Router) + TypeScript** | Server-rendered search pages (SEO + low-end device performance), one language across the stack |
| Backend | **Express + TypeScript** | Plain, boring, well-understood; no framework-level DI/magic to fight later |
| Data | **MongoDB (native driver `mongodb`) + Zod** — *amended 2026-12-08, replacing "MongoDB + Mongoose"* | Document model fits booking aggregates; with no ODM, Zod is the single validation layer and indexes are declared explicitly per module (see §4) |
| Auth | **Better Auth** | TypeScript-native, session management + extensibility (OTP, roles, TOTP) without hand-rolling auth |
| Validation | **Zod** | One schema language shared between API boundaries, forms and config |
| API style | **REST** | Resource-oriented, cacheable, trivially testable with curl/Supertest |

**Explicitly rejected:** microservices, message brokers, CQRS/event sourcing, DI containers, GraphQL, Redis (initially — see §9 R-2), ORM-over-ODM layers, repository abstractions with one interface and one implementation "for later".

### 1.2 Mermaid — architecture

```mermaid
flowchart TB
    subgraph Client["Browser"]
        UI["Next.js App Router<br/>React + TypeScript<br/>Zod client-side validation"]
    end

    subgraph Frontend["Next.js process"]
        Pages["Pages / RSC<br/>search, seat map, checkout,<br/>ticket, admin, verify"]
        BFF["Server Actions / Route Handlers<br/>(thin proxy to API, no business logic)"]
    end

    subgraph Backend["Express API process (modular monolith)"]
        MW["Middleware chain<br/>helmet · cors · rate-limit ·<br/>session · RBAC · zod validate"]
        M1["mod/auth"]
        M2["mod/catalog<br/>stations · trains · runs"]
        M3["mod/inventory<br/>seat maps · holds"]
        M4["mod/booking<br/>state machine"]
        M5["mod/payment<br/>provider adapter"]
        M6["mod/ticket<br/>PNR · QR"]
        M7["mod/verification<br/>(operator)"]
        M8["mod/admin<br/>+ audit log"]
        CORE["shared/<br/>config · errors · logger ·<br/>zod schemas · ids"]
    end

    subgraph Data["MongoDB (single database, replica set)"]
        AUTH[(auth collections)]
        CAT[(catalog collections)]
        BOOK[(bookings · payments<br/>seatAllocations · tickets)]
        LOG[(verificationLogs<br/>auditLogs)]
    end

    subgraph External["External providers"]
        SMS["OTP / SMS gateway"]
        PAY["Payment gateway"]
        MAIL["Email (optional)"]
    end

    UI --> Pages
    Pages --> BFF
    BFF -->|"REST / JSON"| MW
    MW --> M1 & M2 & M3 & M4 & M5 & M6 & M7 & M8
    M1 & M2 & M3 & M4 & M5 & M6 & M7 & M8 --> CORE
    M1 --> AUTH
    M2 --> CAT
    M3 --> BOOK
    M4 --> BOOK
    M5 --> BOOK
    M6 --> BOOK
    M7 --> LOG
    M8 --> CAT
    M8 --> LOG
    M1 --> SMS
    M5 --> PAY
    M6 -.-> MAIL
```

### 1.3 Runtime & deployment

- Both processes containerized from one repo; API scales horizontally (stateless sessions live in MongoDB via Better Auth).
- MongoDB as a **replica set** (even single-node) — required for multi-document transactions used by booking confirmation (BR-12).
- Reverse proxy terminates TLS; `X-Forwarded-*` trusted strictly.

---

## 2. Backend Architecture

### 2.1 Layering (per request)

```
route (Express) → zod parse → controller (thin) → service (business rules) → data access (native MongoDB driver)
                                 ↓
                        service errors → typed error mapper → HTTP status
```

| Layer | Contains | Must not contain |
| --- | --- | --- |
| Route | Paths, middleware wiring, schema (Zod) reference | Business decisions |
| Controller | Orchestration of one HTTP call, response shape | SQL/Mongo queries, business rules |
| Service | Business rules (BR-*), state machine, transactions | HTTP concepts, framework types |
| Data layer (native driver) | Collections, indexes, document constraints | Cross-document business flow |

**Rules of the monolith**

- **AM-1** Modules communicate by **importing service functions**, never by reaching into another module's collections. Each module owns its collections (accessed via the shared `getDb()` handle from `lib/db.ts`).
- **AM-2** No shared "utils" dumping ground — `shared/` holds only config, logging, error types, Zod primitives, ID generators.
- **AM-3** No dependency-injection framework; plain constructor/function composition wired in one composition root (`app.ts`/`server.ts`).
- **AM-4** No message bus. In-process domain events are allowed **only as fire-and-forget side effects** (e.g. `booking.confirmed → sendNotification`); the booking transaction never depends on them (BR-58: notification failure cannot roll back a booking).
- **AM-5** Cross-cutting middleware order is fixed and documented (§7.3).
- **AM-6** A module may only be split out into a service later with a documented reason and stakeholder approval — the architecture intentionally prevents "just in case" seams.

### 2.2 Backend modules

| # | Module | Owns collections | Key services | Exposes |
| --- | --- | --- | --- | --- |
| B1 | `auth` | users, sessions, accounts, verificationTokens | registration, OTP, session, role resolution | `/api/auth/*` |
| B2 | `catalog` | stations, trains, trainRuns, coaches | reference CRUD, publish completeness (BR-60/VR-17) | `/api/admin/*`, read APIs |
| B3 | `inventory` | seatMaps, seatAllocations | atomic hold (BR-30), release (BR-2), availability counts (BR-25) | `/api/runs/:id/seats` |
| B4 | `booking` | bookings, bookingPassengers | state machine (BR-1…BR-5), TTL/grace windows (BR-6/BR-8) | `/api/bookings/*` |
| B5 | `payment` | payments | provider adapter, idempotency (BR-9), webhook verify (BR-10), reconciliation (BR-13) | `/api/payments/*`, `/api/webhooks/*` |
| B6 | `ticket` | tickets | PNR (BR-55), QR payload signing (BR-56), derivation idempotency (BR-53) | `/api/bookings/:id/ticket` |
| B7 | `verification` | verificationLogs | fail-closed check (BR-66), read-only guarantee (BR-67) | `/api/verify` |
| B8 | `admin` | auditLogs | audit writes (BR-64), account disable (BR-65), exception views | `/api/admin/*` |
| B9 | `shared` | — | config, logger, error taxonomy, Zod primitives, clock, ids | imported only |

**Dependency direction:** B1…B8 → `shared`. Cross-module calls: `booking → inventory`, `booking → payment` (via a narrow interface function), `payment → ticket`, `admin → *` (read-only + audit wrapper). **No cycles.**

### 2.3 Frontend architecture

```
app/
  (public)/        search, results, train detail      — RSC, cacheable
  (passenger)/     seat map, details, checkout, my bookings, ticket — auth-gated
  (admin)/         catalog, runs, bookings, audit      — role-gated
  (operator)/      verify                              — role-gated
  api-handlers/    thin proxies (session-forwarding only)
components/        presentational + feature folders
lib/               api client (typed), zod forms, auth client
```

- **FE-1** UI performs **no business computation**: fares, availability, totals and TTL come from the API (BR-14, BR-35).
- **FE-2** Zod schemas shared from `shared/` are used for *early feedback only*; the API re-validates every input (never trust the client).
- **FE-3** Route groups are protected twice: client redirect for UX + API RBAC for truth (NA-3, AC-8).
- **FE-4** Seat map is a read model; the hold call is the authority (BR-31).
- **FE-5** Low-end/low-bandwidth: seat map and ticket pages must render server-side with minimal JS (NA-13).

---

## 3. Database Design (MongoDB)

### 3.1 Design principles

| ID | Principle |
| --- | --- |
| D-1 | **No cross-collection joins in queries that must be fast** — pre-embed what is read together; reference what changes independently |
| D-2 | **MongoDB has no foreign keys** → referential integrity is enforced in services (existence + status checks) and documented per relationship (§3.3) |
| D-3 | **Money = integer poisha**; never `Double` (A-23) |
| D-4 | **Journey date stored as a calendar string** `"YYYY-MM-DD"` (Asia/Dhaka meaning) — immune to UTC conversion drift (EC-12); all instants stored as BSON `Date` in UTC |
| D-5 | **Append-only where history matters** (payments, audit, verification logs) — updates never rewrite the past (BR-11, NA-8) |
| D-6 | **The seat uniqueness guarantee is a database index**, not application logic (NA-4, AC-11) |
| D-7 | Soft status changes only for catalog (`ACTIVE`/`INACTIVE`/`SUSPENDED`) — no hard deletes of trains/runs (BR-63) |

### 3.2 Mermaid — relationship diagram

```mermaid
erDiagram
    users ||--o{ bookings : "owns"
    users ||--o{ sessions : "better-auth"
    users ||--o{ accounts : "better-auth credentials"
    users ||--o{ verification_logs : "operates (role=operator)"

    trains ||--o{ train_runs : "instantiates daily"
    trains ||--|{ coaches : "composition"
    trains ||--o{ seat_maps : "class/coach layout"
    trains ||--o{ fares : "class fare rules"

    train_runs ||--o{ seat_allocations : "holds/confirmed seats"
    train_runs ||--o{ bookings : "carries"

    bookings ||--|{ booking_passengers : "one per seat"
    bookings ||--o{ payments : "0..n attempts"
    bookings ||--o| tickets : "0..1, only when CONFIRMED"
    bookings ||--o{ seat_allocations : "allocates"
    bookings ||--o{ audit_logs : "target of admin actions"

    stations ||--o{ fares : "origin/destination band"
```

### 3.3 Collections, fields and indexes

Legend: **PK** = unique natural key · **IDX** = purpose.

#### Identity (owned by Better Auth)

| Collection | Key fields (types) | Indexes | Notes |
| --- | --- | --- | --- |
| `users` | `_id`; `mobile` (String, normalized) `role` (`passenger`\|`admin`\|`operator`) `status` (`active`\|`disabled`) `name?` `createdAt` | **UQ** `mobile` (sparse until verified) · IDX `role` | `role` is the single authorization source (§6). Better Auth manages core fields; `role/status` are app fields |
| `sessions` | `userId`, `token`, `expiresAt`, `ip?`, `userAgent?` | **UQ** `token` · IDX `expiresAt` (TTL — cleanup) | Better Auth default; server-side revocation possible (BR-65) |
| `accounts` | `userId`, `provider`, credentials refs | IDX `userId` | Better Auth internal |
| `verificationTokens` | `identifier`, `value hash`, `expiresAt` | **UQ** (`identifier`,`value`) · IDX `expiresAt` (TTL) | OTP records (BR-17) — **OTP value never logged** (BR-21) |

#### Catalog

| Collection | Key fields | Indexes | Notes |
| --- | --- | --- | --- |
| `stations` | `code` `name` `nameBn?` `zone` (`east`\|`west`) `status` | **UQ** `code` · IDX `status` | VR-1/VR-2 |
| `trains` | `number` `name` `daysOfWeek[7]` `status` `coachTemplate[]` | **UQ** `number` | Soft status only (D-7) |
| `coaches` | `trainId`, `label`, `class`, `seatLayout` (rows×berth pattern) | **UQ** (`trainId`,`label`) | Seat layout definition (B3) |
| `seatMaps` | `trainRunId`, `coachId`, `seats[] {label, class}` | **UQ** `trainRunId` | Immutable once live allocations exist (BR-61/EC-9) |
| `trainRuns` | `trainId`, `journeyDate` (`"YYYY-MM-DD"`), `status` (`SCHEDULED`\|`SUSPENDED`\|`COMPLETED`), `stops[] {stationId, seq, arrMin?, depMin?}` | **UQ** (`trainId`,`journeyDate`) · IDX (`journeyDate`,`status`) | One document per operating day (BR-32) |
| `fares` | `trainId?`, `originCode`, `destCode`, `class`, `amountMinor` (Int) | **UQ** (`trainId`,`originCode`,`destCode`,`class`) | VR-16; changes affect new bookings only (A-37) |

#### Booking core (highest integrity)

| Collection | Key fields | Indexes | Notes |
| --- | --- | --- | --- |
| `seatAllocations` | `trainRunId`, `coachId`, `seatLabel`, `bookingId`, `state` (`HELD`\|`CONFIRMED`), `expiresAt?`, `createdAt` | **UQ (`trainRunId`,`seatLabel`)** ← *the oversell guard* · IDX (`trainRunId`,`state`) · IDX `expiresAt` (TTL, **cleanup safety net only**) | Created only by atomic conditional insert (BR-30). **SM-1:** uniqueness is per *run*, i.e. whole schedule, as approved in §02/§7 |
| `bookings` | `_id` `pnr?` `userId` `trainRunId` `journeyDate` `state` `seatRefs[] {coachId,seatLabel}` `fareTotalMinor` `holdExpiresAt` `attemptNo` `createdAt/updatedAt` | IDX (`userId`,`createdAt`) · IDX (`trainRunId`,`state`) · **UQ** `pnr` (sparse — assigned at confirm) | State machine per §02/§2; **no booking row without a hold** (EC-11) |
| `bookingPassengers` | `bookingId`, `seatLabel`, `fullName`, `dobOrAge`, `gender`, `mobile?`, `nid?` | IDX `bookingId` | One doc per seat (VR-6…VR-11); encrypted at rest where supported (BR-44) |
| `payments` | `_id`, `bookingId`, `attemptNo`, `amountMinor`, `provider`, `providerRef?`, `idempotencyKey`, `state`, `history[] {state, at, rawEventId?}` | **UQ** `idempotencyKey` · **UQ** (`bookingId`,`attemptNo`) · IDX `state` | Append-only: `history[]` grows, `state` mirrors last (BR-11) |
| `tickets` | `_id`, `pnr`, `bookingId`, `runId`, `passengerSnapshot[]`, `farePaidMinor`, `issuedAt`, `qrSignatureVersion` | **UQ** `pnr` · **UQ** `bookingId` | Exactly 0..1 per booking (BR-53) |
| `exceptions` | `type` (`LATE_SUCCESS`, `AMOUNT_MISMATCH`, `CONFIRMED_WITHOUT_PAYMENT`, …), `bookingId?`, `paymentId?`, `detail`, `createdAt`, `resolvedAt?` | IDX (`type`,`resolvedAt`) | BR-13/BR-50/EC-4 — Admin-visible, never auto-resolved with money |
| `verificationLogs` | `operatorId`, `pnr`, `outcome`, `context {runId?}`, `at` | IDX (`operatorId`,`at`) · IDX `at` (TTL 🟡 90 d, A-31) | FR-10.5, read-only side effect (BR-67) |
| `auditLogs` | `actorId`, `actorRole`, `action`, `targetType`, `targetId`, `before?`, `after?`, `at` | IDX (`actorId`,`at`) · IDX (`targetId`) | Append-only, no TTL by default (NA-8) |

### 3.4 Relationships and integrity enforcement

| Relationship | Cardinality | Enforced by |
| --- | --- | --- |
| user → bookings | 1:N | Service check on read (AC-8) |
| trainRun → seat allocation | **1:1 per seat label** | **Unique index** (D-6, AC-11) |
| booking → passengers | 1:N, count = seats held | Validation VR-11 before state change (BR-45) |
| booking → payments | 1:N attempts, ≤1 `SUCCEEDED` | Unique index on `idempotencyKey` + transaction guard (BR-9, I-2) |
| booking → ticket | 1:0..1 | Unique index on `bookingId` (BR-53) |
| run → bookings | 1:N | Application check before `SUSPENDED` blocks new ones (BR-62) |
| train/run → fare | required before payment | VR-16 re-checked at T-2 (BR-45) |

### 3.5 The two critical write paths

**Hold (must be atomic, single document):**
`seatAllocations` insert with unique index on `(trainRunId, seatLabel)` → duplicate-key error = seat lost, user told "seat just taken" (EC-1). No transaction needed — single document insert is atomic in MongoDB (AC-11).

**Confirm (must be multi-document):**
MongoDB **transaction** over: payment `state → SUCCEEDED` (+history append), booking `state → CONFIRMED`, `tickets` insert, `seatAllocations.state → CONFIRMED`. Any failure → abort → reconciliation job (BR-13) replays. *Requires replica set (§1.3).*

### 3.6 TTL-index caveat (documented, not hand-waved)

TTL monitors run ~60 s, so `expiresAt` TTL is a **safety net against leaked holds**, not the primary expiry mechanism. Primary: explicit release on transition (BR-2, I-4) driven by request-time checks + a periodic sweeper that transitions `HELD` past deadline → `EXPIRED` and releases. Consequence: seat release may lag ≤ ~60 s for abandoned holds — acceptable, and stated rather than implied.

---

## 4. Data-Layer Modelling Decisions (native driver — no ODM)

> **Amendment A (2026-12-08):** Mongoose was removed at the stakeholder's
> instruction; the official `mongodb` driver is used directly. The table below
> is the amended replacement for the original "Mongoose Modelling Decisions"
> — the *intent* of each original decision is preserved, only the mechanism
> changed.

| Decision | Choice | Reason |
| --- | --- | --- |
| Validation | **Zod at the boundary only**; no ODM validation layer exists | One source of truth for input; the driver inserts exactly what a validated service hands it (D-3) |
| Unknown/extra keys | Rejected or stripped by Zod `strict` schemas **before** any write | Prevents mass-assignment (§7 S-1) — there is no `strict: true` to fall back on |
| Optimistic concurrency | No version key: conditional `updateOne({ _id, state: <expected> }, …)` and require `matchedCount === 1` | BR-1/AC-10 — an invalid transition must fail at the database, not in memory |
| Timestamps | Written explicitly by services (`createdAt`, `updatedAt`) | BR-4 auditability; the driver does not add them for you |
| Enumerations | Zod unions are the enumeration source; critical fields additionally guarded by a check constraint *in the service* and indexed where filtered | Divergence between code and data is a bug class (EC guards) |
| Money | Integer poisha only (`Int32`/`Int64`, never `Double`) | A-23 |
| Cascade deletes | Not implemented | D-7; soft statuses only |
| Cross-document reads | Explicit two-step reads, or `$lookup` in admin read paths only | Avoid N+1 in hot passenger paths (D-2) |
| **Index creation** | Each module declares and creates its own indexes idempotently via `createIndex()` at startup — including TTL, unique and compound indexes from §3.3 | There is no schema to infer them from; idempotent creation is forward-compatible with NA-16 |
| Migrations | Forward-only, versioned scripts tracked in the repository; schema changes reviewed as code | NA-16, R-H |

---

## 5. Authentication & Roles

### 5.1 Better Auth usage

| Concern | Decision |
| --- | --- |
| Sign-in | Mobile + **OTP** (BR-16…BR-18). Guest search stays public (FR-1.1) |
| Session | **Database sessions** in MongoDB (`sessions` collection) → server-side revocation for admin disable (BR-65) and shorter privileged timeouts (A-41) |
| Cookies | `httpOnly`, `secure`, `sameSite=lax` for the web app; API accepts only its own session cookie |
| Roles | Single `role` field on `users`: `passenger` \| `admin` \| `operator` — resolved once per request into `req.authz` |
| Privileged step-up | Admin/Operator sign-in requires a **second factor (TOTP)** where available — NA-9; if Better Auth's plugin does not cover a requirement, that gap is raised as a decision, not worked around |
| OTP delivery | Via an SMS provider behind an adapter (Q-2 open — provider not chosen) |
| Account disable | `users.status = disabled` + session revocation (BR-65) |

> **Dependency honesty:** Better Auth is proposed, not yet installed. Its mobile-OTP plugin capabilities must be spike-tested **before** the auth module is built; if they don't fit, that's a documented deviation requiring your approval.

### 5.2 Permission matrix (enforced in Express middleware + service layer, NA-3)

| Resource / action | passenger | admin | operator |
| --- | --- | --- | --- |
| Search / view availability | ✅ | ✅ | ❌ |
| Hold seats, create booking, pay | ✅ | ❌ | ❌ |
| Read own bookings/ticket | ✅ | ✅ | ❌ |
| Read any booking (redacted) | ❌ | ✅ | ❌ |
| Verify ticket (QR/PNR) | ❌ | ❌ (read only) | ✅ |
| Stations/trains/runs/coaches write | ❌ | ✅ | ❌ |
| **Fares write** | ❌ | ✅ | ❌ (stakeholder decision) |
| Suspend run | ❌ | ✅ | ❌ |
| Users: disable | ❌ | ✅ | ❌ |
| Audit / verification log read | ❌ | ✅ | own only |
| **Any write** | bookings only | ✅ | ❌ **never** |

**Rule AU-1:** every protected route passes through `requireAuth → requireRole(...) → zodValidate` in that order; permission checks live in the service too (defense in depth).
**Rule AU-2:** operator verification cannot reach booking-write endpoints by construction — separate router, no shared mutation methods.

---

## 6. Booking & Payment Data Flow

```mermaid
sequenceDiagram
    participant U as Passenger UI
    participant A as Express API
    participant I as inventory
    participant B as booking
    participant P as payment
    participant G as Payment Gateway
    participant T as ticket
    participant J as jobs/reconciler

    U->>A: POST /bookings (seats)
    A->>I: hold(run, seats, userId)
    I->>I: insert seatAllocations (unique index)
    alt duplicate key
        I-->>A: seat taken
        A-->>U: 409 "seat just taken"
    else ok
        I-->>A: holdId + expiresAt
        A->>B: create booking (HELD)
        B-->>U: bookingId + TTL countdown
    end

    U->>A: POST /bookings/:id/passengers (zod)
    A->>B: validate vs seat count (VR-11)
    U->>A: POST /bookings/:id/pay
    A->>B: HELD → AWAITING_PAYMENT
    A->>P: createPayment (idempotencyKey)
    P->>G: intent (server-computed amount)
    G-->>U: redirect to gateway

    G->>A: webhook (signature verified)
    A->>P: PENDING → SUCCEEDED (dup-safe)
    A->>B: transaction begin
    B->>P: mark SUCCEEDED (history append)
    B->>B: booking → CONFIRMED (+pnr)
    B->>T: derive ticket (idempotent)
    B->>I: allocations → CONFIRMED
    B->>B: commit
    A-->>G: 200 OK (at-least-once, idempotent)

    J->>A: sweep (15 min / on-demand)
    A->>P: find SUCCEEDED & booking !CONFIRMED
    A->>B: replay confirm transaction
    A->>B: find CONFIRMED & payment !SUCCEEDED
    A->>B: write exception + alert (EC-19)
```

**Narrative invariants:** hold = single-document atomic; confirm = transaction; webhook = at-least-once in, exactly-once effect (BR-9/BR-12); reconciliation = the safety net (BR-13/AC-7). The UI never decides money or availability (FE-1).

---

## 7. Security Considerations

### 7.1 Application security

| ID | Control |
| --- | --- |
| S-1 | **Zod on every inbound body/query/param**; unknown keys rejected (`strict`) — blocks mass-assignment |
| S-2 | **RBAC in the service layer**, not only routes or UI (NA-3, AC-8/AC-16) |
| S-3 | **Parameterized data access**: the native driver is never fed raw user strings as query operators — query objects are built from typed values, and `$where`/raw aggregation with user input is forbidden; Zod strips unknown keys so `$`-prefixed operators cannot be smuggled in (S-1) |
| S-4 | **helmet** security headers, HSTS, strict CORS allow-list, `sameSite` cookies, CSRF protection on cookie-authenticated writes (S-9 double-submit where needed) |
| S-5 | **Rate limiting**: OTP requests (BR-18), login, hold creation, verification — per identity + per IP; generic errors to avoid enumeration (BR-18) |
| S-6 | **Secrets** from environment/secret manager only; `.env` never committed; distinct secrets per environment; rotation documented |
| S-7 | **Payment safety**: server-computed amount (BR-14), signed webhooks + replay window (BR-10), idempotency keys (BR-9); webhook route is unauthenticated-by-session but signature-verified and separately rate-limited |
| S-8 | **PII discipline**: no PII in logs (BR-43), PII redacted by role in admin views (FR-8.7), verification shows minimum fields (FR-10.3), encryption at rest (BR-44), retention policy pending (A-31) |
| S-9 | **QR integrity**: signed payload (BR-56), server re-validation on verify (BR-57), no secrets/PII beyond names in the payload |
| S-10 | **Auth hardening**: httpOnly/secure cookies, server-side session invalidation (BR-65/BR-19), step-up 2FA for privileged roles (NA-9), no OTP in logs (BR-21) |
| S-11 | **Fail closed**: verification errors → `INVALID` (BR-66); unknown routes → 404; internal errors → generic 500 with correlation id, details only in logs |
| S-12 | **Dependencies**: lockfile + CI audit (`npm audit`/equivalent) failing on high/critical (AC-12); no new dependency without approval (§9) |
| S-13 | **Input size limits**: body size caps, seat-count cap (BR-33), array-length limits on passengers |
| S-14 | **Audit trail**: admin writes and verification attempts immutable (BR-64/BR-71) |
| S-15 | **Error handling**: centralized error mapper — no stack traces or Mongo messages leak to clients |

### 7.2 Data-layer security

- Least-privilege DB credentials (app user can `readWrite` its database only; no admin commands).
- Network isolation: MongoDB not publicly reachable; API is the only consumer.
- Backups encrypted, retention per policy (NA-17); restore drill before launch.

### 7.3 Middleware order (fixed)

`request-id → helmet → cors → body limits → rate-limit → session → authz resolve → route → zodValidate → controller → errorMapper`

---

## 8. Risks & Trade-offs of This Architecture

| # | Risk | Impact | Mitigation / decision needed |
| --- | --- | --- | --- |
| R-A | **MongoDB transaction throughput** under flash-sale confirm load | Slow confirms, contention on same booking docs | Transactions touch only the one booking's docs (small, short); hold path avoids transactions entirely (§3.5). Load target still unknown (**Q-8**) |
| R-B | **TTL lag ≤ ~60 s** on abandoned holds | Seat briefly unusable | Documented (§3.6); sweeper minimizes it; never a correctness issue for I-1 |
| R-C | **Better Auth mobile-OTP fit unknown** | Auth module rework | Spike before build (§5.1); raised as approval item |
| R-D | **Two processes (Next.js + Express)** = duplicated config, CORS, deploy complexity | Ops overhead | Accepted for separation of concerns; a single-process variant would be an architecture change requiring approval |
| R-E | **No Redis initially** → rate-limit/hold state in Mongo/memory; multi-instance consistency of in-memory limits | Limits weaker across instances | Store counters in Mongo or sticky routing; re-evaluate only with a measured need (§9) |
| R-F | **Single database** = shared failure domain and scaling ceiling | Outage affects everything | Acceptable for MVP scale; split is a documented future decision, not now |
| R-G | **SM-1 whole-schedule seat lock** (approved in §02/§7) | Lower utilization | Accepted simplification — the unique index encodes it |
| R-H | **Schema/data discipline without an ODM** | Drift between code and data; no implicit casts or defaults | Zod is the only validation layer (Amendment A); explicit index/migration scripts tracked in repo (NA-16); conditional-update concurrency instead of version keys |
| R-I | **Monolith module erosion** over time | "Modular" in name only | AM-1/AM-6 + CI import-boundary lint (proposal) |

---

## 9. Dependencies — install status

| Layer | Dependency | Purpose | Status |
| --- | --- | --- | --- |
| Backend | `express` (v5), `typescript`, `zod` | Mandated stack | ✅ installed 2026-12-07 |
| Backend | **`mongodb` (native driver)** | Data layer — **Amendment A** (replaces `mongoose`) | ✅ installed 2026-12-08; `mongoose` removed |
| Backend | `helmet`, `cors`, `dotenv` | S-4 baseline + env loading | ✅ installed 2026-12-07 |
| Backend | `better-auth` | Auth (B1) | ⏳ deferred to the auth stage |
| Backend support | `express-rate-limit`, `pino` + `pino-http` | S-5, NA-10 | ⏳ deferred — belongs with auth/logging stage |
| Frontend | `next`, `react`, `typescript`, Tailwind v4, shadcn/ui | Mandated stack | ✅ installed 2026-12-07 |
| Dev tooling | `tsx`, `eslint` + `@eslint/js` + `typescript-eslint`, `prettier`, `@types/*` | NA-18, lint/format | ✅ installed 2026-12-07 |
| Test | `vitest` (or Jest), `supertest`, `mongodb-memory-server` | NA-19, AC-11 harness | ⛔ **not installed — awaiting approval** (test strategy not yet defined) |
| Not used | Redis, BullMQ/queues, ORM/ODM layers (incl. Mongoose), GraphQL, event bus | — | ❌ rejected for MVP (Mongoose added to this list by Amendment A) |

**Approval status:** the ✅ rows were installed during the initialization stage
(2026-12-07/08) on your instruction to initialize the project. The ⛔ test row
still needs explicit approval before anything is installed.

---

## 10. Documentation Set Status

| Doc | Content | Status |
| --- | --- | --- |
| `01-project-discovery.md` | Problem, personas, risks, A-1…A-18 | draft |
| `01-requirements.md` | Roles ×3, FR/NA/AC, exclusions | draft |
| `02-workflows-and-business-rules.md` | Status machines, BR/VR/EC, SM-1 | draft |
| `03-architecture-and-database.md` | This document (Amendment A applied) | draft, amended 2026-12-08 |
| `04-api-and-ui-specification.md` + `openapi.yaml` | API contract, UI/UX states | draft |

---

## 11. Verification

- Created **`docs/03-architecture-and-database.md`** (this file); confirmed on disk after write.
- **Amendment A (2026-12-08, stakeholder instruction):** data layer changed from MongoDB + Mongoose to **MongoDB native driver (`mongodb`) + Zod**, Atlas-only. Updated in place: §1.1 stack table, §2.1 layering, §4 (renamed and rewritten), §7 S-3, §8 R-H, §9 dependency status, §10/§11 below. Code updated accordingly: `server/src/lib/db.ts` (MongoClient), `server/src/index.ts` (shutdown), `server/package.json` (`mongoose` → `mongodb`), root `.env.example` (Atlas URI now **required**, no default), `README.md`.
- Stack choices: Next.js + TypeScript, Express + TypeScript, MongoDB (native driver), Better Auth *(pending auth stage)*, Zod, REST. Microservices and unrequested abstractions rejected in §1.1.
- Two Mermaid diagrams included as requested: architecture flow (§1.2) and ER/relationship (§3.2), plus a booking/payment sequence diagram (§6).
- **Original stage: no code, no installed dependency, no schema created.** Initialization stage (2026-12-07) later installed the ✅ items in §9 and added scaffolding + health endpoint only — no business module, no collection, no index exists yet.
- **Restructure (2026-12-08, stakeholder instruction):** all prebuilt server code was removed; the server is now a bare boot plus an empty module-first layered skeleton (`routes → controller → service → model`, flat files per module, `health` as the reference example) to be implemented manually. The code artifacts named in the Amendment A bullet above (`lib/db.ts`, error middleware, health route, env validator) **no longer exist**; dependency choices (`mongodb` over `mongoose`, Atlas-only `MONGODB_URI`) and all doc amendments remain in force. Current verification is recorded in `README.md`.
- Design decisions trace to approved-stage requirements (FR/NA/AC) and rules (BR/VR/EC); where a rule's value is undecided, it is linked to its open question (Q-1…Q-13) rather than filled in.
- Nothing in the *design* (collections, indexes, flows) has been executed or tested; no claim of working functionality is made. What *was* executed is recorded in `README.md` (Verification status).
