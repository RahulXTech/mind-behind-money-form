// One MongoDB connection, reused between requests while the process / function stays warm.
// Unique indexes make "one booking per Razorpay order" and "one booking per payment" a database guarantee,
// so two simultaneous confirmations can never create two bookings.
import { MongoClient } from "mongodb";
import { applySchemas } from "./schemas.js";

let clientPromise = null;
let schemasApplied = null;
let indexesReady = null;

async function database() {
  if (!process.env.MONGODB_URI) throw new Error("MONGODB_URI is not set");
  if (!clientPromise) {
    clientPromise = new MongoClient(process.env.MONGODB_URI).connect().catch((err) => {
      clientPromise = null;
      throw err;
    });
  }
  const client = await clientPromise;
  const db = client.db(process.env.MONGODB_DB || "mindbehindmoney");
  // One schema per collection (lib/schemas.js), attached once per server start before the first write
  // (applySchemas never throws, so a missing database permission cannot block saving data)
  schemasApplied ??= applySchemas(db);
  await schemasApplied;
  return db;
}

let submissionIndex = null;
/** Website form submissions (newest first on the admin page). */
export async function submissions() {
  const col = (await database()).collection("submissions");
  submissionIndex ??= col.createIndex({ createdAt: -1 }, { name: "by_date" }).catch((err) => {
    submissionIndex = null;
    throw err;
  });
  await submissionIndex;
  return col;
}

/** Admin-editable settings (document _id "plans": session prices + lengths). */
export async function settings() {
  return (await database()).collection("settings");
}

export async function bookings() {
  const col = (await database()).collection("bookings");
  indexesReady ??= Promise.all([
    col.createIndex({ "payment.orderId": 1 }, { unique: true, name: "uniq_order", partialFilterExpression: { "payment.orderId": { $exists: true } } }),
    col.createIndex({ "payment.paymentId": 1 }, { unique: true, name: "uniq_payment", partialFilterExpression: { "payment.paymentId": { $exists: true } } }),
  ]).catch((err) => {
    indexesReady = null;
    throw err;
  });
  await indexesReady;
  return col;
}






