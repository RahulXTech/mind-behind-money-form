// HTTP handlers (Vercel-style req/res) around the booking service, the webhook processor and the admin API.
import { clientIp, makeAdminAuth, makeAdminHandler, makeAdminService, makePlansHandler } from "./admin.js";
import { bookings, settings, submissions } from "./db.js";
import { handleCors, readBody } from "./http.js";
import { makeBookingService } from "./payments.js";
import { makePlanStore } from "./plans.js";
import { razorpayFromEnv } from "./razorpay.js";
import { makeSheetReader } from "./sheet.js";
import { makeRateLimiter, makeSubmissionService } from "./submissions.js";
import { makeWebhookProcessor } from "./webhook.js";

/** @param {object} [extra] { admin, plans } from makeAdminHandler / makePlansHandler; { submissions } from makeSubmissionService */
export function makeHandlers(service, processWebhook, extra = {}) {
  const formLimit = extra.formLimit ?? makeRateLimiter();
  const wrap = (fn) => async (req, res) => {
    if (handleCors(req, res)) return;
    const { status, json } = await fn(readBody(req));
    res.status(status).json(json);
  };
  return {
    createOrder: wrap(service.createOrder),
    verifyPayment: wrap(service.verifyCheckout),
    // Server-to-server from Razorpay: no CORS. Needs req.rawBody (the exact bytes Razorpay signed).
    async razorpayWebhook(req, res) {
      if (!processWebhook) return res.status(404).json({ error: "Not found" });
      if (req.method !== "POST") return res.status(405).json({ error: "Method not allowed" });
      const rawBody = Buffer.isBuffer(req.rawBody) ? req.rawBody : typeof req.rawBody === "string" ? Buffer.from(req.rawBody, "utf8") : null;
      const { status, json } = await processWebhook({
        rawBody,
        signature: req.headers["x-razorpay-signature"],
        eventId: req.headers["x-razorpay-event-id"],
      });
      res.status(status).json(json);
    },
    // Website form → MongoDB. Limited per address so a script can't flood the database.
    async submitForm(req, res) {
      if (!extra.submissions) return res.status(404).json({ error: "Not found" });
      if (handleCors(req, res)) return;
      if (!formLimit(clientIp(req))) return res.status(429).json({ error: "Too many forms from this connection. Please try again later." });
      const { status, json } = await extra.submissions.submit(readBody(req));
      res.status(status).json(json);
    },
    admin: extra.admin,
    plans: extra.plans,
  };
}

let defaults = null;
/** Handlers wired to the real Razorpay account and MongoDB (settings from environment variables). */
export function defaultHandlers() {
  if (!defaults) {
    const planStore = makePlanStore({ getSettings: settings });
    const sheet = makeSheetReader();
    const service = makeBookingService({
      getRazorpay: razorpayFromEnv,
      getBookings: bookings,
      getPlans: planStore.getPlans,
      // Every new paid session is also copied to the Google Sheet ("1:1 Sessions" tab) when the Sheet is connected
      onConfirmed: (doc) => (sheet.configured() ? sheet.syncBookings([doc]) : undefined),
    });
    const processWebhook = makeWebhookProcessor({
      service,
      getSecrets: () => ({ webhookSecret: process.env.RAZORPAY_WEBHOOK_SECRET, keySecret: process.env.RAZORPAY_KEY_SECRET }),
    });
    const forms = makeSubmissionService({ getSubmissions: submissions, sheet });
    defaults = makeHandlers(service, processWebhook, {
      submissions: forms,
      admin: makeAdminHandler({
        auth: makeAdminAuth(),
        service: makeAdminService({ getBookings: bookings, planStore, submissions: forms, sheet }),
      }),
      plans: makePlansHandler({ planStore }),
    });
  }
  return defaults;
}
