// Website form submissions in MongoDB (collection "submissions").
//
//   POST /api/submit-form   (website)  → validates and stores one submission
//   admin: list()                      → newest first, for the admin page
//   admin: importFromSheet()           → copies the older rows from the Google Sheet once (safe to run again)
//
// The website also still sends every form to the Google Sheet (backup copy + the Sheet's e-mail notification).
//
// Answers are stored in English whatever language the visitor used (lib/english.js); "language" records which one
// it was (hi / hinglish / en). Forms saved in Hindi before that change are converted once (convertOldForms).
import crypto from "node:crypto";
import { formToEnglish, hasHindiChoice, OPTION_FIELDS } from "./english.js";

// [key, max length] — the Google Sheet's fields and limits (client/google-apps-script/Code.gs) + the form language
export const FIELDS = [
  ["name", 80], ["mobile", 25], ["email", 120], ["city", 60], ["help", 300], ["businessName", 100], ["businessType", 100],
  ["industry", 100], ["businessAge", 60], ["social", 150], ["website", 150], ["revenue", 60], ["marketingSpend", 60],
  ["marketingBudget", 60], ["problem", 170], ["goal", 300], ["startWhen", 60], ["heardFrom", 100], ["callTime", 30],
  ["source", 200], ["userAgent", 300], ["language", 10],
];
const MAX_LIST = 5000;
const reply = (status, json) => ({ status, json });
const clean = (v, max) => String(v ?? "").replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, "").trim().slice(0, max);

/** Returns { fields } or { error }. Unknown keys are dropped. */
export function validateSubmission(body = {}) {
  const fields = formToEnglish(Object.fromEntries(FIELDS.map(([k, max]) => [k, clean(body[k], max)])));
  fields.email = fields.email.toLowerCase();
  if (!["hi", "hinglish", "en"].includes(fields.language)) fields.language = "";
  if (fields.name.length < 2) return { error: "Invalid name" };
  if (!/^\+\d{1,4} \d{6,14}$/.test(fields.mobile)) return { error: "Invalid mobile" };
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(fields.email)) return { error: "Invalid email" };
  return { fields };
}

export const newSubmissionId = (now = new Date()) =>
  `SUB-${now.toISOString().slice(0, 10).replace(/-/g, "")}-${crypto.randomBytes(5).toString("hex").toUpperCase()}`;

/** Submission as the admin page shows it: { id, timestamp, origin, ...fields }. */
export function submissionForAdmin(doc) {
  const { _id, createdAt, ...rest } = doc;
  return { id: _id, timestamp: createdAt instanceof Date ? createdAt.toISOString() : createdAt, ...rest };
}

/** A Google Sheet row → a document. Same row → same _id, so importing twice never makes duplicates. */
function fromSheetRow(row) {
  const at = new Date(row.timestamp);
  if (Number.isNaN(at.getTime())) return null;
  const fields = formToEnglish(Object.fromEntries(FIELDS.map(([k, max]) => [k, clean(row[k], max)])));
  fields.email = fields.email.toLowerCase();
  if (!fields.name && !fields.mobile && !fields.email) return null;
  const key = [at.toISOString(), fields.name, fields.mobile, fields.email].join("|");
  return { _id: "SHEET-" + crypto.createHash("sha256").update(key).digest("hex").slice(0, 20).toUpperCase(), createdAt: at, origin: "google-sheet", ...fields };
}

/**
 * @param {object} deps
 * @param {() => Promise<object>} deps.getSubmissions  MongoDB "submissions" collection
 * @param {{ list(): Promise<{rows: object[]}> }} [deps.sheet]  Google Sheet reader (for the one-time import)
 */
export function makeSubmissionService({ getSubmissions, sheet, now = () => new Date(), log = console }) {
  let converted = null; // once per server start

  /** Forms saved with Hindi answer choices (before answers were stored in English) → English. */
  async function convertOldForms(col) {
    const hindi = "[ऀ-ॿ]";
    const docs = await col.find({ $or: OPTION_FIELDS.map((k) => ({ [k]: { $regex: hindi } })) }).limit(10_000).toArray();
    let count = 0;
    for (const doc of docs.filter(hasHindiChoice)) {
      const english = formToEnglish(doc);
      const $set = Object.fromEntries(OPTION_FIELDS.filter((k) => english[k] !== doc[k]).map((k) => [k, english[k]]));
      await col.updateOne({ _id: doc._id }, { $set });
      count++;
    }
    if (count) log.error(`[submissions] converted ${count} older form(s) to English`);
    return count;
  }

  return {
    async submit(body) {
      const { fields, error } = validateSubmission(body);
      if (error) return reply(400, { error });
      const at = now();
      const id = newSubmissionId(at);
      try {
        const col = await getSubmissions();
        await col.insertOne({ _id: id, createdAt: at, origin: "website", ...fields });
      } catch (err) {
        log.error("[submit-form]", err);
        return reply(500, { error: "Could not save the form" });
      }
      return reply(200, { result: "success", id });
    },

    async list() {
      const col = await getSubmissions();
      converted ??= convertOldForms(col).catch((err) => { converted = null; log.error("[submissions] English conversion:", err?.message ?? err); });
      await converted;
      const [docs, total] = await Promise.all([
        col.find({}).sort({ createdAt: -1 }).limit(MAX_LIST).toArray(),
        col.countDocuments({}),
      ]);
      return reply(200, { rows: docs.map(submissionForAdmin), total });
    },

    /**
     * Copies Google Sheet rows into MongoDB. Rows from the moment the website started saving to MongoDB onwards are
     * skipped (those are already in MongoDB from the website itself), so nothing is counted twice.
     */
    async importFromSheet() {
      if (!sheet) return reply(503, { error: "Google Sheet is not connected", code: "not_configured" });
      let rows;
      try {
        ({ rows } = await sheet.list());
      } catch (err) {
        if (err?.name !== "SheetError") throw err;
        return reply(err.code === "not_configured" ? 503 : 502, { error: err.message, code: err.code });
      }
      const col = await getSubmissions();
      const firstWebsite = await col.find({ origin: "website" }).sort({ createdAt: 1 }).limit(1).toArray();
      const cutoff = firstWebsite[0]?.createdAt ? new Date(firstWebsite[0].createdAt).getTime() : Infinity;

      const docs = rows.map(fromSheetRow).filter(Boolean);
      const older = docs.filter((d) => d.createdAt.getTime() < cutoff);
      let imported = 0;
      if (older.length) {
        const r = await col.bulkWrite(
          older.map((d) => ({ updateOne: { filter: { _id: d._id }, update: { $setOnInsert: d }, upsert: true } })),
          { ordered: false },
        );
        imported = r.upsertedCount ?? 0;
      }
      return reply(200, {
        imported,
        alreadyThere: older.length - imported,
        skippedNewer: docs.length - older.length,
        invalid: rows.length - docs.length,
        sheetRows: rows.length,
      });
    },
  };
}

/** Simple per-address limit for the public form endpoint (stops floods, not real people). */
export function makeRateLimiter({ max = 10, windowMs = 10 * 60 * 1000, now = () => Date.now() } = {}) {
  const hits = new Map();
  return (key) => {
    const t = now();
    let e = hits.get(key);
    if (!e || e.resetAt <= t) e = { count: 0, resetAt: t + windowMs };
    e.count++;
    hits.set(key, e);
    if (hits.size > 5000) for (const [k, v] of hits) if (v.resetAt <= t) hits.delete(k);
    return e.count <= max;
  };
}
