// 1:1 sessions copied to the Google Sheet's separate "1:1 Sessions" tab (MongoDB stays the real record).
import { test } from "node:test";
import assert from "node:assert/strict";
import { makeAdminService } from "../lib/admin.js";
import { makeBookingService } from "../lib/payments.js";
import { createRazorpay } from "../lib/razorpay.js";
import { bookingForSheet, makeSheetReader, sheetConfigFromEnv } from "../lib/sheet.js";
import { fakeBookings, fakeRazorpayApi, quietLog, VALID_DETAILS } from "./fakes.js";

const URL_OK = "https://script.google.com/macros/s/AKfycbTEST_abc-123/exec";
const TOKEN = "t".repeat(32);
const tick = () => new Promise((r) => setTimeout(r, 10));

function fakeAppsScript(answer = (rows) => ({ result: "ok", added: rows.length, updated: 0 })) {
  const posts = [];
  const fetchImpl = async (url, { method, body }) => {
    const p = new URLSearchParams(body);
    const rows = JSON.parse(p.get("bookings"));
    posts.push({ url, method, action: p.get("action"), token: p.get("token"), rows });
    return new Response(JSON.stringify(answer(rows)), { status: 200, headers: { "Content-Type": "application/json" } });
  };
  const sheet = makeSheetReader({ getConfig: () => sheetConfigFromEnv({ SHEET_API_URL: URL_OK, SHEET_READ_TOKEN: TOKEN }), fetchImpl });
  return { posts, sheet };
}

function bookingSetup(onConfirmed) {
  const api = fakeRazorpayApi();
  const rzp = createRazorpay({ keyId: api.keyId, keySecret: api.keySecret, fetchImpl: api.fetchImpl });
  const col = fakeBookings();
  const log = quietLog();
  const service = makeBookingService({ getRazorpay: () => rzp, getBookings: async () => col, captureChecks: 0, log, onConfirmed });
  return { api, col, log, service };
}

test("bookingForSheet: flat row with ISO dates, meeting and payment details", () => {
  const row = bookingForSheet({
    _id: "MBM-20261130-ABCD", id: "MBM-20261130-ABCD", createdAt: new Date("2026-11-30T10:00:00Z"), name: "Rohan", mobile: "+91 9876543210",
    email: "r@example.com", minutes: 45, amount: 999, topic: "Pricing", language: "en",
    payment: { paidAt: new Date("2026-11-30T10:00:05Z"), paymentId: "pay_X", orderId: "order_Y", method: "upi" },
    meeting: { at: new Date("2026-12-05T05:30:00Z"), status: "scheduled", note: "Zoom" },
  });
  assert.deepEqual(row, {
    id: "MBM-20261130-ABCD", paidAt: "2026-11-30T10:00:05.000Z", name: "Rohan", mobile: "+91 9876543210", email: "r@example.com",
    minutes: 45, amount: 999, topic: "Pricing", language: "en", meetingAt: "2026-12-05T05:30:00.000Z", meetingStatus: "scheduled",
    meetingNote: "Zoom", paymentId: "pay_X", orderId: "order_Y", method: "upi",
  });
  assert.equal(bookingForSheet({ id: "MBM-20261130-ABCD", meeting: null }).meetingAt, "");
});

test("syncBookings: POSTs action=sync-bookings with the token, in batches of 200", async () => {
  const { posts, sheet } = fakeAppsScript();
  const list = Array.from({ length: 450 }, (_, i) => ({ id: `MBM-20261130-${String(i).padStart(4, "0")}` }));
  assert.deepEqual(await sheet.syncBookings(list), { added: 450, updated: 0 });
  assert.equal(posts.length, 3);
  assert.deepEqual(posts.map((p) => p.rows.length), [200, 200, 50]);
  assert.ok(posts.every((p) => p.method === "POST" && p.action === "sync-bookings" && p.token === TOKEN && p.url === URL_OK));
});

test("syncBookings: refused token / old Code.gs → clear errors; not connected → not_configured", async () => {
  await assert.rejects(fakeAppsScript(() => ({ result: "error", error: "unauthorized" })).sheet.syncBookings([{ id: "x" }]), (e) => e.code === "unauthorized");
  await assert.rejects(fakeAppsScript(() => ({ result: "error", error: "Missing required fields" })).sheet.syncBookings([{ id: "x" }]), /New version/);
  const off = makeSheetReader({ getConfig: () => sheetConfigFromEnv({}), fetchImpl: async () => assert.fail("must not call") });
  assert.equal(off.configured(), false);
  await assert.rejects(off.syncBookings([{ id: "x" }]), (e) => e.code === "not_configured");
});

test("payment confirmed → booking copied to the Sheet once (not again on a repeated confirmation)", async () => {
  const copied = [];
  const ctx = bookingSetup((doc) => { copied.push(doc.id); });
  const order = await ctx.service.createOrder(VALID_DETAILS);
  const checkout = ctx.api.pay(order.json.orderId);
  assert.equal((await ctx.service.verifyCheckout(checkout)).status, 200);
  assert.equal((await ctx.service.verifyCheckout(checkout)).status, 200); // website + webhook both confirm
  await tick();
  assert.deepEqual(copied, [ctx.col.docs[0].id]);
});

test("Google Sheet down → the payment is still confirmed and saved in MongoDB; the problem is logged", async () => {
  const ctx = bookingSetup(async () => { throw new Error("Sheet unreachable"); });
  const order = await ctx.service.createOrder(VALID_DETAILS);
  const r = await ctx.service.verifyCheckout(ctx.api.pay(order.json.orderId));
  assert.equal(r.status, 200);
  assert.equal(ctx.col.docs.length, 1);
  await tick();
  assert.match(ctx.log.errors.join("\n"), /Google Sheet.*Sheet unreachable/);
});

test("a slow Google Sheet never delays the payment confirmation", async () => {
  const ctx = bookingSetup(() => new Promise((r) => setTimeout(r, 2000)));
  const order = await ctx.service.createOrder(VALID_DETAILS);
  const t0 = Date.now();
  await ctx.service.verifyCheckout(ctx.api.pay(order.json.orderId));
  assert.ok(Date.now() - t0 < 500);
});

test("admin: meeting change updates the Sheet row; 'sync all' sends every session oldest first", async () => {
  const { posts, sheet } = fakeAppsScript((rows) => ({ result: "ok", added: 0, updated: rows.length }));
  const ctx = bookingSetup();
  for (const name of ["First Person", "Second Person"]) {
    const o = await ctx.service.createOrder({ ...VALID_DETAILS, name });
    await ctx.service.verifyCheckout(ctx.api.pay(o.json.orderId));
  }
  ctx.col.docs[1].createdAt = new Date(Date.now() + 1000);
  const admin = makeAdminService({ getBookings: async () => ctx.col, planStore: null, submissions: null, sheet, log: quietLog() });

  await admin.setMeeting({ bookingId: ctx.col.docs[0].id, at: "2026-12-05T11:00:00+05:30" });
  await tick();
  assert.equal(posts.length, 1);
  assert.equal(posts[0].rows[0].meetingAt, "2026-12-05T05:30:00.000Z");
  assert.equal(posts[0].rows[0].meetingStatus, "scheduled");

  const r = await admin.syncSheet();
  assert.equal(r.status, 200);
  assert.deepEqual(r.json, { added: 0, updated: 2, total: 2 });
  assert.deepEqual(posts[1].rows.map((x) => x.name), ["First Person", "Second Person"]);
});

test("admin: 'sync all' without a connected Sheet → 503 with the reason", async () => {
  const ctx = bookingSetup();
  const off = makeSheetReader({ getConfig: () => sheetConfigFromEnv({}) });
  const admin = makeAdminService({ getBookings: async () => ctx.col, planStore: null, submissions: null, sheet: off, log: quietLog() });
  const r = await admin.syncSheet();
  assert.equal(r.status, 503);
  assert.equal(r.json.code, "not_configured");
});
