import authService, { type AdminUserSummary } from "../auth/auth.service.js";
import bookingService, {
  type ListBookingsQuery,
  type ListBookingsResult,
} from "../booking/booking.service.js";
import type { ServiceResult } from "../auth/auth.service.js";

/**
 * LAYER: SERVICE — the admin dashboard's composition layer.
 *
 * Per docs/03 §2.2 (B8 → * read-only) and AM-1, this module never reads
 * another module's collections: it calls the owning services and passes
 * their results through. Authorization happens BEFORE this layer, in
 * middleware (requireAuth + requireRole("admin") on every route), so these
 * functions are only ever reached with an authenticated admin.
 *
 * - listUsers / changeUserRole → auth module (owns `user`)
 * - listBookings               → booking module (owns `bookings`)
 */

const listUsers = async (): Promise<ServiceResult<AdminUserSummary[]>> => {
  return await authService.listAllUsers();
};

const changeUserRole = async (
  targetId: string,
  role: string,
): Promise<ServiceResult<AdminUserSummary>> => {
  return await authService.changeUserRole(targetId, role);
};

const listBookings = async (
  query: ListBookingsQuery,
): Promise<ServiceResult<ListBookingsResult>> => {
  return await bookingService.listAllBookings(query);
};

export default {
  listUsers,
  changeUserRole,
  listBookings,
};
