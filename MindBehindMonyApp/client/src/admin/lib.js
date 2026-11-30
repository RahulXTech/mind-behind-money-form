/* Admin page helpers: server calls, formatting, CSV export. */
import { CONFIG } from "../config.js";

const TOKEN_KEY = "mbm-admin-token";

export const session = {
  load() { try { return sessionStorage.getItem(TOKEN_KEY) || ""; } catch (_) { return ""; } },
  save(token) { try { sessionStorage.setItem(TOKEN_KEY, token); } catch (_) {} },
  clear() { try { sessionStorage.removeItem(TOKEN_KEY); } catch (_) {} },
};

/** Calls the admin API. Throws an Error with .status and .code (e.g. "signed_out", "not_configured"). */
export async function api(path, { token, method = "GET", body } = {}) {
  if (!CONFIG.API_URL) throw Object.assign(new Error("API_URL is not set in src/config.js"), { code: "no_api" });
  let res;
  try {
    res = await fetch(CONFIG.API_URL.replace(/\/+$/, "") + path, {
      method,
      headers: {
        ...(body !== undefined ? { "Content-Type": "application/json" } : {}),
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
  } catch (_) {
    throw Object.assign(new Error("Could not reach the server. Check your internet connection and try again."), { code: "network" });
  }
  const json = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error(json.error || `Server responded ${res.status}`), { status: res.status, code: json.code });
  return json;
}

export const inr = (n) => "₹" + Number(n || 0).toLocaleString("en-IN");

export function fmtDateTime(iso) {
  if (!iso) return "";
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? String(iso) : d.toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short" });
}

export function fmtDate(iso) {
  if (!iso) return "";
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? String(iso) : d.toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" });
}

/** ISO → value for <input type="datetime-local"> (local time). */
export function toLocalInput(iso) {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  const p = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
}

/** <input type="datetime-local"> value (local time) → ISO string, "" when empty. */
export const fromLocalInput = (v) => (v ? new Date(v).toISOString() : "");

/** WhatsApp chat link for "+91 98765 43210"; text is optional. */
export function whatsappLink(mobile, text = "") {
  const digits = String(mobile || "").replace(/\D/g, "");
  if (!digits) return "";
  return `https://wa.me/${digits}${text ? `?text=${encodeURIComponent(text)}` : ""}`;
}

/** Same person? Email (case-insensitive) or phone digits match. */
export function samePerson(a, b) {
  const email = (x) => String(x?.email || "").trim().toLowerCase();
  const phone = (x) => String(x?.mobile || "").replace(/\D/g, "").slice(-10);
  return (email(a) && email(a) === email(b)) || (phone(a).length === 10 && phone(a) === phone(b));
}

export const matches = (q, ...fields) => {
  const s = q.trim().toLowerCase();
  if (!s) return true;
  const digits = s.replace(/\D/g, "");
  return fields.some((f) => {
    const v = String(f ?? "").toLowerCase();
    return v.includes(s) || (digits.length >= 4 && v.replace(/\D/g, "").includes(digits));
  });
};

/** Downloads rows as a CSV file Excel / Google Sheets open correctly (UTF-8 BOM, formula injection blocked). */
export function downloadCsv(filename, columns, rows) {
  const cell = (v) => {
    let s = String(v ?? "");
    if (/^[=+\-@\t\r]/.test(s)) s = "'" + s;
    return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const lines = [columns.map(([, label]) => cell(label)).join(",")]
    .concat(rows.map((r) => columns.map(([get]) => cell(typeof get === "function" ? get(r) : r[get])).join(",")));
  const blob = new Blob(["﻿" + lines.join("\r\n")], { type: "text/csv;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const a = Object.assign(document.createElement("a"), { href: url, download: filename });
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export const MEETING_STATUS = {
  "": { label: "Not scheduled", tone: "warn" },
  scheduled: { label: "Scheduled", tone: "info" },
  completed: { label: "Completed", tone: "ok" },
  cancelled: { label: "Cancelled", tone: "muted" },
  "no-show": { label: "No-show", tone: "bad" },
};

/** "Not scheduled" | "Upcoming" | "Overdue" … for a booking's meeting. */
export function meetingState(b, now = Date.now()) {
  const m = b.meeting;
  if (!m || (!m.status && !m.at)) return { key: "", label: "Not scheduled", tone: "warn" };
  if (m.status === "scheduled" && m.at) {
    return new Date(m.at).getTime() >= now
      ? { key: "upcoming", label: "Upcoming", tone: "info" }
      : { key: "overdue", label: "Time passed", tone: "bad" };
  }
  const s = MEETING_STATUS[m.status] || MEETING_STATUS[""];
  return { key: m.status || "", label: s.label, tone: s.tone };
}
