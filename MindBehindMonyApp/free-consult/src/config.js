/* ================== CONFIG — free consultation website (free-consult.axamp.com) ==================
 * The connect form. Every form is saved in MongoDB through the shared server (API_URL) and copied to the Google Sheet.
 * Nothing on this website asks for money. The paid 1:1 session booking is a separate website (../paid-consult);
 * both use the same server + database.
 */
export const CONFIG = {
  // Google Apps Script Web App URL (see README.md): Google Sheet copy + e-mail alert for every form
  SCRIPT_URL: "https://script.google.com/macros/s/AKfycbyjWwYSPGqTpoYTECdkZybzZDqKIALBZFfl1twGNM1ews8mf88fVzyk3Qx-LPhUFwNWrA/exec",
  INSTAGRAM_URL: "", // e.g. "https://www.instagram.com/your_handle/"

  // The shared server (/server): saves the form in MongoDB.
  // For local testing against a local server: VITE_API_URL=http://localhost:3000 npm run dev
  API_URL: import.meta.env.VITE_API_URL || "https://resilient-pink-mosquito-19.hostingersite.com",
};
