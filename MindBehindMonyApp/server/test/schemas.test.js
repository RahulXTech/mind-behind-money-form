// Every document the server writes matches its collection's MongoDB schema (lib/schemas.js).
import { test } from "node:test";
import assert from "node:assert/strict";
import { applySchemas, SCHEMAS } from "../lib/schemas.js";
import { makeAdminService } from "../lib/admin.js";
import { makeBookingService } from "../lib/payments.js";
import { makePlanStore } from "../lib/plans.js";
import { createRazorpay } from "../lib/razorpay.js";
import { makeSubmissionService } from "../lib/submissions.js";
import { fakeBookings, fakeRazorpayApi, fakeSettings, quietLog, VALID_DETAILS } from "./fakes.js";

/** The parts of MongoDB's $jsonSchema used in lib/schemas.js. Returns a list of problems ([] = valid). */
function check(schema, value, path = "doc") {
  const errs = [];
  const typeOf = (v) => (v === null ? "null" : v instanceof Date ? "date" : typeof v === "number" ? "number" : Array.isArray(v) ? "array" : typeof v);
  if (schema.bsonType) {
    const allowed = [].concat(schema.bsonType);
    if (!allowed.includes(typeOf(value))) return [`${path}: ${typeOf(value)} is not ${allowed.join("/")}`];
  }
  if (schema.enum && !schema.enum.includes(value)) errs.push(`${path}: ${JSON.stringify(value)} not in ${JSON.stringify(schema.enum)}`);
  if (typeof value === "string") {
    if (schema.maxLength !== undefined && value.length > schema.maxLength) errs.push(`${path}: longer than ${schema.maxLength}`);
    if (schema.pattern && !new RegExp(schema.pattern).test(value)) errs.push(`${path}: does not match ${schema.pattern}`);
  }
  if (typeOf(value) === "object") {
    for (const k of schema.required ?? []) if (!(k in value)) errs.push(`${path}.${k}: missing`);
    for (const [k, v] of Object.entries(value)) {
      if (schema.properties?.[k]) errs.push(...check(schema.properties[k], v, `${path}.${k}`));
      else if (schema.additionalProperties === false) errs.push(`${path}.${k}: not allowed`);
      else if (typeof schema.additionalProperties === "object") errs.push(...check(schema.additionalProperties, v, `${path}.${k}`));
    }
  }
  return errs;
}

test("schema checker catches problems (sanity check of the test itself)", () => {
  assert.ok(check(SCHEMAS.submissions, { _id: "SUB-1", createdAt: new Date(), origin: "website", name: "A", mobile: "1", email: "e", extra: 1 }).length);
  assert.ok(check(SCHEMAS.bookings, { _id: "nope" }).length);
});

test("bookings: a paid session, then with a meeting time, then cleared — all match the schema", async () => {
  const api = fakeRazorpayApi();
  const rzp = createRazorpay({ keyId: api.keyId, keySecret: api.keySecret, fetchImpl: api.fetchImpl });
  const col = fakeBookings();
  const service = makeBookingService({ getRazorpay: () => rzp, getBookings: async () => col, captureChecks: 0, log: quietLog() });
  const order = await service.createOrder({ ...VALID_DETAILS, topic: "मेरे कैफ़े की प्राइसिंग".repeat(10) });
  const r = await service.verifyCheckout(api.pay(order.json.orderId));
  assert.equal(r.status, 200);
  assert.deepEqual(check(SCHEMAS.bookings, col.docs[0]), []);

  const admin = makeAdminService({ getBookings: async () => col, planStore: null, submissions: null });
  await admin.setMeeting({ bookingId: col.docs[0].id, at: "2026-12-05T11:00:00+05:30", note: "Zoom" });
  assert.deepEqual(check(SCHEMAS.bookings, col.docs[0]), []);
  await admin.setMeeting({ bookingId: col.docs[0].id, at: "", status: "completed" });
  assert.deepEqual(check(SCHEMAS.bookings, col.docs[0]), []);
  await admin.setMeeting({ bookingId: col.docs[0].id, at: "" });
  assert.deepEqual(check(SCHEMAS.bookings, col.docs[0]), []);
});

test("submissions: website forms and imported Google Sheet rows match the schema", async () => {
  const col = fakeBookings();
  const sheet = { async list() { return { rows: [{ timestamp: "2026-10-01T10:00:00.000Z", name: "Old Lead", mobile: "+91 9000000001", email: "old@example.com", goal: "x".repeat(900) }] }; } };
  const service = makeSubmissionService({ getSubmissions: async () => col, sheet, log: quietLog() });
  await service.submit({ name: "Kavya Iyer", mobile: "+91 9988776655", email: "k@example.com", goal: "y".repeat(900), userAgent: "z".repeat(900), junk: "dropped" });
  await service.importFromSheet();
  assert.equal(col.docs.length, 2);
  for (const doc of col.docs) assert.deepEqual(check(SCHEMAS.submissions, doc), [], doc._id);
});

test("settings: saved prices match the schema", async () => {
  const settings = fakeSettings();
  const store = makePlanStore({ getSettings: async () => settings });
  await store.savePlans({ "15min": { amount: 599, minutes: 20 } });
  assert.deepEqual(check(SCHEMAS.settings, settings.docs.get("plans")), []);
});

test("applySchemas: creates new collections with their schema, updates existing ones, never throws", async () => {
  const calls = [];
  const db = {
    listCollections: ({ name }) => ({ toArray: async () => (name === "bookings" ? [{ name }] : []) }),
    createCollection: async (name, opts) => { calls.push(["create", name, opts.validationAction]); if (name === "settings") throw Object.assign(new Error("not allowed"), { codeName: "Unauthorized" }); },
    command: async (cmd) => { calls.push(["collMod", cmd.collMod, cmd.validator.$jsonSchema.title]); },
  };
  const log = quietLog();
  await applySchemas(db, log);
  assert.deepEqual(calls, [["create", "submissions", "warn"], ["collMod", "bookings", "Paid 1:1 session"], ["create", "settings", "warn"]]);
  assert.match(log.errors[0], /settings.*Unauthorized/);
});
