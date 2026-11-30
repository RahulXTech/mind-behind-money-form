// MongoDB schemas — one collection per kind of data, each with its own $jsonSchema (database "mindbehindmoney"):
//
//   submissions  website form (one document per form sent)                 ← POST /api/submit-form
//   bookings     paid 1:1 sessions (payment + meeting time)                ← payment confirmation / admin page
//   settings     admin settings (document "plans": session prices/lengths)  ← admin page
//
// db.js attaches these to the collections when the server starts (visible in Atlas → collection → Validation).
// validationAction "warn": MongoDB logs a document that does not match instead of refusing it, so a paid booking can
// never be lost because of a schema detail. The server code and tests (test/schemas.test.js) keep documents valid.

const str = (maxLength) => ({ bsonType: "string", ...(maxLength && { maxLength }) });
const date = { bsonType: "date" };
const num = { bsonType: "number" };

const FORM_FIELDS = {
  name: str(80), mobile: str(25), email: str(120), city: str(60), help: str(300), businessName: str(100),
  businessType: str(100), industry: str(100), businessAge: str(60), social: str(150), website: str(150),
  revenue: str(60), marketingSpend: str(60), marketingBudget: str(60), problem: str(170), goal: str(300),
  startWhen: str(60), heardFrom: str(100), callTime: str(30), source: str(200), userAgent: str(300),
  language: { enum: ["", "hi", "hinglish", "en"], description: "language the visitor used; answers are stored in English" },
};

export const SCHEMAS = {
  submissions: {
    bsonType: "object",
    title: "Website form submission",
    required: ["_id", "createdAt", "origin", "name", "mobile", "email"],
    additionalProperties: false,
    properties: {
      _id: { bsonType: "string", pattern: "^(SUB|SHEET)-[0-9A-Z-]+$", description: "SUB-… (website) or SHEET-… (imported)" },
      createdAt: date,
      origin: { enum: ["website", "google-sheet"], description: "where the form came from" },
      ...FORM_FIELDS,
    },
  },

  bookings: {
    bsonType: "object",
    title: "Paid 1:1 session",
    required: ["_id", "id", "createdAt", "plan", "name", "mobile", "email", "minutes", "amount", "currency", "payment"],
    properties: {
      _id: { bsonType: "string", pattern: "^MBM-[0-9]{8}-[A-Z0-9]{4}$" },
      id: { bsonType: "string", pattern: "^MBM-[0-9]{8}-[A-Z0-9]{4}$" },
      createdAt: date,
      plan: str(20),
      name: str(80),
      mobile: str(24),
      email: str(120),
      topic: str(300),
      language: str(10),
      preferredDate: str(10),
      timeSlot: str(20),
      minutes: num,
      amount: num,
      currency: { enum: ["INR"] },
      payment: {
        bsonType: "object",
        required: ["status", "provider", "orderId", "paymentId", "paidAt"],
        properties: {
          status: { enum: ["paid"] },
          provider: { enum: ["razorpay"] },
          orderId: { bsonType: "string", pattern: "^order_" },
          paymentId: { bsonType: "string", pattern: "^pay_" },
          method: { bsonType: "string" },
          paidAt: date,
        },
      },
      meeting: {
        bsonType: ["object", "null"],
        properties: {
          at: { bsonType: ["date", "null"] },
          status: { enum: ["", "scheduled", "completed", "cancelled", "no-show"] },
          note: str(500),
          updatedAt: date,
        },
      },
    },
  },

  settings: {
    bsonType: "object",
    title: "Admin settings",
    required: ["_id"],
    properties: {
      _id: { enum: ["plans"] },
      plans: {
        bsonType: "object",
        additionalProperties: {
          bsonType: "object",
          required: ["minutes", "amount"],
          properties: { minutes: num, amount: num },
        },
      },
      updatedAt: date,
    },
  },
};

/**
 * Attaches each schema to its collection: creates the collection with it, or updates an existing one (collMod).
 * Never throws — a database user without the right to change collections only gets a log line.
 */
export async function applySchemas(db, log = console) {
  const opts = (name) => ({ validator: { $jsonSchema: SCHEMAS[name] }, validationLevel: "moderate", validationAction: "warn" });
  for (const name of Object.keys(SCHEMAS)) {
    try {
      const exists = (await db.listCollections({ name }, { nameOnly: true }).toArray()).length > 0;
      if (exists) await db.command({ collMod: name, ...opts(name) });
      else await db.createCollection(name, opts(name));
    } catch (err) {
      log.error(`[schemas] could not attach the "${name}" schema (data is still saved): ${err?.codeName || err?.message}`);
    }
  }
}
