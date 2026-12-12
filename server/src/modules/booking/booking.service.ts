import type { SessionUser } from "../auth/auth.service.js";
// The result union lives with the first module that needed it until the
// shared module (docs/03 §2.2 B9) exists — a type-only import, so there
// is no runtime coupling between the two modules.
import type { ServiceResult } from "../auth/auth.service.js";
import {
  BOOKING_STATES,
  listBookings,
  type BookingDoc,
  type BookingState,
} from "./booking.model.js";

/**
 * LAYER: SERVICE — booking read rules for the dashboards.
 *
 * Two entry points, both behind middleware (never called unauthenticated):
 *  - listOwnBookings: a passenger's own bookings (`GET /api/v1/bookings`).
 *  - listAllBookings: every booking, for the admin dashboard — reached
 *    only through the admin module (AM-1: modules communicate by
 *    importing service functions).
 *
 * Business writes (hold/confirm/…) are NOT in this stage; this service
 * only reads the collection the booking stage will populate.
 */

/** Query parameters accepted by both list endpoints (docs/04 §2.8/§2.9). */
export interface ListBookingsQuery {
  state?: unknown;
  page?: unknown;
  limit?: unknown;
  trainRunId?: unknown;
}

export interface ListBookingsParams {
  state?: BookingState;
  trainRunId?: string;
  page: number;
  limit: number;
}

/** `{ data, meta }` envelope pieces (docs/04 line 124). */
export interface PageMeta {
  page: number;
  limit: number;
  total: number;
}

export interface BookingListItem {
  id: string;
  pnr: string | null;
  state: BookingState;
  journeyDate: string;
  /**
   * The run reference. docs/04 shows a resolved `train`; the join to the
   * catalog arrives with the booking stage (docs/03 B4/B2), so until then
   * the run id is the only train reference a booking row has.
   */
  train: string;
  seats: string[];
  fareTotalMinor: number;
  holdExpiresAt: string | null;
  createdAt: string;
}

export interface ListBookingsResult {
  items: BookingListItem[];
  meta: PageMeta;
}

const DEFAULT_LIMIT = 20;
const MAX_LIMIT = 100;

/** ISO string for a date field, tolerant of string-stored dates. */
function toIso(value: Date | string | undefined | null): string | null {
  if (!value) return null;
  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

/**
 * Validate the shared list query. Invalid input is a 400 (INVALID_QUERY),
 * never a silent default — a typo like `?state=CONFIRMD` must not look
 * like "no bookings".
 */
function parseQuery(raw: ListBookingsQuery): ServiceResult<ListBookingsParams> {
  const params: ListBookingsParams = { page: 1, limit: DEFAULT_LIMIT };

  if (raw.state !== undefined && raw.state !== "") {
    if (!BOOKING_STATES.includes(raw.state as BookingState)) {
      return {
        ok: false,
        code: "INVALID_QUERY",
        message: `state must be one of: ${BOOKING_STATES.join(", ")}`,
      };
    }
    params.state = raw.state as BookingState;
  }

  if (raw.trainRunId !== undefined && raw.trainRunId !== "") {
    if (typeof raw.trainRunId !== "string") {
      return {
        ok: false,
        code: "INVALID_QUERY",
        message: "trainRunId must be a string",
      };
    }
    params.trainRunId = raw.trainRunId;
  }

  if (raw.page !== undefined && raw.page !== "") {
    const page = Number(raw.page);
    if (!Number.isInteger(page) || page < 1) {
      return {
        ok: false,
        code: "INVALID_QUERY",
        message: "page must be a positive integer",
      };
    }
    params.page = page;
  }

  if (raw.limit !== undefined && raw.limit !== "") {
    const limit = Number(raw.limit);
    if (!Number.isInteger(limit) || limit < 1 || limit > MAX_LIMIT) {
      return {
        ok: false,
        code: "INVALID_QUERY",
        message: `limit must be an integer between 1 and ${MAX_LIMIT}`,
      };
    }
    params.limit = limit;
  }

  return { ok: true, data: params };
}

function toItem(doc: BookingDoc): BookingListItem {
  return {
    id: doc._id.toString(),
    pnr: doc.pnr ?? null,
    state: doc.state,
    journeyDate: toIso(doc.journeyDate) ?? "",
    train: doc.trainRunId,
    seats: (doc.seatRefs ?? []).map((seat) => seat.seatLabel),
    fareTotalMinor: doc.fareTotalMinor,
    holdExpiresAt: toIso(doc.holdExpiresAt),
    createdAt: toIso(doc.createdAt) ?? "",
  };
}

/** Own bookings only — the session user is the filter, not a query param. */
const listOwnBookings = async (
  user: SessionUser,
  raw: ListBookingsQuery,
): Promise<ServiceResult<ListBookingsResult>> => {
  const parsed = parseQuery(raw);
  if (!parsed.ok) return parsed;

  const page = await listBookings({ ...parsed.data, userId: user.id });
  return {
    ok: true,
    data: {
      items: page.items.map(toItem),
      meta: {
        page: parsed.data.page,
        limit: parsed.data.limit,
        total: page.total,
      },
    },
  };
};

/** Every booking, across all users (admin dashboard only). */
const listAllBookings = async (
  raw: ListBookingsQuery,
): Promise<ServiceResult<ListBookingsResult>> => {
  const parsed = parseQuery(raw);
  if (!parsed.ok) return parsed;

  const page = await listBookings(parsed.data);
  return {
    ok: true,
    data: {
      items: page.items.map(toItem),
      meta: {
        page: parsed.data.page,
        limit: parsed.data.limit,
        total: page.total,
      },
    },
  };
};

export default {
  listOwnBookings,
  listAllBookings,
};
