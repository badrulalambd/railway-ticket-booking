import type { ObjectId, Collection, Filter } from "mongodb";
import { db } from "../../config/db.js";

/**
 * LAYER: MODEL — data access for the booking module's collection.
 *
 * `bookings` is owned by THIS module only (docs/03 §2.2 B4, AM-1): every
 * other module (including `admin`) reaches booking data through
 * booking.service.ts, never through `db.collection("bookings")`.
 *
 * The schema mirrors docs/03 §3.3 exactly. No booking row exists in this
 * stage yet (hold/confirm arrive with the booking stage), so the queries
 * below simply return an empty page until then — the API contract and the
 * dashboards are built against the approved shape now.
 */

/** Booking states (docs/02 §2 state machine / openapi.yaml `BookingState`). */
export const BOOKING_STATES = [
  "HELD",
  "AWAITING_PAYMENT",
  "CONFIRMED",
  "PAYMENT_FAILED",
  "EXPIRED",
  "ABANDONED",
] as const;

export type BookingState = (typeof BOOKING_STATES)[number];

/** One entry per seat (docs/03 `seatRefs[]`). */
export interface SeatRef {
  coachId: string;
  seatLabel: string;
}

export interface BookingDoc {
  _id: ObjectId;
  pnr?: string;
  /** The owning user's id (Better Auth user id, string form). */
  userId: string;
  trainRunId: string;
  journeyDate: Date;
  state: BookingState;
  seatRefs: SeatRef[];
  fareTotalMinor: number;
  holdExpiresAt?: Date;
  attemptNo?: number;
  createdAt: Date;
  updatedAt?: Date;
}

const bookings = (): Collection<BookingDoc> => db.collection<BookingDoc>("bookings");

/** A page of results + the total, for `{ data, meta }` responses. */
export interface BookingPage {
  items: BookingDoc[];
  total: number;
}

export interface ListBookingsOptions {
  /** Restrict to one owner (passenger view). */
  userId?: string;
  state?: BookingState;
  trainRunId?: string;
  page: number;
  limit: number;
}

/**
 * Paged booking list, newest first.
 *
 * Uses the docs/03 index IDX (`userId`,`createdAt`) for the passenger
 * view; the admin view (no userId) falls back to a collection scan, which
 * is acceptable at MVP scale and documented rather than hidden.
 */
export async function listBookings(options: ListBookingsOptions): Promise<BookingPage> {
  const filter: Filter<BookingDoc> = {};
  if (options.userId) filter.userId = options.userId;
  if (options.state) filter.state = options.state;
  if (options.trainRunId) filter.trainRunId = options.trainRunId;

  const skip = (options.page - 1) * options.limit;

  const [items, total] = await Promise.all([
    bookings()
      .find(filter)
      .sort({ createdAt: -1, _id: -1 })
      .skip(skip)
      .limit(options.limit)
      .toArray(),
    bookings().countDocuments(filter),
  ]);

  return { items, total };
}
