import mongoose from "mongoose";
import { config } from "../config.js";

let connection: typeof mongoose | null = null;

export async function connectToDatabase(): Promise<typeof mongoose> {
  if (connection) return connection;
  if (!config.mongoUri) {
    throw new Error("Missing MONGODB_URI. Copy .env.example to .env and fill it in.");
  }
  connection = await mongoose.connect(config.mongoUri);
  return connection;
}

export async function disconnectFromDatabase(): Promise<void> {
  if (!connection) return;
  await connection.disconnect();
  connection = null;
}
