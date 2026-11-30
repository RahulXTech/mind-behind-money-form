// Admin page API, editable prices, meeting times, and the Google Sheet reader.
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { createApp } from "../app.js";
import { makeAdminAuth, makeAdminHandler, makeAdminService, makePlansHandler, SESSION_MS, validateMeeting } from "../lib/admin.js";
import { fromOrderNotes, toOrderNotes } from "../lib/booking.js";
import { makeHandlers } from "../lib/handlers.js";
import { makeBookingService } from "../lib/payments.js";
import { makePlanStore, PLANS, validatePlans } from "../lib/plans.js";
import { createRazorpay } from "../lib/razorpay.js";
import { makeSheetReader, sheetConfigFromEnv } from "../lib/sheet.js";
import { makeSubmissionService } from "../lib/submissions.js";
import { fakeBookings, fakeRazorpayApi, fakeSettings, quietLog, VALID_DETAILS } from "./fakes.js";

const PASSWORD = "correct horse battery";

function setup() {
  const api = fakeRazorpayApi();
  const rzp = createRazorpay({ keyId: api.keyId, keySecret: api.keySecret, fetchImpl: api.fetchImpl, timeoutMs: 200 });
  const col = fakeBookings();
  const settings = fakeSettings();
  const planStore = makePlanStore({ getSettings: async () => settings, ttlMs: 0 });
  const service = makeBookingService({ getRazorpay: () => rzp, getBookings: async () => col, getPlans: planStore.getPlans, captureChecks: 0, log: quietLog() });
  return { api, rzp, col, settings, planStore, service };
}

async function paidBooking(ctx, details = VALID_DETAILS) {
  const order = await ctx.service.createOrder(details);
  assert.equal(order.status, 200, JSON.stringify(order.json));
  const r = await ctx.service.verifyCheckout(ctx.api.pay(order.json.orderId));
  assert.equal(r.status, 200, JSON.stringify(r.json));
  return r.json.booking;
}

// ---------------- Prices ----------------

test("plans: defaults until the admin saves; saved prices are used for new orders", async () => {
  const ctx = setup();
  assert.deepEqual(await ctx.planStore.getPlans(), {
    "15min": { minutes: 15, amount: 499, name: "Short session" },
    "45min": { minutes: 45, amount: 999, name: "Deep-dive session" },
  });
  const saved = await ctx.planStore.savePlans({ "15min": { amount: 799, minutes: 20 } });
  assert.equal(saved.plans["15min"].amount, 799);
  assert.equal(saved.plans["45min"].amount, 999, "plans not sent keep their values");

  const r = await ctx.service.createOrder(VALID_DETAILS);
  assert.equal(r.json.amount, 799);
  assert.equal(r.json.minutes, 20);
  assert.equal(ctx.api.orders.get(r.json.orderId).amount, 79900);
  const b = await ctx.service.verifyCheckout(ctx.api.pay(r.json.orderId));
  assert.equal(b.json.booking.amount, 799);
  assert.equal(b.json.booking.minutes, 20);
});

test("plans: a price change while someone is paying does not break their payment", async () => {
  const ctx = setup();
  const order = await ctx.service.createOrder(VALID_DETAILS); // created at ₹499
  await ctx.planStore.savePlans({ "15min": { amount: 999, minutes: 30 } });
  const r = await ctx.service.verifyCheckout(ctx.api.pay(order.json.orderId));
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.equal(r.json.booking.amount, 499);
  assert.equal(r.json.booking.minutes, 15);
});

test("plans: orders created before prices were editable (no amount in notes) confirm at the default price", async () => {
  const ctx = setup();
  await ctx.planStore.savePlans({ "15min": { amount: 999, minutes: 30 } });
  const notes = toOrderNotes("MBM-20261130-ABCD", { ...VALID_DETAILS, email: "test@example.com" });
  delete notes.amount;
  delete notes.minutes;
  const order = await ctx.rzp.createOrder({ amountPaise: 49900, receipt: "MBM-20261130-ABCD", notes });
  const r = await ctx.service.verifyCheckout(ctx.api.pay(order.id));
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.equal(r.json.booking.amount, 499);
});

test("plans: notes with a broken amount are not treated as our order", () => {
  const notes = toOrderNotes("MBM-20261130-ABCD", { ...VALID_DETAILS, email: "test@example.com" });
  assert.equal(fromOrderNotes(notes).amount, 499);
  for (const amount of ["0", "-5", "4.99", "abc", "99999999"]) assert.equal(fromOrderNotes({ ...notes, amount }), null, amount);
});

test("plans: validation", () => {
  assert.ok(validatePlans({ "15min": { amount: 1, minutes: 5 } }).plans);
  for (const bad of [
    null, [], { "1min": { amount: 10 } }, { "15min": { amount: 0 } }, { "15min": { amount: 499.5 } },
    { "15min": { amount: "abc" } }, { "15min": { amount: 600000 } }, { "15min": { minutes: 4 } }, { "15min": { minutes: 481 } },
  ]) assert.ok(validatePlans(bad).error, JSON.stringify(bad));
});

test("plans: database down → last known prices; nothing known yet → the order is refused (never a stale price)", async () => {
  const ctx = setup();
  ctx.settings.state.failing = true;
  const refused = await ctx.service.createOrder(VALID_DETAILS);
  assert.equal(refused.status, 500);
  assert.equal(ctx.api.orders.size, 0);

  ctx.settings.state.failing = false;
  await ctx.planStore.savePlans({ "15min": { amount: 599, minutes: 15 } });
  ctx.settings.state.failing = true;
  const r = await ctx.service.createOrder(VALID_DETAILS);
  assert.equal(r.status, 200);
  assert.equal(r.json.amount, 599);
});

test("plans: cached between reads", async () => {
  const settings = fakeSettings();
  let t = 0;
  const store = makePlanStore({ getSettings: async () => settings, ttlMs: 1000, now: () => t });
  await store.getPlans();
  await store.getPlans();
  assert.equal(settings.state.reads, 1);
  t = 1001;
  await store.getPlans();
  assert.equal(settings.state.reads, 2);
});

// ---------------- Sign-in ----------------

test("auth: switched off without a 12+ character ADMIN_PASSWORD", () => {
  for (const pw of [undefined, "", "short"]) {
    const auth = makeAdminAuth({ getPassword: () => pw });
    assert.equal(auth.configured(), false);
    assert.equal(auth.login(pw ?? "").status, 503);
    assert.equal(auth.verify("Bearer anything"), false);
  }
});

test("auth: right password → token that verifies; wrong / tampered / expired tokens don't", () => {
  let t = 1_800_000_000_000;
  const auth = makeAdminAuth({ getPassword: () => PASSWORD, now: () => t });
  assert.equal(auth.login("wrong password!").status, 401);
  const r = auth.login(PASSWORD);
  assert.equal(r.status, 200);
  const header = `Bearer ${r.json.token}`;
  assert.equal(auth.verify(header), true);
  assert.equal(auth.verify(r.json.token), false, "needs the Bearer prefix");
  const [v, exp, sig] = r.json.token.split(".");
  assert.equal(auth.verify(`Bearer ${v}.${Number(exp) + 999999}.${sig}`), false, "changed expiry");
  assert.equal(auth.verify(`Bearer ${v}.${exp}.${sig.slice(0, -1)}${sig.endsWith("A") ? "B" : "A"}`), false, "changed signature");
  t += SESSION_MS + 1;
  assert.equal(auth.verify(header), false, "expired");
});

test("auth: changing ADMIN_PASSWORD signs everyone out", () => {
  let pw = PASSWORD;
  const auth = makeAdminAuth({ getPassword: () => pw });
  const { token } = auth.login(PASSWORD).json;
  pw = "a completely new password";
  assert.equal(auth.verify(`Bearer ${token}`), false);
});

test("auth: 10 wrong passwords from one address → blocked for 15 minutes, even with the right one", () => {
  let t = 0;
  const auth = makeAdminAuth({ getPassword: () => PASSWORD, now: () => t });
  for (let i = 0; i < 10; i++) assert.equal(auth.login("nope nope nope", "1.2.3.4").status, 401);
  assert.equal(auth.login(PASSWORD, "1.2.3.4").status, 429);
  assert.equal(auth.login(PASSWORD, "5.6.7.8").status, 200, "other addresses unaffected");
  t += 15 * 60 * 1000 + 1;
  assert.equal(auth.login(PASSWORD, "1.2.3.4").status, 200);
});

test("auth: 50 wrong passwords in total (many addresses) → everyone blocked for a while", () => {
  const auth = makeAdminAuth({ getPassword: () => PASSWORD, now: () => 0 });
  for (let i = 0; i < 50; i++) auth.login("guess guess guess", `10.0.0.${i}`);
  assert.equal(auth.login(PASSWORD, "9.9.9.9").status, 429);
});

// ---------------- Meeting times ----------------

test("meeting: validation", () => {
  const now = new Date("2026-11-30T10:00:00Z");
  assert.deepEqual(validateMeeting({ at: "2026-12-02T10:30:00.000Z" }, now).meeting, { at: new Date("2026-12-02T10:30:00Z"), status: "scheduled", note: "", updatedAt: now });
  assert.equal(validateMeeting({ at: "2026-12-02T16:00:00+05:30", status: "completed" }, now).meeting.status, "completed");
  assert.equal(validateMeeting({ at: "", status: "", note: "" }, now).meeting, null, "clearing");
  assert.equal(validateMeeting({ note: "x".repeat(900) }, now).meeting.note.length, 500);
  for (const bad of [{ at: "tomorrow" }, { at: "2026-12-02" }, { at: "2026-13-45T10:00Z" }, { at: "1999-01-01T00:00:00Z" }, { status: "maybe" }]) {
    assert.ok(validateMeeting(bad, now).error, JSON.stringify(bad));
  }
});

// ---------------- Sheet reader ----------------

const SHEET_URL = "https://script.google.com/macros/s/AKfycbTEST_abc-123/exec";
const SHEET_TOKEN = "t".repeat(32);

test("sheet: needs SHEET_API_URL + a 24+ character SHEET_READ_TOKEN", async () => {
  assert.equal(sheetConfigFromEnv({}).configured, false);
  assert.equal(sheetConfigFromEnv({ SHEET_API_URL: SHEET_URL, SHEET_READ_TOKEN: "short" }).configured, false);
  assert.equal(sheetConfigFromEnv({ SHEET_API_URL: "https://evil.example/exec", SHEET_READ_TOKEN: SHEET_TOKEN }).configured, false);
  assert.equal(sheetConfigFromEnv({ SHEET_API_URL: ` ${SHEET_URL} `, SHEET_READ_TOKEN: SHEET_TOKEN }).configured, true);
  const reader = makeSheetReader({ getConfig: () => sheetConfigFromEnv({}), fetchImpl: async () => assert.fail("must not call") });
  await assert.rejects(reader.list(), (e) => e.code === "not_configured");
});

function sheetReader(answer) {
  const calls = [];
  const fetchImpl = async (url) => {
    calls.push(new URL(url));
    return new Response(JSON.stringify(answer), { status: 200, headers: { "Content-Type": "application/json" } });
  };
  return { calls, reader: makeSheetReader({ getConfig: () => sheetConfigFromEnv({ SHEET_API_URL: SHEET_URL, SHEET_READ_TOKEN: SHEET_TOKEN }), fetchImpl }) };
}

test("sheet: sends action=list + token, returns rows; refused token → clear error", async () => {
  const ok = sheetReader({ result: "ok", total: 2, rows: [{ name: "B" }, { name: "A" }] });
  assert.deepEqual(await ok.reader.list(), { rows: [{ name: "B" }, { name: "A" }], total: 2 });
  assert.equal(ok.calls[0].searchParams.get("action"), "list");
  assert.equal(ok.calls[0].searchParams.get("token"), SHEET_TOKEN);

  await assert.rejects(sheetReader({ result: "error", error: "unauthorized" }).reader.list(), (e) => e.code === "unauthorized" && /SHEET_READ_TOKEN/.test(e.message));
  await assert.rejects(sheetReader({ result: "error", error: "no_token" }).reader.list(), /ADMIN_READ_TOKEN/);
});

// ---------------- Over HTTP ----------------

const ctx = setup();
const formsCol = fakeBookings();
const forms = makeSubmissionService({ getSubmissions: async () => formsCol, log: quietLog() });
const adminService = makeAdminService({ getBookings: async () => ctx.col, planStore: ctx.planStore, submissions: forms });
const auth = makeAdminAuth({ getPassword: () => PASSWORD });
let server, base;

before(async () => {
  server = createApp(makeHandlers(ctx.service, null, {
    submissions: forms,
    admin: makeAdminHandler({ auth, service: adminService, log: quietLog() }),
    plans: makePlansHandler({ planStore: ctx.planStore, log: quietLog() }),
  }));
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => server.close());

async function call(path, { method = "GET", body, token, origin = "https://consult.axamp.com", headers = {} } = {}) {
  const res = await fetch(base + path, {
    method,
    headers: { "Content-Type": "application/json", Origin: origin, ...(token ? { Authorization: `Bearer ${token}` } : {}), ...headers },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: res.status, json: await res.json().catch(() => null), headers: res.headers };
}

async function signIn() {
  const r = await call("/api/admin/login", { method: "POST", body: { password: PASSWORD }, headers: { "X-Forwarded-For": "203.0.113.9" } });
  assert.equal(r.status, 200);
  return r.json.token;
}

test("HTTP: admin data needs a valid sign-in", async () => {
  for (const path of ["/api/admin/session", "/api/admin/bookings", "/api/admin/submissions", "/api/admin/plans"]) {
    assert.equal((await call(path)).status, 401, path);
    assert.equal((await call(path, { token: "v1.9999999999999.xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx" })).status, 401, path);
  }
  assert.equal((await call("/api/admin/plans", { method: "POST", body: { plans: { "15min": { amount: 1 } } } })).status, 401);
  assert.equal((await call("/api/admin/login", { method: "POST", body: { password: "wrong password" } })).status, 401);
  assert.equal((await call("/api/admin/login")).status, 405);
  assert.equal((await call("/api/admin/nope", { token: await signIn() })).status, 404);
});

test("HTTP: CORS preflight allows the Authorization header from the website; responses are not cached", async () => {
  const r = await call("/api/admin/bookings", { method: "OPTIONS" });
  assert.equal(r.status, 204);
  assert.equal(r.headers.get("access-control-allow-origin"), "https://consult.axamp.com");
  assert.match(r.headers.get("access-control-allow-headers"), /Authorization/);
  assert.match(r.headers.get("access-control-allow-methods"), /GET/);
  assert.equal(r.headers.get("cache-control"), "no-store");
  assert.equal((await call("/api/admin/bookings", { method: "OPTIONS", origin: "https://evil.example" })).headers.get("access-control-allow-origin"), null);
});

test("HTTP: bookings newest first, set + clear a meeting time", async () => {
  const token = await signIn();
  const first = await paidBooking(ctx, { ...VALID_DETAILS, name: "First Customer" });
  const second = await paidBooking(ctx, { ...VALID_DETAILS, name: "Second Customer", email: "second@example.com" });
  ctx.col.docs.find((d) => d.id === second.id).createdAt = new Date(Date.now() + 1000);

  const list = await call("/api/admin/bookings", { token });
  assert.equal(list.status, 200);
  assert.deepEqual(list.json.bookings.map((b) => b.name), ["Second Customer", "First Customer"]);
  assert.ok(!("_id" in list.json.bookings[0]));
  assert.equal(list.json.bookings[0].payment.status, "paid");

  const set = await call("/api/admin/meeting", { method: "POST", token, body: { bookingId: first.id, at: "2026-12-05T11:00:00+05:30", note: "Zoom link sent" } });
  assert.equal(set.status, 200, JSON.stringify(set.json));
  assert.equal(set.json.booking.meeting.at, "2026-12-05T05:30:00.000Z");
  assert.equal(set.json.booking.meeting.status, "scheduled");
  assert.equal(set.json.booking.amount, 499, "payment data untouched");

  const done = await call("/api/admin/meeting", { method: "POST", token, body: { bookingId: first.id, at: "2026-12-05T11:00:00+05:30", status: "completed" } });
  assert.equal(done.json.booking.meeting.status, "completed");

  const cleared = await call("/api/admin/meeting", { method: "POST", token, body: { bookingId: first.id, at: "" } });
  assert.equal(cleared.json.booking.meeting, null);

  assert.equal((await call("/api/admin/meeting", { method: "POST", token, body: { bookingId: "MBM-20990101-ZZZZ", at: "" } })).status, 404);
  assert.equal((await call("/api/admin/meeting", { method: "POST", token, body: { bookingId: "../etc", at: "" } })).status, 400);
  assert.equal((await call("/api/admin/meeting", { method: "POST", token, body: { bookingId: first.id, at: "soon" } })).status, 400);
});

test("HTTP: change prices from the admin page → the public /api/plans and new orders use them", async () => {
  const token = await signIn();
  const before = await call("/api/admin/plans", { token });
  assert.equal(before.json.plans["45min"].amount, PLANS["45min"].amount);
  assert.ok(before.json.limits);

  const bad = await call("/api/admin/plans", { method: "POST", token, body: { plans: { "45min": { amount: 0, minutes: 45 } } } });
  assert.equal(bad.status, 400);

  const saved = await call("/api/admin/plans", { method: "POST", token, body: { plans: { "45min": { amount: 1499, minutes: 60 } } } });
  assert.equal(saved.status, 200, JSON.stringify(saved.json));
  assert.ok(saved.json.updatedAt);

  const pub = await call("/api/plans");
  assert.equal(pub.status, 200);
  assert.deepEqual(pub.json.plans["45min"], { amount: 1499, minutes: 60 });
  assert.equal((await call("/api/plans", { method: "POST", body: {} })).status, 405);

  const order = await ctx.service.createOrder({ ...VALID_DETAILS, plan: "45min" });
  assert.equal(order.json.amount, 1499);
  await ctx.planStore.savePlans({ "45min": { amount: 999, minutes: 45 } }); // reset for other tests
});

test("HTTP: website form → MongoDB → admin page (newest first)", async () => {
  const token = await signIn();
  const form = { name: "Lead One", mobile: "+91 9876500001", email: "Lead@Example.com", city: "Delhi", help: "मार्केटिंग", source: "direct", userAgent: "test" };
  const saved = await call("/api/submit-form", { method: "POST", body: form });
  assert.equal(saved.status, 200, JSON.stringify(saved.json));
  assert.equal(saved.json.result, "success");
  await call("/api/submit-form", { method: "POST", body: { ...form, name: "Lead Two", mobile: "+91 9876500002" } });
  formsCol.docs.at(-1).createdAt = new Date(Date.now() + 1000);

  const r = await call("/api/admin/submissions", { token });
  assert.equal(r.status, 200);
  assert.equal(r.json.total, 2);
  assert.deepEqual(r.json.rows.map((x) => x.name), ["Lead Two", "Lead One"]);
  assert.equal(r.json.rows[1].email, "lead@example.com");
  assert.equal(r.json.rows[1].origin, "website");
  assert.ok(r.json.rows[1].timestamp && !("_id" in r.json.rows[1]));
});
