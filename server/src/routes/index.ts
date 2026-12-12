import { Router } from "express";
import { trainRouter } from "../modules/train/train.route.js";
import { availablityRouter } from "../modules/availability/availability.route.js";
import { paymentRouter } from "../modules/payment/payment.route.js";
import { authRouter } from "../modules/auth/auth.route.js";
import { bookingRouter } from "../modules/booking/booking.route.js";
import { adminRouter } from "../modules/admin/admin.route.js";

const router = Router();
router.use("/train", trainRouter);
router.use("/payments", paymentRouter);
router.use("/availability", availablityRouter);
router.use("/auth", authRouter);
router.use("/bookings", bookingRouter);
router.use("/admin", adminRouter);

export default router;
