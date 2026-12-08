/* ================== CONFIG — paid consultation website (consult.axamp.com) ==================
 * 1:1 session booking with Razorpay, and the admin page (/admin/).
 * The free connect form is a separate website (../free-consult → FREE_URL); both use the same server + database.
 */
export const CONFIG = {
  /* API_URL: address of the shared server in /server. It holds the Razorpay keys and the MongoDB link,
   *   creates the order, verifies the payment and saves the booking. This is the setting for real payments.
   * RAZORPAY_KEY_ID: only for a quick look at the Razorpay window WITHOUT the server (test key only):
   *   payments are not verified and nothing reaches MongoDB. Leave empty once API_URL is set.
   * Both empty → TEST MODE: no money is taken and the payment is simulated.
   */
  // For local testing against a local server: VITE_API_URL=http://localhost:3000 npm run dev
  API_URL: import.meta.env.VITE_API_URL || "https://resilient-pink-mosquito-19.hostingersite.com",
  RAZORPAY_KEY_ID: "",

  // The free website: the "free consultation" link opens it.
  // For local testing: VITE_FREE_URL=http://localhost:5174 npm run dev
  FREE_URL: import.meta.env.VITE_FREE_URL || "https://free-consult.axamp.com/",

  // Session plans and prices (₹). Labels are Hindi; translations live in translations.js.
  // These are only the starting values: the admin page changes them and the server has the current ones.
  SESSION_PLANS: [
    { id: "15min", minutes: 15, amount: 499, label: "15 मिनट", desc: "एक सवाल पर फ़ोकस्ड बात", icon: "timer" },
    { id: "45min", minutes: 45, amount: 999, label: "45 मिनट", desc: "पूरे बिज़नेस पर गहराई से बात और प्लान", icon: "hourglass-medium" },
  ],
};
