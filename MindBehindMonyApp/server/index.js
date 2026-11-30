// Start file for Hostinger (Node.js app) or any Node host: `npm start`. Listens on PORT (default 3000).
// Settings come from environment variables (see .env.example); a local server/.env file is read if present.
import fs from "node:fs";
import { createApp } from "./app.js";
import { defaultHandlers } from "./lib/handlers.js";
import { describeRazorpayEnv } from "./lib/razorpay.js";
import { MIN_PASSWORD_LENGTH } from "./lib/admin.js";
import { sheetConfigFromEnv } from "./lib/sheet.js";

// Load server/.env for local runs (real environment variables win)
try {
  for (const line of fs.readFileSync(new URL("./.env", import.meta.url), "utf8").split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z_][A-Z0-9_]*)\s*=\s*(.*)\s*$/);
    if (m && !(m[1] in process.env)) process.env[m[1]] = m[2];
  }
} catch (_) {}

// Safe Razorpay settings check (booleans + test/live mode only, never the secret) in the log and on GET /api/health
const rzp = describeRazorpayEnv();
const yesNo = (b) => (b ? "yes" : "no");
console.log(`Razorpay credentials: Key ID set=${yesNo(rzp.public.keyIdSet)}, Key Secret set=${yesNo(rzp.public.keySecretSet)}, mode=${rzp.public.mode}, configured=${yesNo(rzp.public.configured)}`);
for (const p of rzp.problems) console.error(`Razorpay credentials problem: ${p}`);

const port = Number(process.env.PORT) || 3000;
// Also reports (yes/no only) whether the admin page and its Google Sheet connection are set up
const adminSetup = () => ({
  admin: {
    passwordSet: String(process.env.ADMIN_PASSWORD ?? "").trim().length >= MIN_PASSWORD_LENGTH,
    sheetConnected: sheetConfigFromEnv().configured,
  },
});
createApp(defaultHandlers(), { diagnostics: () => ({ razorpay: describeRazorpayEnv().public, ...adminSetup() }) })
  .listen(port, () => console.log(`Mind Behind Money API listening on ${port}`));
