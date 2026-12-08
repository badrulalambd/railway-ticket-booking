# 01 — Project Discovery: Railway Ticket Booking System (Bangladesh)

| Field | Value |
| --- | --- |
| Status | **Draft — awaiting approval** |
| Stage | Discovery / Analysis (no code) |
| Author | Product Engineering |
| Date | 2026-12-07 |
| Source of truth | This document, once approved, plus later approved architecture docs |

> **Evidence convention used throughout this document**
>
> - ✅ **Verified** — confirmed against a public source during discovery (Bangladesh Railway article, Wikipedia, accessed 2026-12-07).
> - ⚠️ **Assumption** — plausible and consistent with common practice, but **not verified**. Every assumption has a validation owner/question in §6.
> - ❓ **Open question** — cannot be resolved without a stakeholder decision.
>
> No business rule in this document is approved. Nothing here may be implemented until its status changes to *Approved*.

---

## 1. Problem Statement

### 1.1 What problem does this application solve?

Bangladesh Railway carries on the order of **tens of millions of passengers per year** (✅ 18 million in 2024 per Wikipedia, against 65 million in 2014), across **515 stations** and **~3,600 km of track** split into **East and West zones** by the Jamuna River. Intercity services generate the majority of passenger revenue (✅ "over seventy percent").

The pain points a booking system addresses:

1. **Queueing and physical access** — tickets were traditionally sold only at station counters; a passenger in Dhaka wanting a Chattogram seat must travel to a counter or rely on an agent. Remote/online booking removes geography from the purchase path.
2. **Scarcity and fairness** — popular routes (Dhaka–Chattogram, Dhaka–Sylhet, holiday periods) sell out fast. Without a transparent allocation system, scalping and reselling at the platform become the default. A system with per-quota limits, per-user caps, and audit trails makes allocation auditable.
3. **Information asymmetry** — passengers need to know, before committing: does this train run on this day, what classes are available, is there a waitlist, what is the fare, what are the refund terms. Today that is spread across counters, notices, phone calls and third-party sites.
4. **Operational overhead for railway staff** — manual reservation registers, refund processing, and no-show accounting are error-prone and hard to reconcile against revenue.
5. **Fraud and revenue leakage** — paper tickets and informal agents make counterfeit or resold tickets hard to detect. A verifiable digital ticket (QR/PNR) closes that gap.

### 1.2 Explicitly out of scope for now

Not decided, but recorded so we do not silently assume them:

- ❓ Train operations, signalling, scheduling and rolling-stock management (this is an *inventory + reservation* system, not a railway control system).
- ❓ Freight and cargo booking.
- ❓ International (India–Bangladesh) ticketing — cross-border services exist (✅ Maitri, Bandhan, Mitali Express) but involve a foreign rail partner's inventory.
- ❓ Station vending machines, platform display systems, on-train inspection hardware.

---

## 2. Target Users and Their Responsibilities

| # | Persona | Responsibilities / goals | Notes |
| --- | --- | --- | --- |
| U1 | **Passenger (registered)** | Search trains, book, pay, hold e-ticket, cancel, request refund, view history | Primary user; may be low-bandwidth/mobile-only |
| U2 | **Guest passenger** | Search and view availability/fares; book only after authentication | ❓ Whether guest booking is allowed at all — see A-6 |
| U3 | **Booking agent** (travel agent / authorized outlet) | Book on behalf of a passenger, print tickets, hold a commission | ❓ In scope? If yes, needs separate quota and audit |
| U4 | **Counter clerk** (station staff) | Sell, print, cancel, refund at the counter; handle name corrections | Shares inventory with online channel — see risk R-4 |
| U5 | **Railway administrator / inventory controller** | Load trains, routes, schedules, coaches, classes, fares; open/close quotas; handle exceptions | Back-office power user |
| U6 | **Finance / revenue officer** | Reconcile collections, refunds, commissions, day-end settlement reports | Read + approve permissions |
| U7 | **Customer support agent** | Look up bookings, assist cancellation/refunds, handle complaints | Restricted PII access |
| U8 | **Auditor / compliance** | Read-only access to immutable logs of allocation, payment and refund decisions | Required by A-3 |
| U9 | **System operator (DevOps)** | Deploy, monitor, scale, back up, rotate secrets | Not an end user of the product |

**Access control consequence:** at minimum three permission tiers (passenger, staff, admin) plus a read-only audit role. This is a role-based access control (RBAC) requirement, not an afterthought.

---

## 3. Core Application Modules

Modular monolith (single deployable, hard module boundaries) — see the architecture decision record to be written in `docs/02-architecture.md`. Modules:

| # | Module | Responsibility | Depends on |
| --- | --- | --- | --- |
| M1 | **Identity & Access** | Registration, login, OTP/mobile verification, sessions, RBAC, account lockout | — |
| M2 | **Catalog** (Reference data) | Stations, routes, trains, coach composition, classes, seat/berth maps | — |
| M3 | **Schedule & Timetable** | Train runs by date, halts, cancellations, rescheduling | M2 |
| M4 | **Inventory & Availability** | Per-run, per-class capacity; real-time seat counts; waitlist position | M3 |
| M5 | **Pricing & Quota** | Fare rules (distance, class, quota, concessions), quota pools (general/ladies/etc.) | M2, M3, M4 |
| M6 | **Booking (Reservation)** | Create booking, allocate seat/berth, PNR generation, hold TTL, state machine | M4, M5, M7 |
| M7 | **Payment** | Provider abstraction (bKash/Nagad/Rocket/cards/gateway), webhooks, idempotency, reconciliation | M6 |
| M8 | **Ticketing & Fulfilment** | E-ticket generation, QR/barcode, SMS/email delivery, printable format | M6 |
| M9 | **Cancellation, Refund & Change** | Refund slab computation, waitlist auto-refund, re-issue | M6, M7, M8 |
| M10 | **Search & Discovery** | Journey planner, availability search, caching of frequent queries | M2, M3, M4, M5 |
| M11 | **Notification** | SMS, email, in-app; templates for booking/pay/cancel/refund | M6, M7, M9 |
| M12 | **Admin & Operations Console** | Inventory load, quota control, overrides, support tools | All |
| M13 | **Reporting & Reconciliation** | Sales, refunds, settlement, no-show, audit exports | M6–M9 |
| M14 | **Fraud & Abuse Control** | Per-account/per-device booking caps, rate limiting, bot detection, blacklisting | M6 |

**Sequencing note (suggested, not approved):** M1–M8 + M11 form the MVP path; M9, M13, M14 are required for production but can follow; M3 complexity (cancellations/rescheduling) is the most common source of scope explosion and should be explicitly scoped.

---

## 4. Important User Journeys

Each journey lists the happy path, key branches, and failure paths.

### J1 — Search for availability
Passenger enters origin, destination, date (+ passengers count, class preference) → system returns trains with times, duration, classes, fares, availability status (`AVAILABLE` / `WAITLIST` / `RAC`-like / `NOT_AVAILABLE` / `CANCELLED`).
**Branches:** no trains on date; adjacent dates availability; train does not stop at that station-pair (through-ticket rules — see A-9).
**Failures:** schedule data stale; cache showing phantom seats.

### J2 — Register / login
Mobile-number-first identity (OTP) + optional email/password. ❓ Is national ID required? (see A-6)
**Failures:** OTP brute force (needs rate limit + lockout), SMS delivery failure, duplicate registration.

### J3 — Book tickets (the critical journey)
Select seats or auto-allocate → **inventory hold with TTL** (e.g. 10 minutes) → review fare breakdown → choose payment method → pay → payment confirmed → ticket issued (PNR + QR) → notifications sent.
**Branches:** partial payment timeout; user abandons payment (hold expires → seats released); user closes browser after payment (webhook/idempotency must still issue ticket).
**Failures:** double-submit creating two bookings; payment succeeded but ticket not issued (reconciliation); inventory oversell under concurrency; payment provider down.

### J4 — Waitlist
Seat unavailable → join waitlist with position → if a seat frees before a cutoff time, auto-convert to confirmed (or auto-refund if not) — ❓ waitlist rules are unverified (A-8).

### J5 — Cancel / refund
Passenger or staff cancels before departure cutoff → refund computed by time-slab → original payment method refund → seat returned to inventory → waitlist advanced.
**Branches:** partial party cancellation; refund after cutoff (zero/partial); payment provider refund failure.

### J6 — View / re-issue ticket
Retrieve by PNR + identity check; regenerate QR; send by SMS/email. **Staff can reprint at counter** after verifying identity.

### J7 — Counter sale (staff journey)
Clerk authenticates → books from the *same* inventory → cash/card collected offline → settlement at day end. **This journey is where online and offline inventory must not diverge.**

### J8 — Admin inventory load & exceptional control
Admin loads/edits train runs, opens quotas, suspends a train, applies a schedule change → impacts availability and existing bookings (⚠️ re-accommodation policy is a hard, unapproved rule — A-10).

### J9 — Refund/settlement reconciliation (finance)
Finance matches bookings × payments × refunds × provider statements, flags mismatches, approves manual adjustment.

---

## 5. Challenges and Risks

### 5.1 Technical

| # | Risk | Impact | Mitigation direction |
| --- | --- | --- | --- |
| R-1 | **Oversell under concurrency** (two users, last seat, counter + online simultaneously) | Overbooking, passenger disputes, reputational damage | Single authoritative inventory store; row-level locking / atomic conditional updates; DB constraint on seat allocation uniqueness per run; load-test the last-seat case |
| R-2 | **Flash-sale load spikes** (holiday ticket release) | Outage at exactly the moment that matters | Queue-based hold (reserve → pay), autoscaling, cache for search, graceful degradation, rate limiting |
| R-3 | **Payment ambiguity** (paid but no ticket; ticket but no money) | Direct financial loss | Idempotent payment intents, webhook signature verification, outbox/reconciliation job, never issue ticket without confirmed payment event |
| R-4 | **Dual-channel inventory drift** (counter vs online) | Oversell, revenue mismatch | One inventory service as source of truth; no local copies; counter clients use the same API |
| R-5 | **Payment provider dependency** (bKash/Nagad/Rocket/cards availability) | Booking failure during outage | Provider abstraction, retries with backoff, circuit breaker, degraded mode clearly defined (⚠️ cannot "assume" a provider works) |
| R-6 | **SMS delivery reliability** (notifications are load-bearing for OTP and tickets) | Users locked out or missing tickets | Fallback channels (email/in-app), resend policy, never gate ticket validity on SMS receipt |
| R-7 | **Data integrity of schedule changes** (train cancelled/rescheduled after booking) | Mass refunds, support load, trust | Explicit event-driven flow for schedule change → affected bookings → notify → refund/re-accommodate |
| R-8 | **Clock/TTL correctness** (hold expiry, refund cutoffs) | Incorrect releases or refunds | Server-side UTC timestamps only, single time authority, no client-supplied times |
| R-9 | **PII handling** (names, mobile, travel patterns) | Legal/compliance exposure | Data minimization, encryption at rest/transit, retention policy, audit access, PII redaction in logs |
| R-10 | **Fraud/bots** grabbing inventory for resale | Fairness failure, public backlash | Per-account caps, device/IP rate limits, anomaly detection, CAPTCHA at release moments |
| R-11 | **Underestimated scope of waitlist & refunds** | Schedule slip | Timebox; ship with explicit, documented rules rather than implied ones |
| R-12 | **Reporting built as an afterthought** | Finance cannot reconcile, go-live blocked | Model money flows with append-only ledgers from day one |

### 5.2 Business

| # | Challenge | Why it matters |
| --- | --- | --- |
| B-1 | **We do not own the railway.** Inventory, schedules and quotas come from an authority; accuracy and change control are external dependencies | Requires an ingestion/integration path and a "system of record" decision |
| B-2 | **Quota allocation is a policy instrument** (reserved pools, concessions) — technically easy, politically sensitive | Wrong quota = public complaint; needs admin control + audit |
| B-3 | **Refund policy must match published rules** and cannot be invented by engineering | See A-7 |
| B-4 | **Agent/channel conflicts** — online sales can cannibalize counter revenue and commissions | Stakeholder decision required |
| B-5 | **Trust** — users fear losing money on failed transactions | Idempotency + visible status + fast refunds are product features |
| B-6 | **Price display must be final** (fare + any service charge) to avoid disputes | Pricing transparency rule |
| B-7 | **Peak-day fairness expectations** (Eid, holidays) may require anti-hoarding rules beyond normal caps | Policy decision, not a code decision |

### 5.3 Dependencies

- Payment gateway(s) — credentials, sandbox, settlement cycle, refund API guarantees.
- SMS gateway — cost, throughput, template registration.
- Schedule/inventory source of truth — manual admin load vs. feed from railway systems.
- Environment: hosting, domain, TLS, CI/CD, monitoring, backups.

---

## 6. Assumptions Requiring Validation

Each must be answered by a stakeholder before the corresponding module is designed.

| ID | Assumption as currently stated | Status | Validate with |
| --- | --- | --- | --- |
| A-1 | Tickets can be booked **N days in advance** (historically reported as 4 days; other periods have used different windows) | ⚠️ unverified | Railway policy owner |
| A-2 | Fare = base class fare by distance; **no dynamic/surge pricing** | ⚠️ unverified | Finance |
| A-3 | Bookings are allocated **first-come-first-served within quota**, with no overbooking and no seat reassignment after confirmation | ⚠️ unverified | Operations |
| A-4 | **Payment is mandatory before ticket issue** (no pay-at-counter for online holds) | ⚠️ unverified | Finance |
| A-5 | Refunds follow a **time-based slab** (e.g. full before cutoff, partial after, none after departure) | ⚠️ unverified | Finance / published tariff sheet |
| A-6 | Mobile number is the primary identifier; **NID is not required** to book; guest search allowed, guest booking not | ⚠️ unverified | Compliance + Operations |
| A-7 | **Service/convenience fee**, if any, is non-refundable and shown before payment | ⚠️ unverified | Finance |
| A-8 | **Waitlists exist**, have positions, auto-confirm, and auto-refund if not confirmed by a cutoff | ⚠️ unverified | Operations |
| A-9 | **Through-tickets** are allowed across the Jamuna (East↔West) and across intermediate stops; passengers may board/alight only at listed stations | ⚠️ unverified | Operations |
| A-10 | On cancellation/reschedule of a train, system **notifies, refunds, and does not auto-rebook** to another train | ⚠️ unverified | Operations |
| A-11 | **Quotas** (ladies, disabled, general, etc.) exist as separate inventory pools | ⚠️ unverified | Operations |
| A-12 | Max **tickets per account per booking** (commonly small, e.g. 4) and per day — anti-hoarding caps | ⚠️ unverified | Operations |
| A-13 | **Counter and online channels share one inventory** | ⚠️ unverified | Operations |
| A-14 | Waitlist/cancellation is available **up to a cutoff before departure**, enforced server-side | ⚠️ unverified | Operations |
| A-15 | Ticket validity requires **QR/PNR verification** at platform; manual identity checks only in exception cases | ⚠️ unverified | Operations |
| A-16 | Target launch is **Bangla + English** UI; amounts in BDT (৳), server time zone Asia/Dhaka | ⚠️ unverified | Product |
| A-17 | This is a **standalone product** (not integrated with an existing official system) | ⚠️ unverified | Stakeholder |
| A-18 | Scale target: peak concurrent users / bookings-per-minute are unknown | ⚠️ unknown | Stakeholder |

---

## 7. Recommended Next Steps (for approval)

1. **Approve or correct this document** — in particular the §6 assumption table. Corrections to business rules require your explicit approval; I will not change them silently.
2. Write `docs/02-architecture.md`: module boundaries, data model sketch, booking state machine, payment flow, concurrency strategy (addresses R-1/R-3).
3. Write `docs/03-business-rules.md`: the approved versions of A-1 … A-18 as implementable rules with numeric values.
4. Write `docs/04-api-and-ux-spec.md` and an MVP milestone plan.
5. Only after 1–4 are approved, begin implementation.

---

## Verification

- Directory inspected before writing: `D:\PH\projects\railway-ticket-booking` was empty (no existing docs to conflict with).
- Verified facts: Bangladesh Railway scale, zonal structure, passenger volume, station count, fare/refund statements as reported on Wikipedia (accessed 2026-12-07). Web search and the official e-ticketing portal were **not reachable** from this environment, so operational rules in §6 are unverified.
- No application code written. No dependencies introduced. No architecture or business rule approved or changed by this document.
