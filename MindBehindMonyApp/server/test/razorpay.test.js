// Razorpay client: signature formula, auth, error and timeout handling.
import { test } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import { createRazorpay, describeRazorpayEnv, keyMode, RazorpayError } from "../lib/razorpay.js";
import { fakeRazorpayApi } from "./fakes.js";

test("signature check follows Razorpay's documented formula: HMAC_SHA256(order_id + '|' + payment_id, key_secret)", () => {
  const rzp = createRazorpay({ keyId: "rzp_test_x", keySecret: "s3cr3t", fetchImpl: async () => {} });
  const good = crypto.createHmac("sha256", "s3cr3t").update("order_ABC123|pay_DEF456").digest("hex");
  assert.equal(rzp.isValidSignature("order_ABC123", "pay_DEF456", good), true);
  assert.equal(rzp.isValidSignature("order_ABC123", "pay_OTHER1", good), false);
  assert.equal(rzp.isValidSignature("order_ABC123", "pay_DEF456", good.toUpperCase()), false);
  assert.equal(rzp.isValidSignature("order_ABC123", "pay_DEF456", ""), false);
  assert.equal(rzp.isValidSignature("order_ABC123", "pay_DEF456", undefined), false);
});

test("missing keys fail fast", () => {
  assert.throws(() => createRazorpay({ keyId: "", keySecret: "x" }), /not set/);
  assert.throws(() => createRazorpay({ keyId: "x", keySecret: "" }), /not set/);
});

test("wrong Key Secret → RazorpayError 401", async () => {
  const api = fakeRazorpayApi();
  const rzp = createRazorpay({ keyId: api.keyId, keySecret: "wrong", fetchImpl: api.fetchImpl });
  await assert.rejects(rzp.createOrder({ amountPaise: 49900, receipt: "r" }), (e) => e instanceof RazorpayError && e.status === 401);
});

test("timeout → RazorpayError code 'timeout' within the limit", async () => {
  const api = fakeRazorpayApi();
  api.state.mode = "timeout";
  const rzp = createRazorpay({ keyId: api.keyId, keySecret: api.keySecret, fetchImpl: api.fetchImpl, timeoutMs: 40 });
  const t0 = Date.now();
  await assert.rejects(rzp.fetchPayment("pay_ABCDEF123"), (e) => e instanceof RazorpayError && e.code === "timeout");
  assert.ok(Date.now() - t0 < 1000);
});

test("network failure → RazorpayError code 'unreachable'", async () => {
  const api = fakeRazorpayApi();
  api.state.mode = "network";
  const rzp = createRazorpay({ keyId: api.keyId, keySecret: api.keySecret, fetchImpl: api.fetchImpl });
  await assert.rejects(rzp.fetchOrder("order_ABCDEF123"), (e) => e instanceof RazorpayError && e.code === "unreachable");
});

// ---- Safe credentials diagnostic ----
const SECRET = "Sup3rS3cretValue123456ab";
const noSecret = (obj) => assert.ok(!JSON.stringify(obj).includes(SECRET) && !JSON.stringify(obj).includes("Sup3r"), "secret leaked");

test("diagnostic: well-formed test / live keys → configured, mode reported, no problems", () => {
  for (const [id, mode] of [["rzp_test_ABCDEFGHIJKLMN", "test"], ["rzp_live_ABCDEFGHIJKLMN", "live"]]) {
    const d = describeRazorpayEnv({ RAZORPAY_KEY_ID: id, RAZORPAY_KEY_SECRET: SECRET });
    assert.deepEqual(d.public, { keyIdSet: true, keySecretSet: true, mode, configured: true });
    assert.deepEqual(d.problems, []);
    noSecret(d);
  }
});

test("diagnostic: missing / empty / whitespace-only values", () => {
  for (const env of [{}, { RAZORPAY_KEY_ID: "", RAZORPAY_KEY_SECRET: "" }, { RAZORPAY_KEY_ID: "  ", RAZORPAY_KEY_SECRET: "\n" }]) {
    const d = describeRazorpayEnv(env);
    assert.deepEqual(d.public, { keyIdSet: false, keySecretSet: false, mode: "missing", configured: false });
    assert.ok(d.problems.some((p) => p.includes("RAZORPAY_KEY_ID is missing")));
    assert.ok(d.problems.some((p) => p.includes("RAZORPAY_KEY_SECRET is missing")));
  }
});

test("diagnostic: surrounding whitespace is reported but still counts as configured (it is trimmed)", () => {
  const d = describeRazorpayEnv({ RAZORPAY_KEY_ID: " rzp_test_ABCDEFGHIJKLMN\n", RAZORPAY_KEY_SECRET: `${SECRET}\r\n` });
  assert.deepEqual(d.public, { keyIdSet: true, keySecretSet: true, mode: "test", configured: true });
  assert.equal(d.problems.length, 2);
  noSecret(d);
});

test("diagnostic: quotes, inner spaces, bad prefix, swapped or duplicated values → not configured", () => {
  const cases = [
    [{ RAZORPAY_KEY_ID: '"rzp_test_ABCDEFGHIJKLMN"', RAZORPAY_KEY_SECRET: SECRET }, /KEY_ID is wrapped in quote/],
    [{ RAZORPAY_KEY_ID: "rzp_test_ABCDEFGHIJKLMN", RAZORPAY_KEY_SECRET: `'${SECRET}'` }, /KEY_SECRET is wrapped in quote/],
    [{ RAZORPAY_KEY_ID: "rzp_test_ABCDEFGHIJKLMN", RAZORPAY_KEY_SECRET: "Sup3r S3cret" }, /KEY_SECRET contains a space/],
    [{ RAZORPAY_KEY_ID: "ABCDEFGHIJKLMN", RAZORPAY_KEY_SECRET: SECRET }, /does not start with rzp_test_ or rzp_live_/],
    [{ RAZORPAY_KEY_ID: SECRET, RAZORPAY_KEY_SECRET: "rzp_test_ABCDEFGHIJKLMN" }, /looks like a Key ID/],
    [{ RAZORPAY_KEY_ID: "rzp_test_ABCDEFGHIJKLMN", RAZORPAY_KEY_SECRET: "rzp_test_ABCDEFGHIJKLMN" }, /same as RAZORPAY_KEY_ID/],
  ];
  for (const [env, re] of cases) {
    const d = describeRazorpayEnv(env);
    assert.equal(d.public.configured, false, re.source);
    assert.ok(d.problems.some((p) => re.test(p)), re.source);
    assert.ok(!JSON.stringify(d).includes("Sup3r"), "secret leaked");
  }
});

test("keyMode: only the prefix is used", () => {
  assert.equal(keyMode("rzp_test_X"), "test");
  assert.equal(keyMode(" rzp_live_X "), "live");
  assert.equal(keyMode("abc"), "unknown");
  assert.equal(keyMode(undefined), "missing");
});

test("401 error names the env variables and the Key ID mode, never the secret", async () => {
  const api = fakeRazorpayApi();
  const rzp = createRazorpay({ keyId: api.keyId, keySecret: SECRET, fetchImpl: api.fetchImpl });
  await assert.rejects(rzp.createOrder({ amountPaise: 49900, receipt: "r" }), (e) => {
    assert.equal(e.status, 401);
    assert.match(e.message, /RAZORPAY_KEY_ID \/ RAZORPAY_KEY_SECRET \(Key ID mode: test\)/);
    assert.ok(!e.message.includes(SECRET) && !e.message.includes(api.keyId));
    return true;
  });
});
