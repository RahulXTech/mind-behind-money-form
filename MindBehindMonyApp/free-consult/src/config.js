/* ================== CONFIG — free consultation website (free-consult.axamp.com) ==================
 * The connect form. Every form is saved in MongoDB through the shared server (API_URL) and copied to the Google Sheet.
 * The paid 1:1 session booking is a separate website (../paid-consult → PAID_URL); both use the same server + database.
 */
export const CONFIG = {
  // Google Apps Script Web App URL (see README.md): Google Sheet copy + e-mail alert for every form
  SCRIPT_URL: "https://script.google.com/macros/s/AKfycbyjWwYSPGqTpoYTECdkZybzZDqKIALBZFfl1twGNM1ews8mf88fVzyk3Qx-LPhUFwNWrA/exec",
  INSTAGRAM_URL: "", // e.g. "https://www.instagram.com/your_handle/"

  // The shared server (/server): saves the form in MongoDB and has the current session prices.
  // For local testing against a local server: VITE_API_URL=http://localhost:3000 npm run dev
  API_URL: import.meta.env.VITE_API_URL || "https://resilient-pink-mosquito-19.hostingersite.com",

  // The paid website: the "Book a 1:1 meeting" card opens it.
  // For local testing: VITE_PAID_URL=http://localhost:5173 npm run dev
  PAID_URL: import.meta.env.VITE_PAID_URL || "https://consult.axamp.com/",

  // Starting prices shown on the "Book a 1:1 meeting" card until the server answers (GET /api/plans).
  SESSION_PLANS: [
    { id: "15min", minutes: 15, amount: 499 },
    { id: "45min", minutes: 45, amount: 999 },
  ],
};
