// Website form submissions in MongoDB: validation, flood limit, and the one-time Google Sheet import.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createApp } from "../app.js";
import { makeHandlers } from "../lib/handlers.js";
import { makeRateLimiter, makeSubmissionService, validateSubmission } from "../lib/submissions.js";
import { fakeBookings, quietLog } from "./fakes.js";

const FORM = Object.freeze({
  name: "Kavya Iyer", mobile: "+91 9988776655", email: "Kavya@Example.com", city: "Chennai", help: "मार्केटिंग, ब्रांडिंग",
  businessName: "Kavya Crafts", goal: "Online sales double karna", source: "direct", userAgent: "Mozilla/5.0",
});

function setup({ rows = [], sheetError, now } = {}) {
  const col = fakeBookings();
  const sheet = { async list() { if (sheetError) throw sheetError; return { rows, total: rows.length }; } };
  const service = makeSubmissionService({ getSubmissions: async () => col, sheet, log: quietLog(), ...(now && { now }) });
  return { col, service };
}

test("submit: stores the cleaned form with a date and origin 'website'", async () => {
  const { col, service } = setup();
  const r = await service.submit({ ...FORM, name: "  Kavya Iyer  ", extra: "ignored", $where: "x" });
  assert.equal(r.status, 200);
  assert.match(r.json.id, /^SUB-\d{8}-[0-9A-F]{10}$/);
  const doc = col.docs[0];
  assert.equal(doc.name, "Kavya Iyer");
  assert.equal(doc.email, "kavya@example.com");
  assert.equal(doc.origin, "website");
  assert.ok(doc.createdAt instanceof Date);
  assert.ok(!("extra" in doc) && !("$where" in doc), "unknown keys dropped");
  assert.equal(doc.help, "मार्केटिंग, ब्रांडिंग");
});

test("submit: required fields and length limits", () => {
  for (const bad of [{ name: "" }, { name: "A" }, { mobile: "98765" }, { mobile: "+91" }, { email: "nope" }, { email: "" }]) {
    assert.ok(validateSubmission({ ...FORM, ...bad }).error, JSON.stringify(bad));
  }
  const { fields } = validateSubmission({ ...FORM, goal: "x".repeat(1000), userAgent: "y".repeat(1000) });
  assert.equal(fields.goal.length, 300);
  assert.equal(fields.userAgent.length, 300);
});

test("submit: database down → 500, nothing claimed as saved", async () => {
  const service = makeSubmissionService({ getSubmissions: async () => { throw new Error("down"); }, log: quietLog() });
  const r = await service.submit(FORM);
  assert.equal(r.status, 500);
});

test("list: newest first with the total", async () => {
  let t = Date.parse("2026-11-01T10:00:00Z");
  const { service } = setup({ now: () => new Date((t += 60_000)) });
  for (const name of ["First Lead", "Second Lead", "Third Lead"]) await service.submit({ ...FORM, name });
  const r = await service.list();
  assert.equal(r.json.total, 3);
  assert.deepEqual(r.json.rows.map((x) => x.name), ["Third Lead", "Second Lead", "First Lead"]);
  assert.match(r.json.rows[0].id, /^SUB-/);
});

const sheetRow = (iso, name, mobile = "+91 9000000001") => ({ timestamp: iso, name, mobile, email: `${name.split(" ")[0].toLowerCase()}@example.com`, city: "Pune" });

test("import: copies Google Sheet rows once; running it again adds nothing", async () => {
  const rows = [sheetRow("2026-10-01T10:00:00.000Z", "Old One"), sheetRow("2026-10-05T10:00:00.000Z", "Old Two"), { timestamp: "not a date", name: "Broken" }];
  const { col, service } = setup({ rows });
  const first = await service.importFromSheet();
  assert.equal(first.status, 200);
  assert.deepEqual(first.json, { imported: 2, alreadyThere: 0, skippedNewer: 0, invalid: 1, sheetRows: 3 });
  assert.equal(col.docs.length, 2);
  assert.equal(col.docs[0].origin, "google-sheet");
  assert.ok(col.docs[0].createdAt instanceof Date);

  const again = await service.importFromSheet();
  assert.deepEqual(again.json, { imported: 0, alreadyThere: 2, skippedNewer: 0, invalid: 1, sheetRows: 3 });
  assert.equal(col.docs.length, 2);
});

test("import: rows from after the website started saving to MongoDB are skipped (already there, no duplicates)", async () => {
  const rows = [sheetRow("2026-10-01T10:00:00.000Z", "Before Mongo"), sheetRow("2026-12-01T10:00:00.000Z", "After Mongo")];
  const { col, service } = setup({ rows, now: () => new Date("2026-11-30T12:00:00Z") });
  await service.submit({ ...FORM, name: "After Mongo" }); // the website saved this one itself
  const r = await service.importFromSheet();
  assert.equal(r.json.imported, 1);
  assert.equal(r.json.skippedNewer, 1);
  assert.deepEqual(col.docs.map((d) => d.name).sort(), ["After Mongo", "Before Mongo"]);
});

test("import: Google Sheet not connected → 503 with the reason", async () => {
  const err = Object.assign(new Error("Form submissions are not connected yet"), { name: "SheetError", code: "not_configured" });
  const r = await setup({ sheetError: err }).service.importFromSheet();
  assert.equal(r.status, 503);
  assert.equal(r.json.code, "not_configured");
});

test("rate limiter: 10 forms per address per 10 minutes", () => {
  let t = 0;
  const allow = makeRateLimiter({ now: () => t });
  for (let i = 0; i < 10; i++) assert.equal(allow("1.1.1.1"), true);
  assert.equal(allow("1.1.1.1"), false);
  assert.equal(allow("2.2.2.2"), true);
  t += 10 * 60 * 1000 + 1;
  assert.equal(allow("1.1.1.1"), true);
});

test("HTTP: POST /api/submit-form with CORS for the website; flood → 429", async () => {
  const { col, service } = setup();
  const server = createApp(makeHandlers({}, null, { submissions: service, formLimit: makeRateLimiter({ max: 2 }) }));
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const url = `http://127.0.0.1:${server.address().port}/api/submit-form`;
  const post = (body) => fetch(url, { method: "POST", headers: { "Content-Type": "application/json", Origin: "https://consult.axamp.com" }, body: JSON.stringify(body) });
  try {
    const pre = await fetch(url, { method: "OPTIONS", headers: { Origin: "https://consult.axamp.com" } });
    assert.equal(pre.status, 204);
    assert.equal(pre.headers.get("access-control-allow-origin"), "https://consult.axamp.com");
    const ok = await post(FORM);
    assert.equal(ok.status, 200);
    assert.equal((await post({ ...FORM, email: "bad" })).status, 400);
    assert.equal((await post(FORM)).status, 429);
    assert.equal(col.docs.length, 1);
    assert.equal((await fetch(url)).status, 405);
  } finally {
    server.close();
  }
});
