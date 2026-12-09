import { db } from "../../config/db.js";


export interface IPayment {
  _id: string;
  bookingId: string;
  userId: string;
  amount: number;
  currency: string;
  paymentMethod: "SSLCommerz" | "Cash";
  transactionId: string;
  paymentStatus: "pending" | "paid" | "failed";
  paidAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export const paymentsCollection = db.collection<IPayment>("payments");