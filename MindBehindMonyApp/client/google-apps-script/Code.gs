/**
 * Mind Behind Money — Connect form → Google Sheet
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





