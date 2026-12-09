import app from "./app.js";
import { connectToMongoDB } from "./config/db.js";

app.listen(4000, () => {
    connectToMongoDB();
});