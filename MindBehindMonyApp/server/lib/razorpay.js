// Razorpay REST client (no SDK): orders, payments, checkout signature check.
// All calls use the Key Secret from the server's environment and time out (RAZORPAY_TIMEOUT_MS, default 10 s).
import crypto from "node:crypto";

export class RazorpayError extends Error {
  constructor(message, { status = 0, code = "api_error" } = {}) {
    super(message);
    this.name = "RazorpayError";
    this.status = status;
    this.code = code;
  }
}

export function createRazorpay({ keyId, keySecret, fetchImpl = globalThis.fetch, timeoutMs = 10_000, baseUrl = "https://api.razorpay.com/v1" }) {
  if (!keyId || !keySecret) throw new Error("RAZORPAY_KEY_ID / RAZORPAY_KEY_SECRET are not set");
  const auth = "Basic " + Buffer.from(`${keyId}:${keySecret}`).toString("base64");

  async function call(method, path, body) {
    let res;
    try {
      res = await fetchImpl(baseUrl + path, {
        method,
        headers: { Authorization: auth, "Content-Type": "application/json" },
        body: body ? JSON.stringify(body) : undefined,
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch (err) {
      const timedOut = err?.name === "TimeoutError" || err?.name === "AbortError";
      throw new RazorpayError(timedOut ? `Razorpay ${method} ${path} timed out` : `Could not reach Razorpay: ${err?.message}`, { code: timedOut ? "timeout" : "unreachable" });
    }
    const data = await res.json().catch(() => null);
    if (!res.ok || !data) {
      // 401 = Razorpay rejected the Key ID / Key Secret pair. Say which mode the Key ID is (never the secret).
      const hint = res.status === 401 ? ` — Razorpay rejected the credentials; check RAZORPAY_KEY_ID / RAZORPAY_KEY_SECRET (Key ID mode: ${keyMode(keyId)})` : "";
      throw new RazorpayError(`Razorpay ${method} ${path} failed (${res.status}): ${data?.error?.description || "no details"}${hint}`, { status: res.status });
    }
    return data;
  }

  return {
    keyId,
    /** amountPaise is set by the server from the plan, never by the browser. */
    createOrder: ({ amountPaise, receipt, notes }) => call("POST", "/orders", { amount: amountPaise, currency: "INR", receipt, notes }),
    fetchOrder: (orderId) => call("GET", `/orders/${encodeURIComponent(orderId)}`),
    fetchPayment: (paymentId) => call("GET", `/payments/${encodeURIComponent(paymentId)}`),
    /** Checkout signature: HMAC-SHA256("<order_id>|<payment_id>", Key Secret), hex. */
    isValidSignature(orderId, paymentId, signature) {
      const expected = crypto.createHmac("sha256", keySecret).update(`${orderId}|${paymentId}`).digest("hex");
      const a = Buffer.from(expected);
      const b = Buffer.from(String(signature ?? ""));
      return a.length === b.length && crypto.timingSafeEqual(a, b);
    },
  };
}

/** "test" | "live" | "unknown" (set but not a Razorpay Key ID) | "missing". */
export function keyMode(keyId) {
  const id = String(keyId ?? "").trim();
  if (!id) return "missing";
  if (id.startsWith("rzp_test_")) return "test";
  if (id.startsWith("rzp_live_")) return "live";
  return "unknown";
}

/**
 * Safe description of the Razorpay settings: booleans, the Key ID's mode and a list of problems.
 * Never contains any part of the Key Secret (nor of the Key ID beyond its rzp_test_ / rzp_live_ prefix).
 *   public   → { keyIdSet, keySecretSet, mode, configured }   (also served on GET /api/health)
 *   problems → e.g. ["RAZORPAY_KEY_SECRET has spaces or line breaks around it (ignored)"]  (server log only)
 */
export function describeRazorpayEnv(env = process.env) {
  const rawId = env.RAZORPAY_KEY_ID ?? "";
  const rawSecret = env.RAZORPAY_KEY_SECRET ?? "";
  const id = rawId.trim();
  const secret = rawSecret.trim();
  const mode = keyMode(id);
  const problems = [];
  const quoted = (v) => /^["'].*["']$/.test(v);

  if (!id) problems.push("RAZORPAY_KEY_ID is missing or empty");
  if (!secret) problems.push("RAZORPAY_KEY_SECRET is missing or empty");
  if (id && rawId !== id) problems.push("RAZORPAY_KEY_ID has spaces or line breaks around it (ignored)");
  if (secret && rawSecret !== secret) problems.push("RAZORPAY_KEY_SECRET has spaces or line breaks around it (ignored)");
  if (quoted(id)) problems.push("RAZORPAY_KEY_ID is wrapped in quote marks — remove them");
  if (quoted(secret)) problems.push("RAZORPAY_KEY_SECRET is wrapped in quote marks — remove them");
  if (/\s/.test(id)) problems.push("RAZORPAY_KEY_ID contains a space or line break");
  if (/\s/.test(secret)) problems.push("RAZORPAY_KEY_SECRET contains a space or line break");
  if (id && mode === "unknown" && !quoted(id)) problems.push("RAZORPAY_KEY_ID does not start with rzp_test_ or rzp_live_");
  if (/^["']?rzp_(test|live)_/.test(secret)) problems.push("RAZORPAY_KEY_SECRET looks like a Key ID (rzp_…) — the two values may be swapped or duplicated");
  if (secret && secret === id) problems.push("RAZORPAY_KEY_SECRET is the same as RAZORPAY_KEY_ID");

  return {
    public: { keyIdSet: Boolean(id), keySecretSet: Boolean(secret), mode, configured: problems.length === 0 || problems.every((p) => p.endsWith("(ignored)")) },
    problems,
  };
}

let fromEnv = null;
/** The client configured from environment variables (created on first use). Surrounding whitespace is ignored. */
export function razorpayFromEnv() {
  fromEnv ??= createRazorpay({
    keyId: process.env.RAZORPAY_KEY_ID?.trim(),
    keySecret: process.env.RAZORPAY_KEY_SECRET?.trim(),
    timeoutMs: Number(process.env.RAZORPAY_TIMEOUT_MS) || 10_000,
  });
  return fromEnv;
}
