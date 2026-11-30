// Reads the website's form submissions from the Google Sheet, through the same Apps Script Web App the form posts to
// (client/google-apps-script/Code.gs → doGet with action=list). The script only answers with the secret read token,
// which lives in the Apps Script "Script properties" (ADMIN_READ_TOKEN) and in this server's SHEET_READ_TOKEN.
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

/**
 * @param {object} cfg
 * @param {() => {url: string, token: string, configured: boolean}} cfg.getConfig
 * @returns {{ list(): Promise<{ rows: object[], total: number }> }}
 */
export function makeSheetReader({ getConfig = sheetConfigFromEnv, fetchImpl = globalThis.fetch, timeoutMs = 20_000 } = {}) {
  return {
    async list() {
      const { url, token, configured } = getConfig();
      if (!configured) {
        throw new SheetError("Form submissions are not connected yet: set SHEET_API_URL and SHEET_READ_TOKEN on the server", { code: "not_configured" });
      }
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
      if (data.result !== "ok") {
        const unauthorized = data.error === "unauthorized";
        throw new SheetError(
          unauthorized
            ? "The Google Sheet refused the read token: SHEET_READ_TOKEN must equal ADMIN_READ_TOKEN in the Apps Script Script properties"
            : data.error === "no_token"
              ? "The Apps Script has no ADMIN_READ_TOKEN yet (Project Settings → Script properties)"
              : `Google Sheet error: ${String(data.error || "unknown").slice(0, 200)}`,
          { code: unauthorized ? "unauthorized" : "sheet_error" },
        );
      }
      const rows = Array.isArray(data.rows) ? data.rows.filter((r) => r && typeof r === "object") : [];
      return { rows, total: Number.isInteger(data.total) ? data.total : rows.length };
    },
  };
}
