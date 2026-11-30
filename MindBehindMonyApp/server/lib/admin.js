// Admin API for the /admin page of the website.
//
//   POST /api/admin/login        { password }                       → { token, expiresAt }
//   GET  /api/admin/session                                         → { ok: true }   (is the token still valid?)
//   GET  /api/admin/bookings                                        → { bookings }   paid 1:1 sessions, newest first
//   GET  /api/admin/submissions                                     → { rows, total } website form (MongoDB), newest first
//   POST /api/admin/import-sheet                                    → copy older Google Sheet rows into MongoDB (once)
//   POST /api/admin/sync-sheet                                      → copy all 1:1 sessions to the Sheet's "1:1 Sessions" tab
//   GET  /api/admin/plans                                           → { plans, updatedAt, limits }
//   POST /api/admin/plans        { plans: { "15min": { amount, minutes }, … } }
//   POST /api/admin/meeting      { bookingId, at, status, note }     → { booking }    set / clear a session's meeting time
//
// Sign-in: one password, ADMIN_PASSWORD on the server (12+ characters; with none set the admin API is switched off).
// A successful sign-in returns a token signed with a key derived from that password, valid for 12 hours; changing the
// password signs everyone out. Wrong passwords are rate-limited per address and overall.
import crypto from "node:crypto";
import { handleCors, readBody } from "./http.js";

export const MIN_PASSWORD_LENGTH = 12;
export const SESSION_MS = 12 * 60 * 60 * 1000;
export const MEETING_STATUSES = ["scheduled", "completed", "cancelled", "no-show"];
const BOOKING_ID = /^MBM-\d{8}-[A-Z0-9]{4}$/;
const MAX_BOOKINGS = 5000;

const reply = (status, json) => ({ status, json });
const sha256 = (s) => crypto.createHash("sha256").update(String(s)).digest();
const iso = (d) => (d instanceof Date ? d.toISOString() : d ?? null);

// ---------------- Sign-in ----------------

export function makeAdminAuth({
  getPassword = () => process.env.ADMIN_PASSWORD,
  now = () => Date.now(),
  maxFailuresPerIp = 10,
  maxFailuresTotal = 50,
  windowMs = 15 * 60 * 1000,
} = {}) {
  const failures = new Map(); // ip → { count, resetAt }
  let total = { count: 0, resetAt: 0 };

  const password = () => String(getPassword() ?? "").trim();
  const configured = () => password().length >= MIN_PASSWORD_LENGTH;
  const signingKey = () => crypto.createHmac("sha256", "mbm-admin-session-v1").update(password()).digest();
  const sign = (payload) => crypto.createHmac("sha256", signingKey()).update(payload).digest("base64url");

  function bucket(entry) {
    const t = now();
    return !entry || entry.resetAt <= t ? { count: 0, resetAt: t + windowMs } : entry;
  }
  function blocked(ip) {
    return bucket(failures.get(ip)).count >= maxFailuresPerIp || bucket(total).count >= maxFailuresTotal;
  }
  function recordFailure(ip) {
    const e = bucket(failures.get(ip));
    e.count++;
    failures.set(ip, e);
    total = bucket(total);
    total.count++;
    if (failures.size > 5000) for (const [k, v] of failures) if (v.resetAt <= now()) failures.delete(k);
  }

  return {
    configured,
    login(given, ip = "unknown") {
      if (!configured()) return reply(503, { error: "Admin is not set up: add ADMIN_PASSWORD (12+ characters) to the server's environment variables", code: "not_configured" });
      if (blocked(ip)) return reply(429, { error: "Too many wrong passwords. Please wait 15 minutes and try again.", code: "rate_limited" });
      const ok = typeof given === "string" && given.length <= 200 && crypto.timingSafeEqual(sha256(given.trim()), sha256(password()));
      if (!ok) {
        recordFailure(ip);
        return reply(401, { error: "Wrong password", code: "wrong_password" });
      }
      failures.delete(ip);
      const expiresAt = now() + SESSION_MS;
      const payload = `v1.${expiresAt}`;
      return reply(200, { token: `${payload}.${sign(payload)}`, expiresAt: new Date(expiresAt).toISOString() });
    },
    /** true when the Authorization header carries a valid, unexpired token. */
    verify(authorization) {
      if (!configured()) return false;
      const m = /^Bearer (v1\.(\d{10,16}))\.([\w-]{43})$/.exec(String(authorization ?? ""));
      if (!m) return false;
      const [, payload, exp, sig] = m;
      if (Number(exp) <= now()) return false;
      const a = Buffer.from(sign(payload));
      const b = Buffer.from(sig);
      return a.length === b.length && crypto.timingSafeEqual(a, b);
    },
  };
}

// ---------------- Data ----------------

/** Booking as the admin page shows it: dates as ISO strings, no Mongo _id. */
export function bookingForAdmin(doc) {
  const { _id, ...b } = doc;
  return {
    ...b,
    createdAt: iso(b.createdAt),
    payment: { ...b.payment, paidAt: iso(b.payment?.paidAt) },
    meeting: b.meeting ? { ...b.meeting, at: iso(b.meeting.at), updatedAt: iso(b.meeting.updatedAt) } : null,
  };
}

/** Checks { at, status, note } from the admin page. at = ISO date-time or "" (clear). Returns { meeting } or { error }. */
export function validateMeeting(body = {}, now = new Date()) {
  const rawAt = body.at == null ? "" : String(body.at).trim();
  let at = null;
  if (rawAt) {
    if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d{1,3})?)?(Z|[+-]\d{2}:\d{2})$/.test(rawAt)) return { error: "Meeting time must be a full date and time" };
    at = new Date(rawAt);
    if (Number.isNaN(at.getTime()) || at.getUTCFullYear() < 2020 || at.getUTCFullYear() > 2100) return { error: "Meeting time is not a valid date" };
  }
  let status = String(body.status ?? "").trim();
  if (!status) status = at ? "scheduled" : "";
  if (status && !MEETING_STATUSES.includes(status)) return { error: "Unknown meeting status" };
  const note = String(body.note ?? "").trim().slice(0, 500);
  if (!at && !status && !note) return { meeting: null };
  return { meeting: { at, status, note, updatedAt: now } };
}

/**
 * @param {object} deps
 * @param {() => Promise<object>} deps.getBookings  MongoDB "bookings" collection
 * @param {ReturnType<import("./plans.js").makePlanStore>} deps.planStore
 * @param {ReturnType<import("./submissions.js").makeSubmissionService>} deps.submissions  form submissions (MongoDB)
 * @param {{ configured(): boolean, syncBookings(list: object[]): Promise<{added: number, updated: number}> }} [deps.sheet]
 *        copy of the 1:1 sessions in the Google Sheet ("1:1 Sessions" tab)
 */
export function makeAdminService({ getBookings, planStore, submissions, sheet, now = () => new Date(), log = console }) {
  // Keeps the Google Sheet copy in step after a change here; never delays or fails the admin action.
  const copyToSheet = (docs) => {
    if (!sheet?.configured()) return;
    sheet.syncBookings(docs).catch((err) => log.error("[admin] could not update the Google Sheet:", err?.message ?? err));
  };

  return {
    async bookings() {
      const col = await getBookings();
      const docs = await col.find({}).sort({ createdAt: -1 }).limit(MAX_BOOKINGS).toArray();
      return reply(200, { bookings: docs.map(bookingForAdmin), limit: MAX_BOOKINGS });
    },

    submissions: () => submissions.list(),

    /** Sends every 1:1 session to the Google Sheet's "1:1 Sessions" tab (adds missing rows, refreshes the rest). */
    async syncSheet() {
      if (!sheet) return reply(503, { error: "The Google Sheet is not connected", code: "not_configured" });
      const col = await getBookings();
      const docs = await col.find({}).sort({ createdAt: 1 }).limit(MAX_BOOKINGS).toArray();
      try {
        const r = await sheet.syncBookings(docs);
        return reply(200, { ...r, total: docs.length });
      } catch (err) {
        if (err?.name !== "SheetError") throw err;
        return reply(err.code === "not_configured" ? 503 : 502, { error: err.message, code: err.code });
      }
    },
    importSheet: () => submissions.importFromSheet(),

    async getPlans() {
      return reply(200, await planStore.getPlansInfo());
    },

    async savePlans(body) {
      const r = await planStore.savePlans(body?.plans);
      if (r.error) return reply(400, { error: r.error });
      return reply(200, r);
    },

    async setMeeting(body = {}) {
      const bookingId = String(body.bookingId ?? "");
      if (!BOOKING_ID.test(bookingId)) return reply(400, { error: "Unknown booking id" });
      const { meeting, error } = validateMeeting(body, now());
      if (error) return reply(400, { error });
      const col = await getBookings();
      const r = await col.updateOne({ _id: bookingId }, { $set: { meeting } });
      if (!r.matchedCount) return reply(404, { error: "Booking not found" });
      const doc = await col.findOne({ _id: bookingId });
      copyToSheet([doc]);
      return reply(200, { booking: bookingForAdmin(doc) });
    },
  };
}

// ---------------- HTTP ----------------

/** The address of the visitor (the last X-Forwarded-For entry is the one added by Hostinger's proxy). */
export function clientIp(req) {
  const fwd = String(req.headers["x-forwarded-for"] ?? "").split(",").map((s) => s.trim()).filter(Boolean);
  return fwd.at(-1) || req.socket?.remoteAddress || "unknown";
}

export function makeAdminHandler({ auth, service, log = console }) {
  const routes = {
    "GET session": async () => reply(200, { ok: true }),
    "GET bookings": () => service.bookings(),
    "GET submissions": () => service.submissions(),
    "POST import-sheet": () => service.importSheet(),
    "POST sync-sheet": () => service.syncSheet(),
    "GET plans": () => service.getPlans(),
    "POST plans": (body) => service.savePlans(body),
    "POST meeting": (body) => service.setMeeting(body),
  };

  return async function admin(req, res) {
    res.setHeader("Cache-Control", "no-store");
    if (handleCors(req, res, ["GET", "POST"])) return;
    const action = new URL(req.url, "http://localhost").pathname.replace(/\/+$/, "").split("/").pop();

    if (action === "login") {
      if (req.method !== "POST") return res.status(405).json({ error: "Method not allowed" });
      const { status, json } = auth.login(readBody(req).password, clientIp(req));
      if (status === 401 || status === 429) log.error(`[admin] sign-in refused (${status}) from ${clientIp(req)}`);
      return res.status(status).json(json);
    }

    const route = routes[`${req.method} ${action}`];
    if (!route) return res.status(404).json({ error: "Not found" });
    if (!auth.configured()) return res.status(503).json({ error: "Admin is not set up: add ADMIN_PASSWORD to the server", code: "not_configured" });
    if (!auth.verify(req.headers.authorization)) return res.status(401).json({ error: "Please sign in again", code: "signed_out" });

    try {
      const { status, json } = await route(readBody(req));
      res.status(status).json(json);
    } catch (err) {
      log.error(`[admin] ${req.method} ${action}:`, err);
      res.status(500).json({ error: "Server error — the database may be unreachable. Try again in a minute." });
    }
  };
}

/** GET /api/plans — public prices + lengths for the website. */
export function makePlansHandler({ planStore, log = console }) {
  return async function plans(req, res) {
    if (handleCors(req, res, ["GET"])) return;
    try {
      const all = await planStore.getPlans();
      res.setHeader("Cache-Control", "public, max-age=30");
      const plans = Object.fromEntries(Object.entries(all).map(([id, p]) => [id, { amount: p.amount, minutes: p.minutes }]));
      res.status(200).json({ plans });
    } catch (err) {
      log.error("[plans]", err);
      res.status(503).json({ error: "Prices are not available right now" });
    }
  };
}
