/**
 * LAYER: MODEL — data access for the admin module.
 *
 * This module deliberately owns NO collection in this stage. docs/03 §2.2
 * (B8) reserves `auditLogs` for it, and audit writes arrive with the
 * audit stage — inventing a collection here would be speculative work.
 *
 * Everything the admin dashboard reads belongs to other modules
 * (`user` → auth, `bookings` → booking), so per AM-1 this module talks to
 * those modules' SERVICES only and never opens their collections. When
 * audit logging lands, its queries live in this file.
 */
export {};
