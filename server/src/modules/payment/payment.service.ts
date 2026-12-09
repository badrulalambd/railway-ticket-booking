import { paymentsCollection } from "./payment.model.js";

const loadAllPayments = async () => {
    const cursor = paymentsCollection.find({});
    const results = await cursor.toArray();
    return results; 
}

export default {
    loadAllPayments
};