/**
 * Mind Behind Money — Google Sheet copy of the website data (MongoDB on the server is the real record)
 *   "Responses" tab     ← website form (sent by the website)
 *   "1:1 Sessions" tab  ← paid 1:1 sessions (sent by the payment server, needs ADMIN_READ_TOKEN in Script properties)
 *
 * Paste this whole file into: Google Sheet → Extensions → Apps Script → Code.gs
 * Then Deploy → New deployment → Web app (Execute as: Me, Who has access: Anyone).
 * Full steps are in README.md.
 */

const SHEET_NAME = "Responses";

// Optional: put your email here to get an email for every new submission.
// Leave empty ("") to turn notifications off.
const NOTIFY_EMAIL = "";

// [form field key, column heading in the sheet, max length]
const FIELDS = [
  ["name",            "नाम",                          80],
  ["mobile",          "फ़ोन / WhatsApp",               25],
  ["email",           "ईमेल",                         120],
  ["city",            "शहर",                          60],
  ["help",            "किस चीज़ में मदद चाहिए",          300],
  ["businessName",    "बिज़नेस का नाम",                 100],
  ["businessType",    "बिज़नेस टाइप",                   100],
  ["industry",        "इंडस्ट्री",                      100],
  ["businessAge",     "बिज़नेस कितना पुराना है",          60],
  ["social",          "सोशल मीडिया हैंडल",               150],
  ["website",         "वेबसाइट",                        150],
  ["revenue",         "मंथली रेवेन्यू",                   60],
  ["marketingSpend",  "अभी मार्केटिंग ख़र्च / महीना",       60],
  ["marketingBudget", "आगे मार्केटिंग बजट",               60],
  ["problem",         "सबसे बड़ी परेशानी",                 170],
  ["goal",            "अगले 3 महीने का लक्ष्य",            300],
  ["startWhen",       "कब से शुरू करना चाहते हैं",          60],
  ["heardFrom",       "कहाँ से पता चला",                  100],
  ["callTime",        "कॉल का सही टाइम",                  30],
  ["source",          "Source",                        200],
  ["userAgent",       "Device",                        300],
];

const HEADERS = ["Timestamp"].concat(FIELDS.map((f) => f[1]));

function doPost(e) {
  const lock = LockService.getScriptLock();
  lock.tryLock(10000);

  try {
    const p = (e && e.parameter) || {};
    // From the payment server (not the website): paid 1:1 sessions → the "1:1 Sessions" tab
    if (p.action === "sync-bookings") return syncBookings_(p);

    const values = FIELDS.map(([key, , max]) => clean_(p[key], max));
    const get = (key) => values[FIELDS.findIndex((f) => f[0] === key)];

    if (!get("name") || !get("mobile") || !get("email")) {
      return json_({ result: "error", error: "Missing required fields" });
    }

    getSheet_().appendRow([new Date()].concat(values));

    if (NOTIFY_EMAIL) {
      const body = FIELDS.slice(0, -2) // skip Source/Device
        .map(([, label], i) => label + ": " + (values[i] || "—"))
        .join("\n");
      MailApp.sendEmail({
        to: NOTIFY_EMAIL,
        subject: "नई लीड: " + get("name") + " (" + (get("city") || "शहर नहीं बताया") + ")",
        body: body,
        replyTo: get("email").replace(/^'/, ""),
      });
    }

    return json_({ result: "success" });
  } catch (err) {
    return json_({ result: "error", error: String(err) });
  } finally {
    lock.releaseLock();
  }
}

// Without parameters: lets you open the Web App URL in a browser to check it's live.
// ?action=list&token=…: returns every submission (newest first) to the admin page's server. The token must equal the
// Script property ADMIN_READ_TOKEN (Project Settings → Script properties); it is never stored in this file.
const MAX_ROWS = 5000;

function doGet(e) {
  const p = (e && e.parameter) || {};
  if (p.action !== "list") {
    return json_({ result: "ok", message: "Mind Behind Money form endpoint is running." });
  }

  const expected = String(PropertiesService.getScriptProperties().getProperty("ADMIN_READ_TOKEN") || "");
  if (expected.length < 24) return json_({ result: "error", error: "no_token" });
  if (!sameText_(String(p.token || ""), expected)) return json_({ result: "error", error: "unauthorized" });

  const sheet = getSheet_();
  const lastRow = sheet.getLastRow();
  const total = Math.max(0, lastRow - 1);
  if (!total) return json_({ result: "ok", total: 0, rows: [] });

  const count = Math.min(total, MAX_ROWS);
  const firstRow = lastRow - count + 1; // the newest rows are at the bottom
  const values = sheet.getRange(firstRow, 1, count, HEADERS.length).getValues();
  const keys = ["timestamp"].concat(FIELDS.map((f) => f[0]));

  const rows = values.reverse().map((row) => {
    const out = {};
    keys.forEach((key, i) => {
      const v = row[i];
      out[key] = v instanceof Date ? v.toISOString() : String(v === null || v === undefined ? "" : v).replace(/^'/, "");
    });
    return out;
  });
  return json_({ result: "ok", total: total, rows: rows });
}

// ---------------- 1:1 sessions (separate tab) ----------------
// The payment server sends every paid session here (and again when its meeting time changes). MongoDB stays the
// real record; this tab is a copy to read in Google Sheets. One row per booking: an existing Booking ID is updated.
const BOOKING_SHEET = "1:1 Sessions";
// [key sent by the server, column heading, max length]
const BOOKING_FIELDS = [
  ["paidAt",        "Paid on",          40],
  ["id",            "Booking ID",       40],
  ["name",          "Name",             80],
  ["mobile",        "Phone / WhatsApp", 25],
  ["email",         "Email",            120],
  ["minutes",       "Session (min)",    10],
  ["amount",        "Amount (₹)",       12],
  ["topic",         "Topic",            300],
  ["language",      "Language",         10],
  ["meetingAt",     "Meeting time",     40],
  ["meetingStatus", "Meeting status",   20],
  ["meetingNote",   "Meeting note",     500],
  ["paymentId",     "Payment ID",       60],
  ["orderId",       "Order ID",         60],
  ["method",        "Method",           30],
];
const BOOKING_HEADERS = BOOKING_FIELDS.map((f) => f[1]);
const DATE_KEYS = { paidAt: true, meetingAt: true };

function syncBookings_(p) {
  const expected = String(PropertiesService.getScriptProperties().getProperty("ADMIN_READ_TOKEN") || "");
  if (expected.length < 24) return json_({ result: "error", error: "no_token" });
  if (!sameText_(String(p.token || ""), expected)) return json_({ result: "error", error: "unauthorized" });

  let list;
  try { list = JSON.parse(p.bookings || "[]"); } catch (err) { return json_({ result: "error", error: "bad_json" }); }
  if (!Array.isArray(list)) return json_({ result: "error", error: "bad_json" });

  const sheet = getBookingSheet_();
  const lastRow = sheet.getLastRow();
  const ids = lastRow > 1 ? sheet.getRange(2, 2, lastRow - 1, 1).getValues().map((r) => String(r[0])) : [];
  const rowOf = {};
  ids.forEach((id, i) => { rowOf[id] = i + 2; });

  let added = 0, updated = 0;
  list.slice(0, 1000).forEach((b) => {
    if (!b || !/^MBM-\d{8}-[A-Z0-9]{4}$/.test(String(b.id))) return;
    const row = BOOKING_FIELDS.map(([key, , max]) => {
      if (DATE_KEYS[key]) { const d = b[key] ? new Date(b[key]) : null; return d && !isNaN(d.getTime()) ? d : ""; }
      if (key === "minutes" || key === "amount") { const n = Number(b[key]); return isFinite(n) ? n : ""; }
      return clean_(b[key], max);
    });
    if (rowOf[b.id]) {
      sheet.getRange(rowOf[b.id], 1, 1, row.length).setValues([row]);
      updated++;
    } else {
      sheet.appendRow(row);
      rowOf[b.id] = sheet.getLastRow();
      added++;
    }
  });
  return json_({ result: "ok", added: added, updated: updated });
}

function getBookingSheet_() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  let sheet = ss.getSheetByName(BOOKING_SHEET);
  if (!sheet) sheet = ss.insertSheet(BOOKING_SHEET);
  if (sheet.getLastRow() === 0) {
    sheet.appendRow(BOOKING_HEADERS);
    sheet.getRange(1, 1, 1, BOOKING_HEADERS.length)
      .setFontWeight("bold").setBackground("#2A7470").setFontColor("#FFFFFF").setWrap(true);
    sheet.setFrozenRows(1);
    sheet.setFrozenColumns(3);
    sheet.getRange("A:A").setNumberFormat("dd-mmm-yyyy hh:mm am/pm");
    sheet.getRange("J:J").setNumberFormat("dd-mmm-yyyy hh:mm am/pm");
    sheet.getRange("D:D").setNumberFormat("@");
  }
  return sheet;
}

// Compares two strings without stopping at the first difference.
function sameText_(a, b) {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

function getSheet_() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  let sheet = ss.getSheetByName(SHEET_NAME);
  if (!sheet) sheet = ss.insertSheet(SHEET_NAME);

  if (sheet.getLastRow() === 0) {
    sheet.appendRow(HEADERS);
    sheet.getRange(1, 1, 1, HEADERS.length)
      .setFontWeight("bold").setBackground("#2A7470").setFontColor("#FFFFFF").setWrap(true);
    sheet.setFrozenRows(1);
    sheet.setFrozenColumns(2);
    sheet.setColumnWidth(1, 150);
    sheet.getRange("A:A").setNumberFormat("dd-mmm-yyyy hh:mm am/pm");
    sheet.getRange("C:C").setNumberFormat("@"); // keep "+91 98765..." as text
  }
  return sheet;
}

// Trims input and blocks spreadsheet formula injection (=, +, -, @ at start).
function clean_(value, maxLen) {
  let v = String(value || "").trim().slice(0, maxLen);
  if (/^[=+\-@]/.test(v)) v = "'" + v;
  return v;
}

function json_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}





