// Session plans. The server decides the price, never the browser (so nobody can change ₹499 to ₹1).
//
// PLANS holds the default price + length of each plan. The admin page can change both; the changed values are kept in
// MongoDB (collection "settings", document _id "plans") and read through makePlanStore(). The plan ids themselves are
// fixed: the website (src/config.js SESSION_PLANS) has one card per id.
//
// Every Razorpay order stores the price and length it was created with (order notes), so a price change never breaks
// a payment that is already in progress.
export const PLANS = Object.freeze({
  "15min": Object.freeze({ minutes: 15, amount: 499, name: "Short session" }),
  "45min": Object.freeze({ minutes: 45, amount: 999, name: "Deep-dive session" }),
});
export const SLOTS = ["सुबह", "दोपहर", "शाम"];

export const PLAN_LIMITS = Object.freeze({ minAmount: 1, maxAmount: 500_000, minMinutes: 5, maxMinutes: 480 });

const isInt = (v, min, max) => Number.isInteger(v) && v >= min && v <= max;

/** Checks an admin update { "15min": { amount, minutes }, ... }. Returns { plans } (all ids, defaults filled) or { error }. */
export function validatePlans(input, current = PLANS) {
  if (!input || typeof input !== "object" || Array.isArray(input)) return { error: "Send the plans as an object" };
  for (const id of Object.keys(input)) if (!Object.hasOwn(PLANS, id)) return { error: `Unknown plan: ${id}` };
  const plans = {};
  for (const id of Object.keys(PLANS)) {
    const next = { ...current[id], ...input[id] };
    const amount = Number(next.amount);
    const minutes = Number(next.minutes);
    if (!isInt(amount, PLAN_LIMITS.minAmount, PLAN_LIMITS.maxAmount)) {
      return { error: `Price for "${PLANS[id].name}" must be a whole number of rupees from ₹${PLAN_LIMITS.minAmount} to ₹${PLAN_LIMITS.maxAmount.toLocaleString("en-IN")}` };
    }
    if (!isInt(minutes, PLAN_LIMITS.minMinutes, PLAN_LIMITS.maxMinutes)) {
      return { error: `Length of "${PLANS[id].name}" must be a whole number of minutes from ${PLAN_LIMITS.minMinutes} to ${PLAN_LIMITS.maxMinutes}` };
    }
    plans[id] = { minutes, amount, name: PLANS[id].name };
  }
  return { plans };
}

/** Stored document → full plan list (unknown ids ignored, bad / missing values fall back to the defaults). */
function fromStored(stored) {
  const plans = {};
  for (const [id, def] of Object.entries(PLANS)) {
    const s = stored?.[id] ?? {};
    plans[id] = {
      minutes: isInt(s.minutes, PLAN_LIMITS.minMinutes, PLAN_LIMITS.maxMinutes) ? s.minutes : def.minutes,
      amount: isInt(s.amount, PLAN_LIMITS.minAmount, PLAN_LIMITS.maxAmount) ? s.amount : def.amount,
      name: def.name,
    };
  }
  return plans;
}

/**
 * Current plans, read from MongoDB and cached for a short time.
 * If the database cannot be read, the last known plans are used; with none known yet, it throws
 * (so a payment is never started at a price the admin has already changed).
 * @param {object} deps
 * @param {() => Promise<object>} deps.getSettings  MongoDB "settings" collection (findOne, updateOne)
 */
export function makePlanStore({ getSettings, ttlMs = 30_000, now = () => Date.now() }) {
  let cache = null; // { plans, updatedAt, at }

  async function load() {
    const col = await getSettings();
    const doc = await col.findOne({ _id: "plans" });
    cache = { plans: fromStored(doc?.plans), updatedAt: doc?.updatedAt ?? null, at: now() };
    return cache;
  }

  async function current() {
    if (cache && now() - cache.at < ttlMs) return cache;
    try {
      return await load();
    } catch (err) {
      if (cache) return cache;
      throw err;
    }
  }

  return {
    async getPlans() { return (await current()).plans; },
    /** For the admin page: plans + when they were last changed. Always reads the database. */
    async getPlansInfo() {
      const c = await load();
      return { plans: c.plans, updatedAt: c.updatedAt, limits: PLAN_LIMITS };
    },
    async savePlans(input) {
      const base = (await load()).plans;
      const { plans, error } = validatePlans(input, base);
      if (error) return { error };
      const stored = Object.fromEntries(Object.entries(plans).map(([id, p]) => [id, { minutes: p.minutes, amount: p.amount }]));
      const updatedAt = new Date();
      const col = await getSettings();
      await col.updateOne({ _id: "plans" }, { $set: { plans: stored, updatedAt } }, { upsert: true });
      cache = { plans, updatedAt, at: now() };
      return { plans, updatedAt, limits: PLAN_LIMITS };
    },
  };
}
