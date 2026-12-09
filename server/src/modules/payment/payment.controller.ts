import type { Request, Response } from "express";
import paymentService from "./payment.service.js";



const getAllPayments = async (req: Request, res: Response) => {
    const payments = await paymentService.loadAllPayments();
    res.send({ data: payments });
}

export default {
    getAllPayments
};