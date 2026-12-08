# 04 — API & UI/UX Specification

| Field | Value |
| --- | --- |
| Status | **Draft — awaiting approval** |
| Stage | API + UI/UX specification (no code) |
| Author | API Architecture + Product Design |
| Date | 2026-12-07 |
| Predecessors | `01-requirements.md`, `02-workflows-and-business-rules.md`, `03-architecture-and-database.md` |
| Companion | `docs/openapi.yaml` (machine-readable contract, kept in sync with §3) |
| Scope | Implements only what docs 01–03 allow: **no** cancellation, refund, waitlist, quota, cap endpoints exist in this API |

> Naming note: this file is `04-…` although `03` suggested the same title for this content — your instruction named it explicitly, so numbering continues from 03.

---

## 1. Conventions

| Concern | Rule |
| --- | --- |
| Base path | `/api/v1` — version in path, breaking changes create `/v2` |
| Format | JSON only; `Content-Type: application/json` |
| Encoding | UTF-8; Bangla strings allowed in any display field |
| Money | Integer **poisha** + currency code (`"BDT"`); never floats (A-23) |
| Dates | Journey dates as `"YYYY-MM-DD"` (Asia/Dhaka); instants as ISO-8601 UTC |
| Auth | Better Auth session cookie (`httpOnly`, `secure`, `sameSite=lax`); no tokens in URLs |
| Success | `200/201` with top-level resource or `{ "data": …, "meta": … }` for lists |
| Error | Uniform envelope (below); never leaks stack traces, SQL/Mongo messages, PII |
| Validation | Every body/query validated by Zod at the edge (S-1) |
| Idempotency | `Idempotency-Key` **required** on `POST /payments` and `POST /bookings/hold` |
| Pagination | `?page=&limit=` (default 20, max 100) → `meta { page, limit, total }` |
| Rate limits | `429` + `Retry-After`; identity- and IP-based (S-5) |

**Error envelope (all failures)**

```json
{ "error": { "code": "SEAT_TAKEN", "message": "Seat 12A was just taken.", "details": [], "correlationId": "…" } }
```

| HTTP | `code` examples | Meaning |
| --- | --- | --- |
| 400 | `VALIDATION_FAILED`, `INVALID_PNR` | Schema/VR failure; `details[]` per field |
| 401 | `AUTH_REQUIRED`, `SESSION_EXPIRED` | No/invalid session |
| 403 | `FORBIDDEN_ROLE`, `FORBIDDEN_RESOURCE` | RBAC/ownership (AC-8/AC-16) |
| 404 | `NOT_FOUND`, `BOOKING_NOT_FOUND` | Absent **or** not visible to caller (no existence leak) |
| 409 | `SEAT_TAKEN`, `INVALID_STATE`, `AMOUNT_MISMATCH`, `DUPLICATE_KEY` | BR/AC conflicts (AC-2, AC-10, BR-46) |
| 429 | `RATE_LIMITED` | BR-18/S-5 |
| 500 | `INTERNAL` | Generic; details only in logs (S-11/S-15) |

---

## 2. API Specification

Legend — **Auth**: `public` · `passenger` · `operator` · `admin`. All roles imply an authenticated session.

### 2.1 Authentication

| Method + URL | Auth | Request | Response |
| --- | --- | --- | --- |
| `POST /api/v1/auth/otp/request` | public | `{ "mobile": "01712345678" }` | `200 { "sent": true, "expiresInSec": 180, "resendAfterSec": 60 }` · errors `429` (BR-18), `400` (VR-13) |
| `POST /api/v1/auth/otp/verify` | public | `{ "mobile": "…", "otp": "123456" }` | `200 { "user": { id, mobile, role, name? }, "redirectTo" }` + session cookie · `400` invalid/expired (VR-14), `429` |
| `GET /api/v1/auth/me` | any authenticated | — | `200 { user: { id, mobile, role, status } }` · `401` |
| `POST /api/v1/auth/logout` | any authenticated | — | `204` (session destroyed server-side, BR-19) |
| `POST /api/v1/auth/step-up` (TOTP) | admin/operator | `{ "code": "…" }` | `200 { "stepUp": true }` · `401` — required before privileged writes if step-up is enabled (NA-9) |

> OTP values are never echoed, logged or returned (BR-21). Generic messages prevent enumeration (BR-18).

### 2.2 Stations & trains (read)

| Method + URL | Auth | Request | Response |
| --- | --- | --- | --- |
| `GET /api/v1/stations` | public | `?q=` (optional prefix filter) | `200 { data: [{ id, code, name, nameBn?, zone, status }] }` — `ACTIVE` only |
| `GET /api/v1/trains/:trainId` | public | — | `200 { id, number, name, daysOfWeek, coaches: [{ label, class, seatCount }] }` |
| `GET /api/v1/runs/:runId` | public | — | `200 { id, trainId, journeyDate, status: SCHEDULED\|SUSPENDED\|COMPLETED, stops: [{ stationId, seq, arrMin, depMin }] }` |

### 2.3 Train search

`GET /api/v1/search` — **Auth: public** (FR-1.1)

Request (query):

```
origin=DHC&destination=CTG&date=2026-12-20&passengers=2
```

| Param | Validation |
| --- | --- |
| `origin`, `destination` | VR-1, VR-2 (must be active codes, must differ) |
| `date` | VR-3 (≥ today Asia/Dhaka, ≤ booking window BR-23) |
| `passengers` | VR-4 (1…max per BR-33) |

Response `200`:

```json
{ "data": [ {
  "runId": "…", "train": { "id": "…", "number": "701", "name": "Suborno Express" },
  "journeyDate": "2026-12-20",
  "departure": { "stationCode": "DHC", "time": "16:30", "platformNote": null },
  "arrival":   { "stationCode": "CTG", "time": "22:50", "timeNextDay": false },
  "durationMin": 380,
  "classes": [ { "class": "SNIGDHA", "fareMinor": 63400, "currency": "BDT",
                 "availability": "AVAILABLE", "freeSeats": 12 } ],
  "status": "AVAILABLE" } ] }
```

- `availability` ∈ `AVAILABLE | FULL | NOT_OPERATING | CANCELLED_RUN` (BR-24) — closed vocabulary.
- Counts come from authoritative allocation data (BR-25); cache TTL ≤ 30 s (NA-20).
- `404 RUN_NOT_FOUND` never used for "no results" — empty array = no service (UI empty state, §3.2).

### 2.4 Seat availability & reservation

| Method + URL | Auth | Request | Response |
| --- | --- | --- | --- |
| `GET /api/v1/runs/:runId/seat-map` | passenger (guest → `401`) | `?class=AC_B` | `200 { runId, class, coaches: [{ id, label, seats: [{ label, status: "FREE"\|"OCCUPIED" }] }], holdTtlSec }` |
| `POST /api/v1/bookings/hold` | **passenger** + `Idempotency-Key` | `{ "runId", "class", "seats": ["12A","12B"] }` | `201 { bookingId, state: "HELD", holdExpiresAt, seats: [...], fareTotalMinor }` · `409 SEAT_TAKEN` (AC-2/EC-1) · `400` VR-12 · `409 INVALID_STATE` if run suspended (EC-8) |
| `DELETE /api/v1/bookings/:bookingId/hold` | passenger (owner) | — | `204` → `ABANDONED`, seats released once (BR-2) · `404` if not owner |

Notes: the hold response starts the UI countdown (BR-35); server value governs (BR-7). Auto-allocation: omit `seats` → system picks (BR-38).

### 2.5 Bookings & passengers

| Method + URL | Auth | Request | Response |
| --- | --- | --- | --- |
| `GET /api/v1/bookings` | passenger (own) | `?state=&page=&limit=` | `200 { data: [ { id, pnr?, state, journeyDate, train, seats, fareTotalMinor, holdExpiresAt?, createdAt } ], meta }` |
| `GET /api/v1/bookings/:id` | passenger (own) / admin | — | `200` full booking incl. passengers[] · `404` for other users (AC-8) |
| `PUT /api/v1/bookings/:id/passengers` | passenger (owner), state `HELD` only | `{ "passengers": [ { "seatLabel", "fullName", "dobOrAge", "gender", "mobile?", "nid?" } ] }` | `200 { bookingId, passengers, valid: true }` · `400` VR-6…VR-11 (esp. VR-11 count mismatch) · `409 INVALID_STATE` after T-2 (BR-39) |
| `POST /api/v1/bookings/:id/checkout` | passenger (owner), `HELD` | `{ }` — re-validates VR-14/VR-16, hold not expired | `200 { bookingId, state: "AWAITING_PAYMENT", payment: { id, amountMinor, currency, redirectUrl } }` · `409 HOLD_EXPIRED` · `400 FARE_UNAVAILABLE` |
| `GET /api/v1/bookings/:id` (admin view) | admin | — | Same shape + `userId`, payment summary; PII per FR-8.7 |

### 2.6 Payments

| Method + URL | Auth | Request | Response |
| --- | --- | --- | --- |
| `POST /api/v1/payments` | passenger (owner) + `Idempotency-Key` | `{ "bookingId", "method": "GATEWAY_NAME" }` | `201 { paymentId, state: "PENDING", amountMinor, redirectUrl }` · `409 AMOUNT_MISMATCH` (BR-46) · `409 INVALID_STATE` · repeat key → **same** response (AC-6) |
| `GET /api/v1/payments/:id` | passenger (owner) / admin | — | `200 { id, bookingId, state: INITIATED\|PENDING\|SUCCEEDED\|FAILED\|EXPIRED, amountMinor, history[] }` — used by the status screen (§3.6) |
| `POST /api/v1/payments/:id/retry` | passenger (owner), only after `FAILED` and while hold alive | `Idempotency-Key` | `201` new attempt (BR-51) |
| `POST /api/v1/webhooks/payments/:provider` | **no session** — HMAC signature + replay window (BR-10, S-7) | provider event | `200 { received: true }` immediately; duplicates → `200` no-op (BR-9) · `401` bad signature · `409` amount mismatch → exception (BR-46) |

No refund/cancel endpoint exists anywhere in this API (X-1/X-2).

### 2.7 Ticket

| Method + URL | Auth | Request | Response |
| --- | --- | --- | --- |
| `GET /api/v1/bookings/:id/ticket` | passenger (owner) / admin read | — | `200 { pnr, train, journeyDate, origin, destination, coach, seat, class, depTime, arrTime, passengers:[{name}], farePaidMinor, issuedAt, qr: { payload, version } }` · `404 TICKET_NOT_ISSUED` unless `CONFIRMED` (BR-59) |
| `GET /api/v1/bookings/:id/ticket.qr.png` (or SVG) | passenger (owner) | — | image of QR (signed payload, BR-56) |

Ticket is derived, never re-issued (BR-53); PDF/print uses the ticket page print stylesheet (§3.7).

### 2.8 Staff verification

| Method + URL | Auth | Request | Response |
| --- | --- | --- | --- |
| `POST /api/v1/verify` | **operator** | `{ "qrPayload"? , "pnr"?, "passengerName"?, "contextRunId"? }` | `200 { outcome: VALID\|INVALID\|NOT_FOUND\|NOT_APPLICABLE, ticket?: { pnr, train, journeyDate, coach, seat, class, origin, destination, depTime, arrTime, passengers:[{name}] }, checkedAt }` · `400` VR-18/VR-19 · `429` |
| `GET /api/v1/verify/history` | operator (own) | `?page=` | `200 { data: [{ pnr, outcome, contextRunId, at }], meta }` (BR-71) |

- Writes **only** `verificationLogs` (BR-67, I-5).
- Minimal fields only (FR-10.3): no payment, contact or account data.
- Fail closed: any server-side failure → `outcome: INVALID` with `checkedAt` (BR-66) — implemented as the response body, not a `500` (so the UI can show a definitive card), while the error itself is logged.

### 2.9 Admin management

All `admin` only; every write emits an audit entry (BR-64).

| Method + URL | Request (essentials) | Response |
| --- | --- | --- |
| `GET /api/v1/admin/stations` · `POST /api/v1/admin/stations` · `PATCH /api/v1/admin/stations/:id` | `{ code, name, nameBn?, zone, status }` | `200/201` station |
| `GET /api/v1/admin/trains` · `POST` · `PATCH /:id` | `{ number, name, daysOfWeek, coachTemplate, status }` | `200/201` train |
| `POST /api/v1/admin/runs` | `{ trainId, journeyDate, stops[] }` | `201 run` · `400 RUN_INCOMPLETE` (VR-17/BR-60) |
| `PATCH /api/v1/admin/runs/:runId` | `{ status: "SUSPENDED", reason }` **or** timing edits | `200 run` · `409 SEATS_IN_USE` when removing stations/seats with live allocations (BR-61/EC-9) |
| `GET /api/v1/admin/runs/:runId/seat-map` | — | seat map incl. allocation owners (redacted ids) |
| `POST /api/v1/admin/fares` · `PATCH /:id` | `{ trainId?, originCode, destCode, class, amountMinor }` | `201/200 fare` · new fares affect new bookings only (A-37) |
| `GET /api/v1/admin/bookings` | `?state=&trainRunId=&q=&page=` | list with role-based redaction (FR-8.7) |
| `GET /api/v1/admin/exceptions` | `?resolved=false` | `LATE_SUCCESS`, `AMOUNT_MISMATCH`, `CONFIRMED_WITHOUT_PAYMENT` rows (BR-13/EC-4) |
| `GET /api/v1/admin/audit-logs` | `?actorId=&targetId=&page=` | append-only entries (NA-8) |
| `POST /api/v1/admin/users/:id/disable` | `{ reason }` | `200 { user, sessionsRevoked }` (BR-65) |
| `GET /api/v1/admin/metrics` | — | **minimal operational counters only** (bookings today, holds active, exceptions) — *advanced analytics excluded (X-5)* |

### 2.10 Endpoint ↔ authorization summary

| Group | Endpoints | passenger | operator | admin | public |
| --- | --- | --- | --- | --- | --- |
| Auth | otp/request, otp/verify | — | — | — | ✅ |
| Auth | me, logout, step-up | ✅ | ✅ | ✅ | — |
| Read | stations, trains, runs, search | ✅ | — | ✅ | ✅ |
| Seats | seat-map, hold, delete hold | ✅ | — | ✅ (read seat-map) | — |
| Bookings | list/get/passengers/checkout | own only | ❌ | ✅ (all, redacted) | ❌ |
| Payments | create/status/retry | own only | ❌ | ✅ read | ❌ |
| Webhook | payments webhook | signature only | — | — | (signed) |
| Ticket | ticket (+qr) | own only | ❌ | ✅ read | ❌ |
| Verify | verify, verify/history | ❌ | ✅ | ❌ write; log read | ❌ |
| Admin | all `/admin/*` | ❌ | ❌ | ✅ | ❌ |

Mirrors the requirements §3.4 matrix exactly (AC-16).

---

## 3. UI/UX Specification

### 3.0 Design principles & responsive rules

| ID | Rule |
| --- | --- |
| UX-1 | **Task-first**: search is the first thing on every page; no marketing hero before it |
| UX-2 | **Bangla + English** toggle in header (A-16); money shown as `৳ 634.00` **with** poisha integer from API (never computed client-side) |
| UX-3 | Breakpoints: **mobile 0–639** (default target), **tablet 640–1023**, **desktop ≥1024** |
| UX-4 | Mobile: single column, thumb-reachable primary actions, sticky bottom action bar on seat-map/checkout; desktop: two-column (content + summary sidebar) |
| UX-5 | **Every screen defines 5 states**: default, loading, empty, error, offline — never a blank area |
| UX-6 | Loading = **skeletons**, not spinners, for content (search results, seat map, ticket); spinners only for in-flight actions (pay, hold) |
| UX-7 | Errors are human sentences + one recovery action; `correlationId` shown in a collapsed "details" affordance for support |
| UX-8 | All interactive controls ≥ 40×40 px touch target; contrast AA; keyboard-navigable seat map with `aria-labels` like "Coach A, seat 12A, free" |
| UX-9 | Destructive/irreversible actions (submit payment) always show exact amount before commit (BR-14) |
| UX-10 | Countdowns (hold TTL) render from server `holdExpiresAt`, announced to screen readers only at thresholds (BR-35) |

**Shared states**

| State | Pattern |
| --- | --- |
| Loading | Skeleton rows/cards matching final layout (UX-6) |
| Empty | Illustration + one sentence + primary CTA ("No trains on this date — try another day") |
| Error | Inline alert (amber) / page error (red) with **Try again** button; never a raw code |
| Offline | Persistent banner "You're offline — verification and payment unavailable" (X-17) |
| Disabled | Visible but inert + reason via tooltip/helper text |

---

### 3.1 Homepage & train search

- **Layout:** compact header (logo, language, account) → search card as first focusable content: *From* · *To* · *Date* · *Passengers* → **Search trains** button; swap-origin/destination icon between fields.
- **Mobile:** stacked fields; date opens a bottom-sheet calendar; station pickers are full-screen searchable lists (515 stations — never a bare dropdown).
- **Desktop:** fields in one row inside a single card; recent/quick routes (Dhaka–Chattogram, Dhaka–Sylhet) beneath.
- **States:** field-level validation messages below inputs (VR-1…VR-4) · loading: button shows inline spinner, fields remain visible · error: inline "Search failed — Try again" · empty→ results screen.
- **Guests allowed** (FR-1.1); a passive "Sign in to book" hint, no blocking modal.

### 3.2 Search results

- **List rows:** train name+number · dep→arr with station codes · duration · per-class chips: fare + availability badge (`AVAILABLE` green, `FULL` grey, `CANCELLED_RUN` red, `NOT_OPERATING` grey) · primary action **Select seats** (disabled with reason when `FULL`/`CANCELLED_RUN`).
- **Filters:** class, departure time band, duration (mobile: filter bottom sheet; desktop: left rail).
- **States:** loading = 5 skeleton rows · **empty** = "No trains between X and Y on DATE" + date-shift arrows (±1/±7 days) + station-change CTA · error = retry banner · `CANCELLED_RUN` rows stay visible but non-bookable (BR-27).
- **Mobile:** full-width cards; fare right-aligned; sticky "N trains found" summary.

### 3.3 Seat selection

- **Layout:** class tabs (if multiple) → coach strip (A, B, …) → seat grid; legend: free / occupied / selected; running footer "2 seats selected · ৳ 1,268.00 · Hold seats".
- **Interaction:** tap toggles selection against `maxSeats`; occupied seats are focusable-but-disabled with `aria-disabled` and tooltip "Occupied"; server rejects stale picks with **"Seat just taken — please choose another"** and refreshes the grid (EC-1/BR-31).
- **Auth gate:** unauthenticated → login sheet → **return to the same seat selection**, hold starts *after* login (BR-34).
- **Hold confirmation:** bottom bar switches to countdown "Held for 09:58" + **Continue** (BR-35); expiry → inline expired notice + "Search again" (BR-36).
- **States:** loading = grid skeleton with coach placeholders · empty = "No seats in this class" + other-class suggestion · error = retry preserving selection · offline banner (hold impossible while offline — shown proactively).
- **Mobile:** seat grid horizontally scrollable with sticky coach tabs; desktop: grid + right-hand journey summary panel.

### 3.4 Passenger details & checkout

- **Two steps, one page flow:** (1) *Passengers* — one card per seat showing seat label as the card title, fields per VR-6…VR-10; (2) *Review & pay* — summary: train, date, seats, names, fare breakdown (base fare, service-fee line only if configured A-7), **total payable**, checkbox for terms disclosure incl. **no-refund notice if Q-4 approved**.
- **Validation UX:** validate on blur and on submit; first invalid field scrolled into focus; errors per field (never a single toast).
- **States:** loading = skeleton passenger cards · submitting = button spinner, form disabled, double-submit prevented (EC-2) · error = summary alert + field errors · server `409 HOLD_EXPIRED` → clear message + CTA back to search.
- **Mobile:** one passenger card expanded at a time (accordion, first open), sticky bottom **Pay ৳ …** bar · desktop: cards + summary sidebar.
- **PII:** no PII in URL/query ever; leave-page warning if unsaved passengers (BR-39 edit window).

### 3.5 Payment status

- **While pending (`PENDING`):** spinner card "Waiting for confirmation from your payment provider…" + polling every 3–5 s (capped) with copy "Don't close this tab — your ticket will appear here" (BR-48 reassurance) · **Return-from-provider button** if the tab didn't navigate automatically.
- **Success:** auto-navigate to ticket (§3.7) with a brief success state (check + PNR).
- **Failed:** red card "Payment was not completed" + **Try again** (new attempt BR-51) + "Your seats are still held until *time*" countdown · if expired → "Your hold expired" + Search again.
- **Exception (late success, EC-4):** amber card "We received your payment and are confirming your ticket. You'll see it in My Bookings shortly." — no false success, no false failure.
- **Never** displays a success state before the API reports `SUCCEEDED` (BR-3/BR-48).
- **States:** loading = skeleton; error = retry; offline = blocked with provider guidance.

### 3.6 Digital ticket

- **Card:** PNR (prominent), QR (largest element on mobile), train name/number, journey date, origin→destination with times, coach+seat, class, passenger names, fare paid · **Print/Download** (print stylesheet: A6-friendly, grayscale-safe, hides nav) · "Add to calendar" as `Could`.
- **Access:** from *My Bookings* only for the owner (BR-59) · loading = ticket skeleton · `TICKET_NOT_ISSUED` → "Ticket not issued yet — check payment status" link · error = retry with cached PNR visible (ticket data never blanked).
- **Mobile:** full-screen ticket view with fixed QR area; **desktop:** ticket card centered, print button top-right.
- **Sharing:** explicit "Copy PNR" only — no auto-sharing of PII.

### 3.7 Passenger dashboard (My Bookings)

- Tabs: **Upcoming** / **Past** (MVP: past = any booking whose journey date passed or `EXPIRED/ABANDONED/FAILED` states) · rows: status badge (`CONFIRMED` green, `HELD` amber + countdown, others grey/red), train, date, seats, fare, actions: **View ticket** / **Resume payment** (if `AWAITING_PAYMENT` and alive) / **Details**.
- **States:** loading = skeleton rows · empty = "You haven't booked yet" + **Search trains** · error = retry · filtering by state via query params (server-side).
- **No** Cancel/Refund/Change buttons anywhere (X-1, X-7) — their absence is intentional, not a bug.

### 3.8 Admin dashboard

- **Shell:** left nav (Stations, Trains, Schedules/Runs, Fares, Bookings, Exceptions, Audit, Users) · desktop always nav-visible; mobile collapses to a drawer (admin work is desktop-first — acceptable, flagged 🟡 A-42).
- **Screens:** table-first with filters/search/pagination; forms use the same validation component as passenger forms; **publish check** blocks incomplete runs listing what's missing (BR-60/VR-17).
- **Run suspension:** confirm dialog stating consequences in plain words ("Existing confirmed bookings stay valid and their holders will be notified; no refunds are performed") — surfaces X-9 to the operator of the button.
- **Exceptions view:** `LATE_SUCCESS` / `AMOUNT_MISMATCH` rows with copyable booking/payment ids, `Mark investigated` action (annotation only, never a state transition — BR-5).
- **States:** loading = table skeletons · empty = "No records" with filter reset · error = retry · write success = inline toast + row update · `409 SEATS_IN_USE` = explain which seats block the change (EC-9).

### 3.9 Staff verification screen

- **Single-purpose screen:** big scan button (camera capture where available) **or** manual entry (PNR + passenger name) · checking-context selector (train/run) if Q-10 approved (A-30) · result rendered as a full-screen card:
  - **VALID** — green, check icon, train/date/coach/seat/class/stations/names
  - **INVALID** — red, "Ticket could not be verified", retry + manual re-check actions
  - **NOT_FOUND** — red, "No such ticket"
  - **NOT_APPLICABLE** — amber, "Ticket exists but does not match this context"
- **Mobile-first** (it will be used on a train): one-handed layout, high-contrast large type, works over weak network (FR-10.7) with a visible "Checking…" state and a **manual retry** — never a silent pass (BR-66, UX-5).
- **History:** last 50 checks with timestamps (own only), pull-to-refresh.
- **States:** loading = "Checking…" · error = fail-closed `INVALID` card + retry (EC-16) · offline = banner "Verification requires connection" (X-17).

---

## 4. Traceability

| Spec area | Requirements | Rules |
| --- | --- | --- |
| Auth endpoints | FR-1.1…FR-1.6 | BR-16…BR-21 |
| Search | FR-2.1…FR-2.7 | BR-22…BR-27, VR-1…VR-5 |
| Seat-map/hold | FR-3.1…FR-3.5 | BR-28…BR-39, AC-2/AC-3/AC-11 |
| Passengers/checkout | FR-4.1…FR-4.5 | VR-6…VR-16, BR-40…BR-45 |
| Payments | FR-5.1…FR-5.8 | BR-9…BR-15, AC-6/AC-7 |
| Ticket | FR-6.1…FR-6.6 | BR-53…BR-59 |
| Verify | FR-10.1…FR-10.8 | BR-66…BR-71, AC-15 |
| Admin | FR-8.1…FR-8.8 | BR-60…BR-65, AC-9/AC-16 |
| UX states | NA-13, NA-14, UX-1…UX-10 | EC-1…EC-22 mappings inline |

**Endpoints deliberately absent:** cancel, refund, modify, waitlist, quota, ticket-limit, analytics, agent/counter — exclusions X-1…X-19 remain excluded.

---

## 5. Verification

- Created **`docs/04-api-and-ui-specification.md`** (this file) and **`docs/openapi.yaml`**; both confirmed on disk after write.
- **What was actually verified:** `openapi.yaml` parses as valid YAML (checked with a temporary, throwaway YAML parser outside the project) and all 39 internal `$ref` pointers resolve (33 paths / 34 operations / 26 schemas). That validation tooling was **removed afterwards** — no dependency was added to the project. **Not** verified: OpenAPI-tool conformance and anything server-side — no server exists yet, so no endpoint has ever been called.
- No application code written; no dependency installed; nothing executed — the OpenAPI file is a **specification**, untested against a server (no server exists yet).
- §2 endpoint groups cover all 8 requested areas; §3 covers all 8 requested screens; responsive rules (UX-3/UX-4) and loading/empty/error states are specified per screen (UX-5).
- New assumption **A-42** (admin is desktop-first) proposed 🟡 for your approval.
- Consistency with docs 01–03 maintained: statuses, rules, exclusions, auth roles and error codes all reference existing IDs. Where a rule was undecided upstream (booking window Q-5, provider Q-1, refund disclosure Q-4, context selector Q-10), this spec defers rather than invents.
