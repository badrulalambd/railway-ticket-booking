import { MongoClient } from "mongodb";
import "dotenv/config";

// MONGODB_URI (full connection string) wins when set — used by the test
// suite (in-memory MongoDB) and anyone with a plain Atlas URI. Otherwise the
// original DB_USERNAME/DB_PASSWORD construction below is used, unchanged.
const uri =
  process.env.MONGODB_URI ||
  `mongodb://${process.env.DB_USERNAME}:${process.env.DB_PASSWORD}@ac-n9vqlya-shard-00-00.d1i0h77.mongodb.net:27017,ac-n9vqlya-shard-00-01.d1i0h77.mongodb.net:27017,ac-n9vqlya-shard-00-02.d1i0h77.mongodb.net:27017/?ssl=true&replicaSet=atlas-7upjpt-shard-0&authSource=admin`;

export const client = new MongoClient(uri);

export async function connectToMongoDB() {
  try {
    await client.connect();
    console.log("You successfully connected to MongoDB!");
    return client;
  } catch (err) {
    console.dir(err);
  }
}

export const db = client.db("railwayDB");

// Call this only when your application terminates
export async function disconnectFromMongoDB() {
  await client.close();
}
