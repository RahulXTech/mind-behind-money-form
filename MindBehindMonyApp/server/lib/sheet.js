// Google Sheet connection, through the same Apps Script Web App the website form posts to (client/google-apps-script/Code.gs):
//   list()              → the form rows of the "Responses" tab (doGet action=list) — used once to import old forms
//   syncBookings(list)  → writes paid 1:1 sessions to the separate "1:1 Sessions" tab (doPost action=sync-bookings)
// MongoDB is the real record; the Sheet is a copy. The script only answers with the secret token, which lives in the
// Apps Script "Script properties" (ADMIN_READ_TOKEN) and in this server's SHEET_READ_TOKEN.
export class SheetError extends Error {
  constructor(message, { code = "sheet_error" } = {}) {
    super(message);
    this.name = "SheetError";
    this.code = code;
  }
}

export function sheetConfigFromEnv(env = process.env) {
  const url = (env.SHEET_API_URL || "").trim();
  const token = (env.SHEET_READ_TOKEN || "").trim();
  return { url, token, configured: /^https:\/\/script\.google\.com\/(a\/[\w.-]+\/)?macros\/s\/[\w-]+\/exec$/.test(url) && token.length >= 24 };
}

const iso = (d) => (d instanceof Date ? d.toISOString() : d || "");

/** A booking (MongoDB document or admin view) → the flat row the "1:1 Sessions" tab stores. */
export function bookingForSheet(b) {
  return {
    id: b.id ?? b._id,
    paidAt: iso(b.payment?.paidAt ?? b.createdAt),
    name: b.name ?? "",
    mobile: b.mobile ?? "",
    email: b.email ?? "",
    minutes: b.minutes ?? "",
    amount: b.amount ?? "",
    topic: b.topic ?? "",
    language: b.language ?? "",
    meetingAt: iso(b.meeting?.at),
    meetingStatus: b.meeting?.status ?? "",
    meetingNote: b.meeting?.note ?? "",
    paymentId: b.payment?.paymentId ?? "",
    orderId: b.payment?.orderId ?? "",
    method: b.payment?.method ?? "",
  };
}

const BATCH = 200;

/**
 * @param {object} cfg
 * @param {() => {url: string, token: string, configured: boolean}} cfg.getConfig
 */
export function makeSheetReader({ getConfig = sheetConfigFromEnv, fetchImpl = globalThis.fetch, timeoutMs = 20_000 } = {}) {
  const notConnected = () => new SheetError("The Google Sheet is not connected yet: set SHEET_API_URL and SHEET_READ_TOKEN on the server", { code: "not_configured" });
  function explain(data) {
    const unauthorized = data.error === "unauthorized";
    return new SheetError(
      unauthorized
        ? "The Google Sheet refused the token: SHEET_READ_TOKEN must equal ADMIN_READ_TOKEN in the Apps Script Script properties"
        : data.error === "no_token"
          ? "The Apps Script has no ADMIN_READ_TOKEN yet (Project Settings → Script properties)"
          : `Google Sheet error: ${String(data.error || "unknown").slice(0, 200)} — is the newest Code.gs deployed (Deploy → Manage deployments → New version)?`,
      { code: unauthorized ? "unauthorized" : "sheet_error" },
    );
  }

  return {
    configured: () => getConfig().configured,

    /** Upserts bookings (by Booking ID) into the "1:1 Sessions" tab. Returns { added, updated }. */
    async syncBookings(bookings) {
      const { url, token, configured } = getConfig();
      if (!configured) throw notConnected();
      let added = 0, updated = 0;
      for (let i = 0; i < bookings.length; i += BATCH) {
        const body = new URLSearchParams({ action: "sync-bookings", token, bookings: JSON.stringify(bookings.slice(i, i + BATCH).map(bookingForSheet)) });
        let res;
        try {
          res = await fetchImpl(url, { method: "POST", body, redirect: "follow", signal: AbortSignal.timeout(timeoutMs * 2) });
        } catch (err) {
          throw new SheetError(`Could not reach the Google Sheet: ${err?.name === "TimeoutError" ? "timed out" : err?.message}`, { code: "unreachable" });
        }
        const data = await res.json().catch(() => null);
        if (!res.ok || !data) throw new SheetError(`Google Sheet answered ${res.status} without data`, { code: "bad_response" });
        if (data.result !== "ok") throw explain(data);
        added += Number(data.added) || 0;
        updated += Number(data.updated) || 0;
      }
      return { added, updated };
    },

    async list() {
      const { url, token, configured } = getConfig();
      if (!configured) throw notConnected();
      const u = new URL(url);
      u.searchParams.set("action", "list");
      u.searchParams.set("token", token);
      let res;
      try {
        res = await fetchImpl(u.href, { redirect: "follow", signal: AbortSignal.timeout(timeoutMs) });
      } catch (err) {
        throw new SheetError(`Could not reach the Google Sheet: ${err?.name === "TimeoutError" ? "timed out" : err?.message}`, { code: "unreachable" });
      }
      const data = await res.json().catch(() => null);
      if (!res.ok || !data) throw new SheetError(`Google Sheet answered ${res.status} without data`, { code: "bad_response" });
      if (data.result !== "ok") throw explain(data);
      const rows = Array.isArray(data.rows) ? data.rows.filter((r) => r && typeof r === "object") : [];
      return { rows, total: Number.isInteger(data.total) ? data.total : rows.length };
    },
  };
}
