# 01 — Requirements: Railway Ticket Booking MVP (Bangladesh)

| Field | Value |
| --- | --- |
| Status | **Draft — awaiting approval** |
| Stage | Requirements definition (no code) |
| Author | Product Engineering |
| Date | 2026-12-07 |
| Predecessor | `docs/01-project-discovery.md` (problem, personas, risks, assumption register A-1…A-18) |
| Scope rule | This document defines **what** the MVP does. `02-architecture.md` (later) defines **how**. |

> **Business-rule policy**
> Every value that would normally be a business rule (advance booking window, hold TTL, fares, quotas) is either (a) marked as an **Assumption** with an ID linking back to the discovery register, or (b) left as an explicit **Open question**. Nothing in this document is approved merely by being written here. I have not invented rules and presented them as facts.

---

## 1. Project Objectives

### 1.1 Primary objective

Deliver a working, end-to-end **passenger journey** for booking a train ticket in Bangladesh:

> **Search trains → Select seats → Enter passenger details → Pay → Receive ticket**

### 1.2 Objectives in priority order

| # | Objective | Why it matters | Measurable outcome |
| --- | --- | --- | --- |
| O-1 | A passenger can complete the core flow unaided on web | The MVP exists to prove this flow | 100% of happy-path steps completable in a single session |
| O-2 | No seat is ever sold twice | Oversell is the single most damaging failure | Verified by concurrency test (AC-11); DB-level guarantee |
| O-3 | Money and ticket are always reconcilable | Paid-without-ticket and ticket-without-money are unacceptable | Every ticket traces to exactly one successful payment; every successful payment resolves to a ticket or a recorded exception |
| O-4 | Ticket is verifiable | Must be usable at the platform | QR/PNR decodes to a server-verifiable record |
| O-5 | Inventory, schedule and fares are administratively maintainable | Without this the system is unusable after day one | Admin can create a train run and see it searchable |
| O-6 | Codebase is typed, modular and testable | Foundation for the post-MVP phases | TypeScript strict mode; modules matching §3 boundaries; critical paths covered by automated tests |
| O-7 | Everything unproven is labelled | Prevents silent wrong assumptions | §9 assumption register maintained |

### 1.3 Explicit non-objectives for MVP

- Not a revenue-optimization system (no dynamic pricing).
- Not a railway operations system (no timetabling engine, no rolling-stock management).
- Not an omnichannel product (counter sales are out of scope — see §6 Exclusions).
- Not a replacement for an official system unless separately approved (Assumption A-17).

---

## 2. Target Users

| Segment | Description | MVP relationship |
| --- | --- | --- |
| Individual passengers in Bangladesh, mobile-first, mixed Bangla/English literacy | The entire paying audience | **Primary** |
| Repeat travelers (Dhaka↔Chattogram, Dhaka↔Sylhet, holiday travel) | Highest-frequency, highest-contention journeys | Primary stress profile |
| Low-bandwidth / low-end device users | Common in target market | Primary — must remain usable |
| **Operator** — ticket-checking staff on trains/platforms (TTE/conductor equivalent) | Verifies that an e-ticket is genuine before travel | **Secondary** — verification surface only |
| **Admin** — system/catalog authority | Maintains stations, trains, schedules, seat maps, fares, accounts, audit | **Secondary** — minimal but mandatory console |
| Counter staff, travel agents, finance/audit, customer support | See discovery §2 | **Out of MVP** (post-MVP) |

---

## 3. Roles

**Three roles:** Passenger, Admin, Operator. Nothing else.

### 3.1 Role: Passenger

| Capability | MVP |
| --- | --- |
| Register / login (mobile OTP, or mobile + password — see Assumption A-6) | ✅ Required |
| Search trains between two stations on a date | ✅ Required |
| View availability and fare for each class | ✅ Required |
| Select specific seats | ✅ Required |
| Enter passenger details (name, age/DOB, gender, contact) | ✅ Required |
| Pay (via provider abstraction) | ✅ Required |
| Receive ticket (on-screen + QR + copy by SMS/email if configured) | ✅ Required |
| View own booking history and ticket | ✅ Required |
| Cancel / refund / waitlist / change passenger name after issue | ❌ Excluded (§6) |

**Authorization rules:** a passenger may read only their own bookings and passenger records. Passenger PII must never be exposed to another passenger's session.

### 3.2 Role: Admin

Admin holds **system and catalog authority**. It does not perform day-to-day ticket checking.

| Capability | MVP |
| --- | --- |
| Authenticate (separate, stronger path — see NA-9) | ✅ Required |
| CRUD stations (name, code, zone, status active/inactive) | ✅ Required |
| CRUD trains (number, name, origin/destination, days-of-run, status) | ✅ Required |
| CRUD schedule entries (train, date, arrival/departure per station) | ✅ Required |
| CRUD coach composition and seat maps per train run | ✅ Required |
| CRUD fares (class × distance-band or station-pair) | ✅ Required |
| Suspend/cancel a train run (see Assumption A-10) | ✅ Required (manual trigger only) |
| View bookings list (read, with PII redaction by permission) | ✅ Required |
| View payment status and mark a payment as investigated | ✅ Required (read-heavy) |
| Manage users (disable an account) | ✅ Required (minimal) |
| Refund approval, settlement, commissions, commissions reporting, quota policy | ❌ Excluded (§6) |

**Authorization rules:** all admin endpoints require the admin role; admin actions are written to an append-only audit log (actor, action, target, timestamp, before/after where applicable).

**Decision (approved by stakeholder):** fare create/edit is **Admin only**; Operator has read access at most. Operator cannot edit stations, trains, schedules, seat maps, fares, or accounts.

### 3.3 Role: Operator

Operator is the **ticket-verification** role: on-train/platform staff confirming that a passenger actually holds a valid ticket.

| Capability | MVP |
| --- | --- |
| Authenticate (separate credential; stronger than passenger — see NA-9) | ✅ Required |
| Verify a ticket by scanning its QR **or** entering PNR + passenger name (see Assumption A-27) | ✅ Required |
| See, for the presented ticket: validity result, train, date, coach/seat, class, boarding/alighting stations, passenger names | ✅ Required |
| View their own verification result history (timestamp, PNR, outcome) | ✅ Required |
| Modify any booking, re-issue, reassign a seat, cancel, refund | ❌ Excluded |
| Create/edit catalog, fares, schedules, accounts | ❌ Excluded (Admin only) |
| Browse unrelated bookings or read PII beyond what verification requires | ❌ Excluded (least privilege) |

**Authorization rules:**
- Operator may fetch a ticket **only** through the verification endpoint (keyed by PNR/QR payload), never by browsing the full booking list.
- Every verification attempt is logged: operator identity, PNR, outcome, timestamp.
- Verification fails closed: an unreadable, forged, unknown, or non-current ticket yields `INVALID` — never a permissive default.

### 3.4 Role matrix (summary)

| Action | Passenger | Admin | Operator |
| --- | --- | --- | --- |
| Search / view availability | ✅ | ✅ | ❌ |
| Create booking + pay | ✅ | ❌ | ❌ |
| View own bookings | ✅ | ✅ (all, redacted) | ❌ |
| Receive/download ticket | ✅ own only | ✅ (read/support) | ❌ |
| **Verify a ticket (QR/PNR)** | ❌ | ❌ (read only) | ✅ |
| Maintain catalog (stations/trains/schedules/seat maps) | ❌ | ✅ | ❌ |
| **Create/edit fares** | ❌ | ✅ | ❌ |
| Suspend a run | ❌ | ✅ | ❌ |
| Manage accounts | ❌ | ✅ (disable only) | ❌ |
| View own verification log | ❌ | ✅ (audit) | ✅ |

---

## 4. Functional Requirements

IDs are stable references. `MoSCoW` = Must / Should / Could / Won't (in MVP).

### FR-1 Identity & Access

| ID | Requirement | Priority |
| --- | --- | --- |
| FR-1.1 | A guest may search availability without registering | Must |
| FR-1.2 | A user must be authenticated before creating a booking or viewing bookings | Must |
| FR-1.3 | Registration requires a mobile number verified by one-time code, or an approved alternative (Assumption A-6) | Must |
| FR-1.4 | Login attempts and OTP requests are rate-limited per account and per device/IP; lockout after a documented threshold | Must |
| FR-1.5 | Sessions expire after a documented inactivity window; logout invalidates the session server-side | Must |
| FR-1.6 | Passwords, if used, are stored only as salted adaptive hashes (argon2id/bcrypt) — never plaintext or reversible | Must |

### FR-2 Search

| ID | Requirement | Priority |
| --- | --- | --- |
| FR-2.1 | Search accepts origin, destination, journey date, passenger count | Must |
| FR-2.2 | Results show per train: number, name, departure/arrival times, duration, halting stations for that pair, classes offered, fare, availability status | Must |
| FR-2.3 | Availability status vocabulary is fixed: `AVAILABLE` \| `WAITLIST_DISALLOWED` (i.e. "No availability") \| `NOT_OPERATING` \| `CANCELLED_RUN` — no waitlist concept (§6) | Must |
| FR-2.4 | Search rejects dates outside the permitted advance-booking window (Assumption A-1) and past dates | Must |
| FR-2.5 | Station selection is from reference data only (no free text) | Must |
| FR-2.6 | Availability shown is read from authoritative inventory, never from a stale cache that can exceed real capacity | Must |
| FR-2.7 | Search results are available within an agreed response time (NA-5) | Must |

### FR-3 Seat selection

| ID | Requirement | Priority |
| --- | --- | --- |
| FR-3.1 | A seat map is rendered per coach for the selected class, showing occupied/free seats | Must |
| FR-3.2 | Passenger may pick specific seats, or accept system allocation | Must |
| FR-3.3 | Selected seats are held for a bounded time (hold TTL, Assumption A-19) and released automatically if unpaid | Must |
| FR-3.4 | A seat already allocated (to any channel) cannot be selected | Must |
| FR-3.5 | Hold creation and expiry are server-authoritative (UTC timestamps, server clock) | Must |

### FR-4 Passenger details

| ID | Requirement | Priority |
| --- | --- | --- |
| FR-4.1 | For each seat, passenger details are captured: full name, date of birth or age, gender, mobile number, optional NID | Must |
| FR-4.2 | Field-level validation with clear error messages; no silently coerced values | Must |
| FR-4.3 | Validation rules (required fields, formats, age ranges) are documented in §9 before implementation, not inferred | Must |
| FR-4.4 | Passenger count must equal the number of seats held | Must |
| FR-4.5 | PII is transmitted over TLS and stored encrypted at rest where the platform supports it; PII is excluded from application logs | Must |

### FR-5 Payment

| ID | Requirement | Priority |
| --- | --- | --- |
| FR-5.1 | Payment goes through a **PaymentProvider interface** with at least one concrete adapter (gateway/sandbox or explicitly approved mock) | Must |
| FR-5.2 | The exact payable amount is displayed before confirming payment, including any service fee if one exists (Assumption A-7) | Must |
| FR-5.3 | Payment intents are idempotent: repeated submission of the same booking cannot create duplicate charges | Must |
| FR-5.4 | Provider callbacks/webhooks are signature-verified, replay-protected, and processed at-most-once | Must |
| FR-5.5 | State transitions of a payment are append-only: `INITIATED → PENDING → SUCCEEDED \| FAILED \| EXPIRED` | Must |
| FR-5.6 | If payment succeeds but ticket issuance fails, a reconciliation job must resolve it to a ticket or an exception record (Objective O-3) | Must |
| FR-5.7 | If the hold expires unpaid, the booking is abandoned and seats return to inventory exactly once | Must |
| FR-5.8 | The system never marks a ticket as issued without a confirmed successful payment event | Must |

### FR-6 Ticket issuance

| ID | Requirement | Priority |
| --- | --- | --- |
| FR-6.1 | On confirmed payment, a booking becomes `CONFIRMED` and a ticket is issued with a unique PNR | Must |
| FR-6.2 | Ticket shows: PNR, train, date, coach/seat, class, boarding/alighting stations, departure/arrival, passenger names, fare paid, QR code | Must |
| FR-6.3 | QR decodes to data verifiable against the server (no secrets; tamper-evident — see NA-7) | Must |
| FR-6.4 | Ticket is viewable in-app and downloadable/printable (PDF or print-ready HTML) | Must |
| FR-6.5 | Duplicate ticket issuance for the same booking is impossible (ticket is derived from booking, idempotently) | Must |
| FR-6.6 | Optional delivery by SMS/email is **Should**, and its absence must never prevent ticket receipt on-screen | Should |

### FR-7 Booking lifecycle (MVP subset)

| ID | Requirement | Priority |
| --- | --- | --- |
| FR-7.1 | Booking state machine: `DRAFT → HELD → AWAITING_PAYMENT → CONFIRMED \| ABANDONED \| EXPIRED \| PAYMENT_FAILED` | Must |
| FR-7.2 | Only valid transitions are permitted; invalid transitions rejected and logged | Must |
| FR-7.3 | Every state change is recorded with actor, timestamp and reason | Must |
| FR-7.4 | Booking history is viewable by the owning passenger | Must |
| FR-7.5 | **No** cancellation, refund, modification, name change, or waitlist transitions exist in the MVP (§6) | Won't |

### FR-8 Admin console

| ID | Requirement | Priority |
| --- | --- | --- |
| FR-8.1 | Station CRUD with active/inactive status | Must |
| FR-8.2 | Train CRUD with operating days and status | Must |
| FR-8.3 | Schedule CRUD per date (with per-station timings) | Must |
| FR-8.4 | Coach composition + seat map definition per class/train | Must |
| FR-8.5 | Fare definition per class for a station-pair or distance band (chosen approach documented in §9). **Create/edit is Admin-only** (stakeholder decision); Operator is read-only at most | Must |
| FR-8.6 | Suspend a train run; existing confirmed bookings are handled per Assumption A-10 (notify only; refund logic not in MVP — see Exclusion X-9) | Must |
| FR-8.7 | Booking and payment list views with filters; PII redacted according to role | Should |
| FR-8.8 | Every admin write action is audited (actor, action, target, timestamp) | Must |

### FR-9 Notifications (minimal)

| ID | Requirement | Priority |
| --- | --- | --- |
| FR-9.1 | Booking confirmation and run-suspension notices are sent through at least one configured channel | Should |
| FR-9.2 | Notification failures are logged and must not roll back the booking | Should |

### FR-10 Ticket verification (Operator)

| ID | Requirement | Priority |
| --- | --- | --- |
| FR-10.1 | An authenticated Operator can verify a ticket by scanning the QR payload or entering the PNR (+ a second matching attribute such as passenger name — see A-27) | Must |
| FR-10.2 | Verification returns exactly one of: `VALID` \| `INVALID` \| `NOT_FOUND` \| `NOT_APPLICABLE` (wrong train/date/route for the checking context) — the result vocabulary is fixed and documented | Must |
| FR-10.3 | The verification view shows only what a checker needs: PNR, train, date, coach/seat, class, boarding/alighting, passenger names — not payment data, contact data, or unrelated bookings | Must |
| FR-10.4 | QR payload validation is server-side and tamper-evident (ties to NA-7); a modified payload never validates | Must |
| FR-10.5 | Every verification attempt is logged (operator identity, PNR, outcome, timestamp) and the Operator can view their own recent attempts | Must |
| FR-10.6 | Verification is available without exposing write access: the Operator role has **zero** write capability on bookings, catalog, fares or accounts | Must |
| FR-10.7 | Verification must work on a low-end mobile device over a weak connection; the response time target is agreed in A-18 (proposal: p95 < 1.5 s online) | Should |
| FR-10.8 | Duplicate/anti-clone semantics (may a ticket be scanned more than once, and how is a copied QR detected?) are **not decided** — see A-28/A-29, must be answered before build | Blocker for FR-10 |

---

## 5. Non-Functional Requirements

| ID | Category | Requirement | Verification |
| --- | --- | --- | --- |
| NA-1 | Security | OWASP Top 10 coverage: input validation, parameterized queries, output encoding, CSRF protection on session-authenticated writes, secure/httpOnly/sameSite cookies, no secrets in source | Security checklist + dependency scan |
| NA-2 | Security | HTTPS only; HSTS; TLS ≥1.2 | Config review |
| NA-3 | Security | RBAC enforced at the service layer, not only in the UI; all three roles (Passenger, Admin, Operator) have distinct permission sets; Operator has read/verify-only access | Authorization tests |
| NA-4 | Concurrency | A seat can be allocated at most once per train run — enforced by a database constraint/atomic conditional update, not by application-level read-then-write | Test AC-11 |
| NA-5 | Performance | Search p95 < 1.0 s and booking-confirm p95 < 2.0 s under agreed load (Assumption A-18 — target unknown) | Load test |
| NA-6 | Availability | MVP target: 99.5% monthly during ticket-release windows (proposal, needs approval) | Monitoring |
| NA-7 | Integrity | Ticket data tamper-evident: signed or server-validated QR payload | Verification test |
| NA-8 | Auditability | Append-only audit log for admin actions, verification attempts, and booking state changes; logs retained per policy (retention period TBD in §9) | Log inspection |
| NA-9 | Privileged access | Admin and Operator access via separate, stronger authentication (2FA/SSO when available) than passengers; these endpoints are not exposed anonymously; IP restriction is **Could**; operator sessions have a shorter inactivity timeout than passenger sessions | Config + tests |
| NA-10 | Observability | Structured logs, health endpoint, error tracking, and metrics for bookings/payments/holds | Ops runbook |
| NA-11 | Data protection | PII redacted in logs; encryption in rest/transit; documented retention & deletion policy | Review |
| NA-12 | Reliability | Idempotent payment webhooks and reconciliation job (FR-5.6) run at least hourly | Reconciliation report |
| NA-13 | Compatibility | Works on low-end mobile browsers; supported: last 2 versions of Chrome/Safari/Firefox/Edge + Android WebView Chrome | Manual matrix |
| NA-14 | i18n | UI text externalized from day one; Bangla + English (Assumption A-16) | Code review |
| NA-15 | Time | All timestamps UTC in storage/transport; display in Asia/Dhaka (Assumption A-16) | Code review |
| NA-16 | Migrations | Schema changes are versioned and forward-only | Migration test |
| NA-17 | Backup | Automated database backup with a tested restore procedure | Restore drill |
| NA-18 | Maintainability | TypeScript `strict` enabled; no `any` in exported APIs; lint + type-check in CI | CI gate |
| NA-19 | Testing | Automated tests for: seat allocation concurrency, payment idempotency, state-machine transitions, authorization (including Operator verify-only isolation and fare-edit = Admin only) | CI gate |
| NA-20 | Capacity | Search results and availability cached only with TTL ≤ 30 s **and** never used as the allocation authority (R-6 in discovery) | Code review |

---

## 6. MVP Scope

### 6.1 Included (MVP features)

1. Passenger registration/login with OTP (or approved alternative).
2. Guest search with availability and fare display.
3. Seat map + seat selection with time-limited hold.
4. Passenger detail capture with validation.
5. Payment through a provider abstraction (sandbox/gateway or approved mock).
6. Ticket issuance with PNR + QR, on-screen and downloadable/printable.
7. Booking history for the passenger.
8. Admin console: stations, trains, schedules, coach/seat maps, fares (Admin-only edit), run suspension, booking/payment views, account disable, audit log.
9. Operator verification surface: scan/enter PNR → validity result with minimal ticket data + own verification log.
10. Observability, backups, structured logging, health checks.

### 6.2 Exclusions (explicitly out of MVP)

| # | Excluded | Rationale |
| --- | --- | --- |
| X-1 | **Cancellation and refunds** | Highest business-rule risk (A-5/A-7); excluded by decision |
| X-2 | **Refund/reconciliation of payments to passengers** | Follows X-1 |
| X-3 | **Waitlists / RAC / upgrade lists** | Complex allocation semantics (A-8); excluded by decision |
| X-4 | **Ticket limits / per-account or per-day caps / anti-hoarding rules** | Explicitly excluded by decision — **accepted risk: bulk booking by resellers is possible in MVP** (see Risk Accepted-1) |
| X-5 | **Advanced analytics / BI / dashboards / forecasting** | Reporting limited to simple booking & payment list views |
| X-6 | **Counter/agent channel & offline sale, commissions** | Single channel keeps inventory simple (A-13 becomes moot in MVP) |
| X-7 | **Ticket modification, name change, seat swap, re-issue** | Post-MVP |
| X-8 | **Multi-leg / through-ticketing search** | MVP is single-leg origin→destination on one train |
| X-9 | **Automatic rebooking or automatic refund when a run is suspended** | MVP only notifies; financial handling deferred — must be confirmed as acceptable (Open question Q-3) |
| X-10 | **Loyalty, referral, promotions, coupons** | Not needed to prove the flow |
| X-11 | **Native mobile apps** | Web first |
| X-12 | **Bangla handwriting/OCR, ID verification at booking** | Not needed |
| X-13 | **Quota pools (ladies/disabled/general)** | Requires policy decisions (A-11); MVP uses one undifferentiated inventory — flagged as an assumption for approval |
| X-14 | **Freight, international (India) trains, subscriptions** | Out of product scope |
| X-15 | **Dynamic/surge pricing** | A-2 says no; not implemented |
| X-16 | **Full support-agent console** | Admin read views suffice for MVP |
| X-17 | **Offline / intermittent-network verification** | MVP verification requires connectivity; offline caching/sync is a post-MVP concern |
| X-18 | **Native Operator scanner app, hardware scanners, ID-card verification at the platform** | Web-based verification on a mobile device only |
| X-19 | **Anti-clone / one-time-scan enforcement** | Detection of a duplicated QR requires a rule we do not have yet — **A-29 / Q-9 blocker, not silently implemented** |

### 6.3 Accepted risks of these exclusions

- **Accepted-1:** With no ticket limits (X-4), a determined user can book the entire inventory of a train. Mitigation deferred to post-MVP; requires stakeholder sign-off in §9.
- **Accepted-2:** With no refunds (X-1/X-2), a passenger who pays and then cannot travel loses the fare in-system. This must be disclosed to users at payment time — **Open question Q-4**.
- **Accepted-3:** With no waitlist (X-3), sold-out trains show "No availability" with no queue, which may under-serve demand.
- **Accepted-4:** With no quota pools (X-13), any user may take any seat — potentially conflicting with real railway policy.

---

## 7. Core Flow Specification

```
[Search] → [Results] → [Seat map] → [Hold seats] → [Passenger details] → [Review & Pay]
                                                                        ↓
[Receive ticket] ← [Issue ticket] ← [Payment confirmed] ← [Provider webhook]
        ↑                                        ↓ (failure/expiry)
[Booking history]                     [ABANDONED / PAYMENT_FAILED → seats released]
```

| Step | Entry condition | Success exit | Failure exit |
| --- | --- | --- | --- |
| 1 Search | Valid origin/destination/date in window | Result list | Validation error; no results state |
| 2 Results → Seat map | Train + class + date selected, run active | Seat map with live availability | Run suspended; no seats; hold unavailable |
| 3 Hold | Anonymous → redirect to login first | Seats held for TTL (A-19) | TTL expiry → seats released |
| 4 Passenger details | Hold active | Valid details for every seat | Validation errors block progression |
| 5 Payment | Details valid, hold not expired | `SUCCEEDED` webhook (idempotent) | `FAILED`/timeout → `PAYMENT_FAILED`; TTL → `EXPIRED` |
| 6 Ticket | Payment `SUCCEEDED` | PNR + QR ticket shown | Reconciliation job resolves (FR-5.6) |
| 7 Verify (Operator, at platform/train) | Operator authenticated; ticket presented (QR or PNR) | `VALID` + minimal ticket details | `INVALID` / `NOT_FOUND` / `NOT_APPLICABLE` — fail closed, logged |

**Invariants (must hold at all times):**
- I-1: A seat belongs to at most one `CONFIRMED` booking per run.
- I-2: `CONFIRMED` implies exactly one `SUCCEEDED` payment.
- I-3: Every `SUCCEEDED` payment ends as `CONFIRMED` or a recorded exception.
- I-4: Expired/abandoned holds release their seats exactly once.
- I-5: Verification is strictly read-only — it can never change a booking, seat, fare, or payment.

---

## 8. Acceptance Criteria

### AC-1 Guest search
Given an unauthenticated visitor, when they search a valid origin/destination/date inside the booking window, then they see matching trains with times, classes, fares and availability; and when the date is outside the window or in the past, then they receive a clear validation message and no results.

### AC-2 Unavailable seat cannot be taken
Given seat 12A is already held or confirmed, when another user opens the seat map, then 12A is shown as occupied; and when that user attempts to hold 12A directly (API), then the request is rejected.

### AC-3 Hold expiry releases seats
Given a hold created at time T with TTL X, when the time exceeds T+X with no successful payment, then the booking is `EXPIRED`, the seats become free again exactly once, and the user is told the hold expired.

### AC-4 Successful booking issues a ticket
Given authenticated passenger, valid hold and passenger details, when payment returns success, then a booking becomes `CONFIRMED`, a unique PNR is generated, the ticket displays train/seat/class/stations/date/passenger names/fare/QR, and the ticket appears in booking history.

### AC-5 Failed payment does not issue a ticket
Given a hold, when payment fails or the user aborts, then no ticket exists, no seat remains allocated, the booking ends in `PAYMENT_FAILED`/`EXPIRED`, and the seats are available to others.

### AC-6 Payment idempotency
Given a payment in progress, when the confirm request or the provider webhook is delivered 2 or more times (identical idempotency key), then only one charge is recorded and only one ticket is issued.

### AC-7 Paid-but-unticketed reconciliation
Given a successful payment with a failed ticket-issuance step (simulated), then within one reconciliation cycle the booking is `CONFIRMED` with a ticket, or an exception record exists that operations can see.

### AC-8 Authorization isolation
Given passenger A and passenger B, when A requests B's booking by PNR or ID, then A receives 404/403 and no data; and when an unauthenticated request hits any booking/admin/operator endpoint, it is rejected; and when an Operator token calls a catalog, fare-edit, booking-write or account endpoint, it is rejected (403); and when a Passenger or Operator token calls an admin endpoint, it is rejected (403).

### AC-9 Admin maintains catalog
Given an admin, when they create a station, train, schedule entry, coach/seat map and fare, then the train is immediately searchable with correct fare; when they suspend a run, then search reports `CANCELLED_RUN` and new bookings are blocked; and every one of these writes appears in the audit log with the actor's identity.

### AC-10 State machine integrity
When any invalid booking state transition is attempted (e.g. `CONFIRMED → HELD`), then it is rejected, logged, and the stored state is unchanged.

### AC-11 Concurrency: last seat
Given exactly one free seat, when 50 concurrent booking attempts target it (test harness), then exactly 1 booking holds it, 49 are rejected, and the database shows a single allocation row for that seat. *(Verification method defined now; pass/fail claimed only when executed.)*

### AC-12 Security baseline
Given the deployed app, then: all write endpoints require authentication and CSRF protection; secrets are absent from source; dependency scan reports no high/critical vulnerabilities; PII does not appear in application logs; admin endpoints return 403 for passenger tokens.

### AC-13 Performance targets
Under the agreed load profile (A-18 — TBD), search p95 < 1.0 s and payment-confirm p95 < 2.0 s. **These thresholds are proposals pending an approved load figure.**

### AC-14 Documentation honesty
Given this repository, then no document or test report claims a feature works without a recorded verification; every assumption in §9 has an owner and status.

### AC-15 Ticket verification (Operator)
Given an Operator authenticated, when they verify (a) a real confirmed ticket's QR, then the result is `VALID` with the minimal ticket details; (b) a QR whose payload was modified, then the result is `INVALID` with no ticket data exposed; (c) an unknown PNR, then `NOT_FOUND`; (d) a ticket for a different train/date than the checking context, then `NOT_APPLICABLE`; and in every case the attempt is written to the verification log with the Operator's identity.

### AC-16 Three-role separation
Given the three roles Passenger, Admin and Operator, when permission tests run in CI, then: Admin alone can create/edit fares (confirmed by FR-8.5); Operator alone can verify tickets; Operator has no write access anywhere; and none of these boundaries depends on hidden UI elements — direct API calls produce 403.

---

## 9. Assumptions & Open Questions

*The register in `docs/01-project-discovery.md` (A-1…A-18) carries over unchanged. The table below adds MVP-specific items.*

### 9.1 Carried-over assumptions (unchanged, all ⚠️ unverified)

A-1 advance-booking window · A-2 no dynamic pricing · A-3 FCFS allocation, no overbooking · A-4 payment before issue · A-5 refund slabs *(now irrelevant to MVP — X-1)* · A-6 mobile-first identity, guest search allowed · A-7 service fee policy · A-8 waitlist *(now excluded — X-3)* · A-9 through-ticketing *(now out — X-8)* · A-10 run-suspension handling · A-11 quota pools *(now out — X-13)* · A-12 ticket caps *(now out — X-4, Accepted-1)* · A-13 shared counter/online inventory *(now out — X-6)* · A-14 cancellation cutoff *(now out — X-1)* · A-15 QR verification at platform · A-16 Bangla+English, BDT, Asia/Dhaka · A-17 standalone vs. integrated · A-18 unknown peak load.

### 9.2 New assumptions specific to this MVP

| ID | Assumption | Status | Validate with |
| --- | --- | --- | --- |
| A-19 | **Hold TTL = 10 minutes** from seat selection (value proposed, not approved) | ⚠️ proposal | Stakeholder |
| A-20 | Seat selection is **explicit** (user picks seats); system auto-allocation is an option, not the default | ⚠️ unverified | Product |
| A-21 | Passenger details are captured **after** hold, **before** payment; name changes post-issue do not exist (X-7) | ⚠️ unverified | Operations |
| A-22 | **No ID verification at booking time** (NID optional) | ⚠️ unverified | Compliance |
| A-23 | Single currency BDT; fares are integers in poisha (or minor units) — no floating point money | 🔧 engineering rule | — (needs confirmation) |
| A-24 | One booking = one train, one date, one class (no mixed-class bookings) | ⚠️ unverified | Operations |
| A-25 | Admin is a **single super-admin role** in MVP (no granular admin permissions); Operator is a distinct, verify-only role | ⚠️ unverified | Stakeholder |
| A-26 | Mock payment provider is acceptable for pre-production; a real gateway is required before any real launch | ⚠️ unverified | Stakeholder |
| A-27 | Verification accepts **either** a QR scan **or** manual PNR + passenger-name entry; exact matching rule not yet decided | ⚠️ unverified | Operations |
| A-28 | Operator has **no write access** and verification never mutates booking/seat/payment state (stakeholder decision) | ✅ decided (stakeholder) | — |
| A-29 | **Repeat-scan semantics undecided**: a valid ticket may be shown/checked at boarding *and* at destination, and a cloned QR cannot be distinguished without a rule (one-time-scan, device binding, or none) | ❓ open (blocker for FR-10) | Operations |
| A-30 | A QR for a ticket belonging to a *different* journey than the checker's current train/date returns `NOT_APPLICABLE` rather than `VALID` — checking context must be selected by the Operator | ⚠️ proposal | Operations |
| A-31 | Verification results are retained for **90 days** (proposal; retention policy unapproved) | ⚠️ proposal | Compliance |

### 9.3 Open questions blocking later stages (not blocking this document)

| ID | Question | Blocks |
| --- | --- | --- |
| Q-1 | Which payment provider(s), and what is the sandbox credential path? | FR-5 implementation |
| Q-2 | Which SMS/OTP provider, and what is the per-message cost/throughput? | FR-1.3, FR-9.1 |
| Q-3 | Is "suspend run → notify only, no financial handling" acceptable, or must suspensions be blocked until refunds exist? | FR-8.6, X-9 |
| Q-4 | Is it acceptable that MVP offers no refund path, and must that be disclosed pre-payment? | Exclusion X-1, Accepted-2 |
| Q-5 | Is the advance-booking window 4 days, 10 days, or configurable? | FR-2.4 (A-1) |
| Q-6 | Where does schedule/fare data come from: admin manual entry, CSV import, or a railway feed? | FR-8.1–8.5 |
| Q-7 | Accepted-1 (no booking caps → resale risk) — is that accepted for MVP? | Exclusion X-4 |
| Q-8 | Target peak load (bookings/minute, concurrent users) for NA-5/AC-13. | Performance work |
| Q-9 | Verification semantics: is a ticket one-time-scan or re-checkable? How is a cloned QR detected? | FR-10.8, A-29, X-19 |
| Q-10 | Does the Operator need a checking context (train/run they are working), and must the system warn on wrong-train scans? | FR-10.2, A-30 |
| Q-11 | How are Operators provisioned — per-train/per-zone accounts, self-service, or admin-created? | FR-10.1 provisioning |

---

## 10. Verification

- Created **`docs/01-project-discovery.md`** earlier (predecessor; referenced, not modified).
- Created **`docs/01-requirements.md`** (this file). Confirmed on disk after write.
- **Amended on stakeholder instruction:** roles changed from two (Passenger, Admin) to three (**Passenger, Admin, Operator**). Applied changes: §2 users, §3 roles + matrix (new §3.3 Operator), FR-8.5 (fare edit = Admin only), new **FR-10** ticket verification, NA-3/NA-8/NA-9/NA-19, §6.1 item 9, new exclusions X-17…X-19, flow step 7 + invariant I-5, AC-8 extended, new AC-15/AC-16, assumptions A-27…A-31, questions Q-9…Q-11. No other business rule was altered.
- The discovery document still lists 9 personas in its §2; it remains valid because those personas are a superset — the requirements doc now assigns only three of them to the MVP.
- No application code written; no dependencies introduced; no architecture approved.
- All numeric business values (TTL, thresholds, retention, percentages) are labelled **proposals**, never stated as approved.
- Acceptance criteria (including AC-11, AC-13, AC-15, AC-16) are *defined but not executed* — no pass claim is made.
