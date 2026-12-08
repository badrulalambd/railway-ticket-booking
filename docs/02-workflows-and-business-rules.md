# 02 — MVP Workflows & Business Rules

| Field | Value |
| --- | --- |
| Status | **Draft — awaiting approval** |
| Stage | Workflow & business-rule design (no code) |
| Author | Product + Backend Engineering |
| Date | 2026-12-07 |
| Predecessors | `docs/01-project-discovery.md`, `docs/01-requirements.md` |
| Rule | Every rule below is prefixed by ID so it can be approved, rejected or amended individually. **Nothing here is approved by being written.** Values that would normally be policy are marked 🟡 *proposal*. |

**Scope reminder (unchanged):** cancellation, refunds and waitlists are **excluded** (requirements X-1, X-2, X-3). This document defines no rule for them.

---

## 1. Domain Model (conceptual)

Entities and how they relate. Names are design-level; no schema is fixed yet.

```
Station ─< TrainRunSchedule (train + date + per-station timings)
Train ──< Coach ──< Seat (seat map is per train-run)
Fare (class × station-pair/distance band)
User (passenger) ─< Booking ─< BookingPassenger (one per seat)
Payment (0..1 per booking attempt)
Ticket (exactly 0..1 per booking, only when CONFIRMED)
VerificationLog (append-only)
AuditLog (append-only)
```

Key constraints (invariants, expanded from requirements §7):

| ID | Invariant |
| --- | --- |
| I-1 | A seat is allocated to at most one `CONFIRMED` booking per train-run |
| I-2 | `CONFIRMED` ⇔ exactly one `SUCCEEDED` payment exists for the booking |
| I-3 | Every `SUCCEEDED` payment resolves to `CONFIRMED` or a recorded exception |
| I-4 | Expired/abandoned holds release seats exactly once |
| I-5 | Verification is strictly read-only |

Money is always an **integer count of poisha (BDT minor units)** — never a float (A-23).
All timestamps are stored **UTC**; the journey date is a calendar date interpreted in **Asia/Dhaka** (A-16).

---

## 2. Booking Status Machine

### 2.1 Status definitions

| Status | Meaning | Seats held? | Ticket exists? |
| --- | --- | --- | --- |
| `HELD` | Seats reserved for this booking; TTL running; details not yet complete or not yet sent to payment | Yes | No |
| `AWAITING_PAYMENT` | User handed to the payment provider; waiting for a definitive result | Yes | No |
| `CONFIRMED` | Payment succeeded; ticket issued | Yes (permanent) | **Yes** |
| `PAYMENT_FAILED` | Provider returned a definitive failure | **No — released** | No |
| `EXPIRED` | Hold TTL elapsed before a successful payment | **No — released** | No |
| `ABANDONED` | User left the flow / returned without result and TTL elapsed | **No — released** | No |
| *(terminal)* | `CONFIRMED`, `PAYMENT_FAILED`, `EXPIRED`, `ABANDONED` are terminal in the MVP — **no transition out of any of them** | | |

> **Design decision (proposal):** no `DRAFT` status — a booking row is only created when seats are actually held. This removes a class of orphan-record edge cases (EC-11).
> No cancellation-related statuses exist by design (X-1), not by omission.

### 2.2 Transitions

| # | From | To | Trigger | Actor | Seats |
| --- | --- | --- | --- | --- | --- |
| T-1 | *(none)* | `HELD` | Seats selected and hold committed atomically | Passenger | Acquired |
| T-2 | `HELD` | `AWAITING_PAYMENT` | Passenger confirms details and proceeds to pay | Passenger | Held |
| T-3 | `AWAITING_PAYMENT` | `CONFIRMED` | Idempotent `payment.succeeded` webhook (or verified synchronous result) | System | Kept |
| T-4 | `AWAITING_PAYMENT` | `PAYMENT_FAILED` | Definitive `payment.failed` webhook | System | Released |
| T-5 | `HELD` | `EXPIRED` | TTL elapsed (scheduled job or lazy check) | System | Released |
| T-6 | `AWAITING_PAYMENT` | `EXPIRED` | TTL elapsed while still at provider | System | Released |
| T-7 | `HELD` | `ABANDONED` | User explicitly abandons, or navigates away and TTL elapses | Passenger | Released |
| T-8 | `AWAITING_PAYMENT` | `ABANDONED` | No provider result and TTL elapsed (distinguished from T-6 only in logs) | System | Released |

**Rules**

- **BR-1** Only the transitions in §2.2 are legal. Any other attempted transition is rejected, logged with actor and reason, and leaves state unchanged (AC-10).
- **BR-2** Seat release happens exactly once per non-`CONFIRMED` ending — implemented as an idempotent release, guarded by the prior status (I-4).
- **BR-3** Transition to `CONFIRMED` requires a `SUCCEEDED` payment (I-2). There is no manual "mark as confirmed" path for anyone, Admin included.
- **BR-4** State changes carry: timestamp (UTC), actor type (`passenger` / `system` / `job`), trigger reference (webhook id, job id).
- **BR-5** Terminal statuses never change in the MVP. Admin may *annotate* a booking (comment), never transition it.

### 2.3 Hold TTL

- **BR-6** 🟡 Hold TTL = **10 minutes** from T-1 (A-19, proposal — not approved).
- **BR-7** TTL is enforced server-side from the hold timestamp; client clocks are ignored (requirements R-8/A-19).
- **BR-8** When a user proceeds to payment at T−59s, the TTL is **not** extended; instead the booking moves to `AWAITING_PAYMENT` and gets a **payment grace window** 🟡 = TTL + 5 minutes (A-32, proposal) during which a late success webhook may still confirm the booking. After that the webhook is recorded as an exception (EC-4), not applied silently.

---

## 3. Payment Status Machine

### 3.1 Definitions

| Status | Meaning |
| --- | --- |
| `INITIATED` | Payment record created; no request sent to provider yet |
| `PENDING` | Request sent; awaiting provider result/callback |
| `SUCCEEDED` | Provider confirmed capture — **irreversible in MVP** |
| `FAILED` | Provider confirmed failure (declined, insufficient funds, cancelled by user) |
| `EXPIRED` | No definitive result before the payment grace window ended |

### 3.2 Transitions

| # | From | To | Trigger |
| --- | --- | --- | --- |
| P-1 | *(none)* | `INITIATED` | Booking reaches T-2 |
| P-2 | `INITIATED` | `PENDING` | Intent created / redirect issued |
| P-3 | `PENDING` | `SUCCEEDED` | Signed webhook or verified synchronous response |
| P-4 | `PENDING` | `FAILED` | Signed failure callback |
| P-5 | `PENDING` | `EXPIRED` | Grace window elapsed with no result |
| P-6 | `INITIATED` | `FAILED` | Provider rejected the intent (network/validation) |

**Rules**

- **BR-9** Every payment carries an **idempotency key** = `bookingId + attemptNo`. Repeat confirm requests and duplicate webhooks are absorbed: same key → same stored outcome, no second charge, no second ticket (AC-6).
- **BR-10** Webhooks are signature-verified, timestamp-checked (replay window 🟡 = 5 minutes, A-33) and processed at-most-once per event id.
- **BR-11** Payment rows are **append-only**: status history is a log, not an overwrite (NA-5/FR-5.5).
- **BR-12** Booking-confirmation (T-3) and payment-marking (P-3) happen in **one database transaction**; if the process dies in between, the reconciliation job (BR-13) repairs it. The webhook handler is at-least-once → exactly-once effect.
- **BR-13** A reconciliation job runs 🟡 every 15 minutes and reconciles: payments `SUCCEEDED` vs bookings not `CONFIRMED`, and bookings `CONFIRMED` vs payments not `SUCCEEDED`. First case → auto-fix (issue ticket); second case → **should never occur**; if it does, it is written to an `exception` list visible to Admin and alerts (I-2, I-3, AC-7).
- **BR-14** The payable amount shown to the passenger is computed **server-side** from the fare table and sent to the provider; the provider's returned amount must match or the callback is rejected as a mismatch exception.
- **BR-15** No refunds exist. Payment status `REFUNDED` does not exist in the MVP. (X-1/X-2)

---

## 4. Workflows

### W-1 — Registration and login

```
[Enter mobile] → [Request OTP] → [Enter OTP] → [Account created / logged in]
                                ↘ resend (rate-limited)      ↘ lockout after N failures
```

1. Passenger enters mobile number → OTP requested (guests may still search — FR-1.1).
2. OTP verified → session issued; first successful OTP creates the account.
3. Returning user with a verified number → logged in directly.

**Business rules**

- **BR-16** 🟡 Mobile number format: `01XXXXXXXXX` — 11 digits, leading `01`, third digit `3–9` (BD operator ranges). Stored in normalized form (A-34, proposal — validation rule needs confirmation).
- **BR-17** 🟡 OTP: 6 digits, valid 🟡 3 minutes, max 🟡 5 attempts per code, then the code is invalidated.
- **BR-18** 🟡 OTP request rate limits: 🟡 3/hour per number, 🟡 10/hour per IP; exceeding returns a generic error (no existence leak) and is logged (FR-1.4).
- **BR-19** Sessions expire 🟡 after 30 minutes idle (passenger) — server-side invalidation on logout (FR-1.5).
- **BR-20** One account per mobile number. No email/password required in MVP (A-6).
- **BR-21** Failed OTP attempts and lockouts are logged without storing the OTP value itself.

*Status: BR-16…BR-21 are 🟡 proposals until the stakeholder approves numeric values.*

### W-2 — Train search (origin, destination, date)

```
[Origin ✕ Destination + Date + Passengers] → validate → [Train results]
```

1. Inputs validated (VR-1…VR-5) before any query.
2. System resolves: trains whose schedule for that date calls at **both** stations with `origin arrival < destination departure`.
3. Results list per train: number, name, dep/arr times, duration, classes, fare, availability status.

**Business rules**

- **BR-22** Origin ≠ destination, both must be `ACTIVE` stations (VR-2).
- **BR-23** Journey date must be ≥ today (Asia/Dhaka) and ≤ today + booking window (A-1 / Q-5, **window not decided** — MVP must not hard-code a number before Q-5 is answered; treat as configurable).
- **BR-24** Availability status vocabulary (fixed, FR-2.3): `AVAILABLE` (≥1 free seat in that class) · `FULL` (0 free seats) · `NOT_OPERATING` (no run that day) · `CANCELLED_RUN` (admin suspended the run).
- **BR-25** Availability counts are computed from **authoritative allocation records**, not from caches. A cache may exist with TTL ≤ 30 s (NA-20) but the hold path always re-checks atomically (BR-30).
- **BR-26** Search never exposes other passengers' data; counts only.
- **BR-27** A suspended run is not hidden from search — it is shown as `CANCELLED_RUN` so users who were told about the train can see its state (ties to A-10).

### W-3 — Schedule & seat availability display

- **BR-28** Seat map is rendered per coach of the selected class for that train-run: each seat is `FREE` or `OCCUPIED` (held or confirmed). Held seats show as occupied to other users (BR-30 makes this exact, not approximate).
- **BR-29** Seats are identified by `(trainRunId, coachId, seatLabel)`; the same label in a different coach is a different seat.
- **BR-30** The hold operation is an **atomic conditional insert**: "create allocation for seat S only if no live allocation exists for S". It either wins or loses — no read-then-write (NA-4, AC-2, AC-11).
- **BR-31** Displayed availability may lag by ≤ 30 s (NA-20); the authoritative check happens at hold time. If a user picks a seat that was taken meanwhile, they receive a clear "seat just taken, please choose another" state — never a silent failure.
- **BR-32** Train schedules are entered by Admin (W-8). Timings displayed are those of the selected run date, not a generic weekly pattern.

### W-4 — Seat selection and temporary hold

```
[Seat map] → pick seats → (anonymous? → login) → [HOLD committed, TTL starts] → countdown shown
```

1. User selects one or more free seats (or "auto-allocate").
2. Authentication is required before the hold is committed (BR-34).
3. Hold commits atomically (BR-30); TTL starts at commit time.

**Business rules**

- **BR-33** Seats per booking: 🟡 minimum 1; maximum = **number of seats in a single coach** (technical bound). **Per-account/per-day caps are excluded by decision (X-4)** — see Accepted-1.
- **BR-34** An unauthenticated user reaching seat selection is redirected to login; the hold is created **only after** authentication, and the TTL starts then (so login time does not consume the hold).
- **BR-35** The TTL countdown shown is advisory; the server value governs (BR-7).
- **BR-36** On expiry, seats release exactly once (BR-2) and the user sees a clear "hold expired, search again" state.
- **BR-37** Re-selecting after expiry creates a **new** booking attempt (new idempotency attempt number); the old one stays terminal at `EXPIRED`.
- **BR-38** Auto-allocation picks arbitrary free seats in the requested class; it never splits a group across coaches in MVP (proposal 🟡 A-35 — group-allocation preference not decided).
- **BR-39** A booking may not mix classes or trains (A-24).

### W-5 — Passenger information

1. For each held seat: passenger details are entered (FR-4).
2. Validation runs per field (§6); errors block progression — no partial submission.
3. Details are editable until the user proceeds to payment; after T-2 they are frozen for that attempt (name changes are excluded, X-7).

**Business rules**

- **BR-40** Passenger count in details **must equal** seat count in the hold (FR-4.4).
- **BR-41** Contact mobile for the booking defaults to the account's mobile; a different contact number is allowed (proposal 🟡).
- **BR-42** The person paying need not be a passenger (booking on behalf of others) — but at least one passenger detail is required (A-24 keeps it one train/class).
- **BR-43** PII never appears in application logs (NA-11); PII is shown to Operator only in the form required for verification (FR-10.3).
- **BR-44** Passenger details are stored encrypted at rest where supported; retrieval by another account is impossible (AC-8).

### W-6 — Payment and booking confirmation

```
[Review: fare breakdown] → [Pay] → provider page → [webhook] → CONFIRMED → ticket
```

1. Review screen shows: train, date, seats, passenger names, **total payable (server-computed)**, service-fee line if any (A-7 — fee amount undecided).
2. Passenger confirms → payment `INITIATED → PENDING`, booking `AWAITING_PAYMENT`, redirect to provider.
3. Result arrives by signed webhook (preferred) or verified synchronous return.
4. Success → transaction commits: payment `SUCCEEDED`, booking `CONFIRMED`, ticket issued (W-7).

**Business rules**

- **BR-45** A booking can only reach payment if every detail is valid and the hold has not expired — re-validated at T-2 (VR-14).
- **BR-46** Payment amount must equal server-computed amount (BR-14). Mismatch → reject, log exception, no state change.
- **BR-47** Success processing is idempotent end-to-end (BR-9): double-click, double webhook, and webhook+sync-return together still yield exactly one charge and one ticket (AC-6).
- **BR-48** If the passenger closes the browser after paying, the webhook alone completes the booking; the ticket is visible in booking history (AC-4, FR-7.4).
- **BR-49** If the webhook never arrives, the reconciliation job resolves it within one cycle (BR-13, AC-7).
- **BR-50** A success arriving **after** the payment grace window: recorded as an exception (not silently confirmed, not silently discarded) and surfaced to Admin — see EC-4. **No automatic refund exists**, so exceptions here are financially material → this is exactly why Q-4 (disclosure) matters.
- **BR-51** Payment failure never destroys the entered data: the user may retry payment on the same `HELD`/`AWAITING_PAYMENT` booking while TTL permits; each retry is a new `attemptNo` (BR-9).
- **BR-52** No booking is ever confirmed without a successful payment event — no "pay at counter", no admin override (A-4, BR-3).

### W-7 — Digital ticket generation

- **BR-53** A ticket is **derived**, never independent: `Ticket = f(confirmed booking)`. Re-deriving it is idempotent → exactly one ticket per booking (FR-6.5).
- **BR-54** Ticket contents (fixed): PNR, train number + name, journey date, origin/destination, boarding/alighting, coach + seat, class, departure/arrival times, passenger names, fare paid, QR payload, issue timestamp.
- **BR-55** PNR: unique, 🟡 8 characters from an unambiguous alphabet (no `0/O/1/I`), collision-checked against existing tickets (A-36, proposal).
- **BR-56** QR payload = a compact, versioned, **signed** representation of `{pnr, runId, seatRef, passengerNameHash, journeyDate}`. Signing key is server-side only; the payload contains no secrets, no payment data, and no full PII (NA-7).
- **BR-57** Verification always re-validates against the server record — a self-consistent but unknown payload is `INVALID`/`NOT_FOUND`, never trusted from the QR alone.
- **BR-58** Delivery: on-screen always (guaranteed); print/download view; SMS/email are best-effort and their failure never invalidates or blocks the ticket (FR-6.6, R-6).
- **BR-59** The ticket view is reachable only by the owning passenger or Admin (read) — and by Operator **only** through the verification endpoint.

### W-8 — Admin: train and schedule management

```
[Stations] [Trains] [Schedule runs] [Coach/seat maps] [Fares] → publish → searchable
```

1. Admin maintains reference data (FR-8.1–8.5) — all Admin-only (fare edit confirmed by stakeholder; Operator read-only).
2. A schedule run becomes searchable only once station timings, coach composition and fare coverage exist (**publish completeness check**).

**Business rules**

- **BR-60** A train-run cannot be published without: ≥2 stations with strictly increasing times, ≥1 coach with a seat map, and a fare covering every class offered on every station-pair served (VR-17).
- **BR-61** **Editing a run with existing bookings:**
  - Timing edits → allowed; affected passengers are *notified* (A-10).
  - Removing a station or shrinking a coach / deleting a seat map → **blocked while any live allocation exists** on the affected seats. This protects I-1 and prevents silent orphaning of sold seats (EC-9).
  - Changing fare values → applies only to **new** bookings; confirmed bookings keep the fare they paid (proposal 🟡 A-37).
- **BR-62** Suspending a run: allowed by Admin; new bookings blocked immediately, existing confirmed bookings remain `CONFIRMED` with valid tickets and are **notified only** (X-9, Q-3 — financial handling explicitly out of scope, awaiting your acceptance of that).
- **BR-63** Deleting is **never** physical for trains/runs: soft status `INACTIVE`/`SUSPENDED` only, so history stays explainable.
- **BR-64** Every Admin write is recorded in the append-only audit log: actor, action, target, before/after, timestamp (FR-8.8, NA-8).
- **BR-65** Operator accounts are created by Admin (Q-11 default proposal 🟡) and can be disabled instantly; disabling invalidates their active sessions.

### W-9 — Staff (Operator) ticket verification

```
[Operator login] → [Scan QR or enter PNR + name] → server check → result card → logged
```

1. Operator selects their checking context 🟡 (train/run they are working) — **A-30, undecided (Q-10)**.
2. Presents QR → scan, or manual PNR + passenger name.
3. Server validates: signature, record exists, booking `CONFIRMED`, journey date/context matches.
4. Result card shows the minimal fields (FR-10.3) + outcome; attempt logged (FR-10.5).

**Business rules**

- **BR-66** Result vocabulary (fixed): `VALID` · `INVALID` (bad signature/tampered/expired) · `NOT_FOUND` (no such PNR) · `NOT_APPLICABLE` (real ticket, wrong train/date context). **Fail closed** — any error/timeout while checking yields `INVALID`, never `VALID` (FR-10, I-5).
- **BR-67** Verification performs **zero writes** to booking, seat, payment or ticket state (I-5, A-28 ✅ decided). Only `VerificationLog` rows are written.
- **BR-68** A passenger name match, when used as the second factor, is **case-insensitive and whitespace-normalized**, exact on the normalized value — no fuzzy matching in MVP (VR-20).
- **BR-69** Repeat-scan semantics are **undecided (A-29 / Q-9 / X-19)**: MVP logs repeat scans of the same PNR by the same operator within a short window but does **not** treat them as fraud. This is an open question, not an implemented rule.
- **BR-70** Operator cannot view booking lists, payments, or PII beyond the presented ticket; cannot modify anything (§3.3 matrix).
- **BR-71** Verification log: operator identity, PNR, outcome, context, timestamp; retained 🟡 90 days (A-31, proposal).

---

## 5. Validation Rules

Field-level, applied at input *and* re-applied before state transitions (BR-45).

| ID | Field | Rule | Failure message style |
| --- | --- | --- | --- |
| VR-1 | Origin/destination | Required; must exist in reference data and be `ACTIVE` | "Select a station" |
| VR-2 | Origin vs destination | Must differ | "Origin and destination must differ" |
| VR-3 | Journey date | Required; ≥ today in Asia/Dhaka; ≤ today + booking window (BR-23) | "Date outside booking window" |
| VR-4 | Passengers count | Integer 1..max-per-booking (BR-33) | Explicit bound in message |
| VR-5 | Search inputs | No free-text station names; only reference IDs | — |
| VR-6 | Passenger full name | Required, 🟡 2–100 chars, letters/spaces/`./-` and Bangla script permitted; no digits-only | "Enter a valid name" |
| VR-7 | DOB **or** age | Required; if age: integer 0–120; if DOB: valid date, not in future, ≤ today−0y | "Enter a valid date of birth" |
| VR-8 | Gender | Required, fixed enum 🟡 `{MALE, FEMALE, OTHER}` — **enum to confirm (A-38)** | — |
| VR-9 | Passenger mobile | Same format as VR-13 pattern, optional if account mobile used | — |
| VR-10 | NID | Optional; if present 🟡 10–17 digits, validated only for format, never verified (A-22) | — |
| VR-11 | Passenger count vs seats | Must equal hold seat count (BR-40) | "Details don't match selected seats" |
| VR-12 | Seat selection | Every seat must be `FREE` at hold time (atomic check, BR-30) | "Seat just taken" |
| VR-13 | Mobile number (account) | `^01[3-9]\d{8}$` (BR-16, 🟡 to confirm) | "Enter a valid mobile number" |
| VR-14 | OTP | 6 digits; matches unexpired, unattempted-out code (BR-17) | "Invalid or expired code" |
| VR-15 | Amounts | All money inputs/outputs integer minor units > 0; totals recomputed server-side | — |
| VR-16 | Fare lookup | A fare must exist for (origin, destination, class) before payment | "Fare unavailable — contact support" |
| VR-17 | Schedule publish | Times strictly increasing; ≥2 stations; seat map defined; fares complete (BR-60) | "Cannot publish: incomplete data" |
| VR-18 | PNR input (verify) | Format matches PNR charset; case-normalized | "Invalid PNR format" |
| VR-19 | QR payload | Signature valid, version supported, not malformed | → `INVALID` |
| VR-20 | Verification name match | Normalized (trim, collapse spaces, casefold) equality only (BR-68) | → `NOT_APPLICABLE`/`INVALID` per context |

---

## 6. Edge Cases

| # | Scenario | Expected behaviour |
| --- | --- | --- |
| EC-1 | **Two users, last seat, simultaneously** | Exactly one hold wins (BR-30, AC-11); loser gets "seat just taken" — never an oversell |
| EC-2 | **Double-click "Confirm & Pay"** | Second request is a no-op on the same idempotency key (BR-9) |
| EC-3 | **Webhook delivered twice / out of order** | First definitive event wins; later duplicates ignored; out-of-order impossible for same status because transitions are guarded (BR-1, BR-10) |
| EC-4 | **Payment succeeds after the grace window** | Booking is *not* silently confirmed: exception row + Admin alert + user-facing "payment received, resolving" state. Financial resolution (refund) **does not exist** in MVP → flagged as material risk tied to Q-4 |
| EC-5 | **Hold expires while user is on the provider page** | `EXPIRED` (T-6); a later success follows EC-4; a later failure changes nothing |
| EC-6 | **User closes browser after paying, before seeing ticket** | Webhook completes booking; ticket in booking history (BR-48) |
| EC-7 | **Run suspended while bookings exist** | New bookings blocked; existing stay `CONFIRMED` and get notified; no status change, no refund (BR-62, X-9, Q-3) |
| EC-8 | **Run suspended during a hold** | Hold can no longer be paid: payment entry blocked with a clear message; hold expires normally (release once, BR-2) |
| EC-9 | **Admin tries to remove a coach/seat with live allocations** | Blocked with a list of affected seats (BR-61) |
| EC-10 | **Admin changes fare** | New bookings use the new fare; `CONFIRMED` bookings unchanged (A-37 proposal) |
| EC-11 | **No booking row is ever created without a hold** | Removes orphan `DRAFT` records (design decision §2.1) |
| EC-12 | **Journey date crosses midnight in Asia/Dhaka while user is booking** | Validation uses server-side Dhaka date at each check; a booking started before midnight may expire after — acceptable, user is re-prompted (BR-23, NA-15) |
| EC-13 | **Same station selected twice, or station deactivated after search** | VR-2 at validation; deactivated station fails the re-check before payment |
| EC-14 | **PNR collision at generation** | Retry with a new value (BR-55); never overwrite |
| EC-15 | **Tampered/unknown QR presented** | `INVALID`/`NOT_FOUND`, fail closed, logged (BR-66) |
| EC-16 | **Operator offline / server timeout during check** | Result is `INVALID` (fail closed) with an explicit "could not verify — retry" indicator; **offline caching excluded (X-17)** so a true offline state simply cannot complete verification |
| EC-17 | **SMS/email delivery fails after ticket issue** | Logged, retried 🟡 with backoff; ticket remains valid on-screen (BR-58) |
| EC-18 | **Payment provider returns amount ≠ expected** | Rejected as mismatch exception; no state change (BR-46) |
| EC-19 | **Reconciliation finds `CONFIRMED` without `SUCCEEDED`** | Should be impossible (BR-12); if found → exception + alert, no auto-heal of money side |
| EC-20 | **Search cache stale vs. actual hold** | Cache may mislead the UI but hold re-checks atomically (BR-25/BR-31) |
| EC-21 | **User retries payment after `FAILED` while TTL still running** | Allowed: new attempt, same booking, still exactly one eventual `SUCCEEDED` (BR-51) |
| EC-22 | **100% of a train's seats held then all expire** | All seats released exactly once; inventory returns to baseline; no leaks (I-4) |

---

## 7. Simplification: Seat Occupancy Is Whole-Schedule

> **Declared simplification — approved wording requested**

**Rule SM-1:** *In this MVP, once a seat is allocated for any journey segment of a train-run, that seat is marked unavailable for the **entire schedule of that train-run**.*

**What this means concretely**

- A passenger booking Dhaka→Chattogram on seat 12A makes 12A `OCCUPIED` for the run — including Chattogram→Cumilla and Dhaka→Cumilla portions, and including time before boarding and after alighting.
- Availability for *any* segment of that run counts only seats never allocated anywhere.
- Search for a partial segment therefore shows fewer (possibly zero) seats than a real railway would offer.

**Why (rationale)**

1. It makes invariant **I-1** trivially true with a single uniqueness constraint `(trainRunId, seatLabel)` — no interval-overlap logic, no overlap-detection bugs, the single highest-risk area of railway booking systems (R-1/NA-4) reduced to one constraint.
2. It removes the need to decide seat-turnover rules (cleaning, crew, turnaround time) between segments.
3. It keeps allocation O(1) and atomic, which is what AC-11 needs.

**Consequences and accepted costs**

| # | Consequence |
| --- | --- |
| SM-C1 | **Lower effective capacity / lost revenue**: seats that a real system could sell twice on one run are unsellable. Impact grows with train length × stop count. |
| SM-C2 | Short-haul and long-haul passengers compete for the same single allocation — a 2-stop passenger can be blocked by a full-route passenger (and vice versa). |
| SM-C3 | Availability for short segments is **under-reported**, which users may perceive as "the train is sold out" when only one coach's full-route seats are gone. |
| SM-C4 | No risk of the opposite error (double-selling a seat across segments) — the simplification is **conservative**: it can lose a sale, but can never seat two people in one seat. |

**Explicitly not doing (post-MVP path, documented now)**

- Segment-based allocation: a `SeatAllocation(seat, boardStop, alightStop)` table with conflict rule `intervals must not overlap`, plus turnover buffers between segments.
- Any change to SM-1 **requires an architecture amendment** — it changes the core uniqueness constraint. This is recorded so nobody later thinks it was an oversight.

**Status:** SM-1 is a deliberate, documented MVP simplification presented for your **approval**. It conflicts with real railway practice where a seat is sellable per segment (assumption A-39, unvalidated) — confirm we accept SM-C1…SM-C3 for the MVP.

---

## 8. Exclusions Reconfirmed (no hidden logic)

No rule in this document implements: cancellation, refund, rebooking, waitlist/RAC, ticket-count caps, quota pools, seat swap/name change, multi-leg through-tickets, dynamic pricing, counter channel, offline verification, anti-clone one-time-scan enforcement. Each remains an explicit exclusion (requirements X-1…X-19) with its accepted risk.

---

## 9. Assumptions Added by This Document

| ID | Item | Status |
| --- | --- | --- |
| A-32 | Payment grace window = TTL + 5 min | 🟡 proposal |
| A-33 | Webhook replay window = 5 minutes | 🟡 proposal |
| A-34 | BD mobile format `^01[3-9]\d{8}$` | 🟡 proposal → confirm |
| A-35 | Auto-allocation keeps a group in one coach | 🟡 proposal (not decided) |
| A-36 | PNR: 8 chars, unambiguous alphabet | 🟡 proposal |
| A-37 | Fare changes apply to new bookings only | 🟡 proposal |
| A-38 | Gender enum `{MALE, FEMALE, OTHER}` | 🟡 proposal → confirm |
| A-39 | Real BR practice sells seats per segment — **conflicts with SM-1** | ⚠️ unvalidated, SM-1 requires explicit approval |
| A-40 | OTP numeric 6 digits / 3 min / 5 attempts; rate limits 3-per-number, 10-per-IP per hour | 🟡 proposal |
| A-41 | Passenger session idle timeout 30 min; Operator shorter 🟡 15 min | 🟡 proposal |

Carried over unchanged: A-1 … A-31 (see `01-requirements.md` §9).

---

## 10. Open Questions Blocking Build (superset of requirements §9.3)

| ID | Question | Blocks |
| --- | --- | --- |
| Q-5 | Advance-booking window value (configurable?) | BR-23 |
| Q-1 | Payment provider + sandbox credentials | W-6, BR-9…BR-14 |
| Q-9 | One-time-scan vs re-checkable ticket; cloned-QR detection | BR-69, FR-10.8 |
| Q-10 | Operator checking context (wrong-train warning) | BR-66, A-30 |
| Q-11 | Operator account provisioning model | BR-65 |
| Q-12 | **Approve/reject SM-1 (whole-schedule seat lock)** | Core allocation design |
| Q-13 | Approve the 🟡 numeric proposals: TTL 10 min, grace +5 min, OTP limits, session timeouts, PNR format, replay window | BR-6, BR-8, BR-17…BR-19, BR-55, BR-10, A-41 |

---

## 11. Verification

- Created **`docs/02-workflows-and-business-rules.md`** (this file); confirmed on disk after write.
- Referenced predecessors unchanged: `01-project-discovery.md`, `01-requirements.md`. No earlier approved content contradicted — SM-1 is **added**, not replacing an existing rule, and is explicitly submitted for approval rather than adopted silently.
- No code written; no dependencies introduced; no schema or API fixed.
- Counts in this file: **71 business rules (BR-1…BR-71)**, **20 validation rules (VR-1…VR-20)**, **22 edge cases (EC-1…EC-22)**, **1 documented simplification (SM-1)** with 4 consequences, **10 new assumptions (A-32…A-41)**, **2 new open questions (Q-12, Q-13)**.
- **No rule here has been executed or tested.** Every 🟡 numeric value is a proposal pending your approval; nothing is claimed to work.
