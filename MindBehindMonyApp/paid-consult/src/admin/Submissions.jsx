/* Form submissions: every website form, stored in MongoDB ("submissions"). Older forms that only exist in the
 * Google Sheet can be copied in once with "Import from Google Sheet". */
import { useMemo, useState } from "react";
import { Details, Drawer, Empty, Notice } from "./ui.jsx";
import { downloadCsv, fmtDate, fmtDateTime, inr, matches, samePerson, whatsappLink } from "./lib.js";

// [key sent by Code.gs, label]
const FIELDS = [
  ["name", "Name"], ["mobile", "Phone / WhatsApp"], ["email", "Email"], ["city", "City"],
  ["help", "Help needed"], ["businessName", "Business name"], ["businessType", "Business type"], ["industry", "Industry"],
  ["businessAge", "Business age"], ["social", "Social media"], ["website", "Website"], ["revenue", "Monthly revenue"],
  ["marketingSpend", "Marketing spend / month"], ["marketingBudget", "Marketing budget"], ["problem", "Biggest problem"],
  ["goal", "Goal (next 3 months)"], ["startWhen", "Wants to start"], ["heardFrom", "Heard about us from"],
  ["callTime", "Best time to call"], ["source", "Page"], ["userAgent", "Device"],
];

export default function Submissions({ state, bookings, call, onImported }) {
  const [q, setQ] = useState("");
  const [open, setOpen] = useState(null);
  const [importing, setImporting] = useState(false);
  const [importMsg, setImportMsg] = useState(null);

  async function importSheet() {
    setImporting(true);
    setImportMsg(null);
    try {
      const r = await call("/api/admin/import-sheet", { method: "POST", body: {} });
      setImportMsg({ tone: "ok", text: r.imported
        ? `Imported ${r.imported} older ${r.imported === 1 ? "submission" : "submissions"} from the Google Sheet.`
        : "Nothing new to import — every Google Sheet row is already here." });
      if (r.imported) onImported();
    } catch (err) {
      setImportMsg({ tone: "bad", text: err.message, setup: err.code === "not_configured" || err.code === "unauthorized" });
    } finally {
      setImporting(false);
    }
  }
  const rows = state.data?.rows ?? [];

  const shown = useMemo(() => rows.filter((r) => matches(q, r.name, r.mobile, r.email, r.city, r.businessName, r.industry, r.help, r.problem)), [rows, q]);

  if (state.error && !state.data) {
    return <Notice tone="bad" icon="warning">Could not load form submissions: {state.error.message}</Notice>;
  }

  return (
    <div className="panel">
      <div className="toolbar">
        <label className="search">
          <i className="ph ph-magnifying-glass" aria-hidden="true"></i>
          <input type="search" placeholder="Search name, phone, email, city, business" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search form submissions" />
        </label>
        <button className="btn ghost" disabled={!shown.length}
          onClick={() => downloadCsv(`mbm-form-submissions-${new Date().toISOString().slice(0, 10)}.csv`,
            [[(r) => fmtDateTime(r.timestamp), "Submitted on"], ...FIELDS], shown)}>
          <i className="ph ph-download-simple" aria-hidden="true"></i>CSV
        </button>
        <button className="btn ghost" onClick={importSheet} disabled={importing} title="Copy older forms from the Google Sheet into MongoDB (safe to run again)">
          <i className={`ph ph-${importing ? "arrows-clockwise spin" : "file-arrow-down"}`} aria-hidden="true"></i>
          {importing ? "Importing…" : "Import from Google Sheet"}
        </button>
      </div>
      {importMsg && (importMsg.setup ? <SetupHelp message={importMsg.text} /> : <p className={`form-msg ${importMsg.tone}`} role="status">{importMsg.text}</p>)}

      {state.loading && !state.data ? <Empty icon="hourglass">Loading form submissions…</Empty>
        : !rows.length ? <Empty icon="list-checks">No form submissions in MongoDB yet. New website forms appear here; older ones can be copied in with “Import from Google Sheet”.</Empty>
        : !shown.length ? <Empty icon="magnifying-glass">Nothing matches this search.</Empty>
        : (
          <>
            <p className="count">
              {shown.length === rows.length ? `${rows.length} submissions` : `${shown.length} of ${rows.length} submissions`}
              {state.data.total > rows.length && ` (newest ${rows.length} of ${state.data.total} shown — use CSV or MongoDB for the rest)`}
            </p>
            <div className="table-wrap">
              <table className="table">
                <thead>
                  <tr><th>Submitted</th><th>Name</th><th>City</th><th className="hide-md">Business</th><th className="hide-md">Revenue</th><th>Help needed</th></tr>
                </thead>
                <tbody>
                  {shown.map((r, i) => (
                    <tr key={`${r.timestamp}-${i}`} onClick={() => setOpen(r)} tabIndex={0} onKeyDown={(e) => e.key === "Enter" && setOpen(r)} aria-label={`Open ${r.name}`}>
                      <td className="nowrap">{fmtDate(r.timestamp)}</td>
                      <td><strong>{r.name}</strong><small>{r.mobile}</small><small>{r.email}</small></td>
                      <td>{r.city}</td>
                      <td className="hide-md">{r.businessName}<small>{r.industry}</small></td>
                      <td className="hide-md">{r.revenue}</td>
                      <td className="help"><span className="clip">{r.help}</span></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        )}

      {open && (
        <Drawer title={open.name || "Submission"} onClose={() => setOpen(null)}>
          <SubmissionDetail row={open} bookings={bookings} />
        </Drawer>
      )}
    </div>
  );
}

function SubmissionDetail({ row, bookings }) {
  const paid = bookings.filter((b) => samePerson(b, row));
  const wa = whatsappLink(row.mobile);
  return (
    <>
      <div className="quick-actions">
        {wa && <a className="btn ghost" href={wa} target="_blank" rel="noopener noreferrer"><i className="ph ph-whatsapp-logo" aria-hidden="true"></i>WhatsApp</a>}
        {row.email && <a className="btn ghost" href={`mailto:${row.email}`}><i className="ph ph-envelope-simple" aria-hidden="true"></i>Email</a>}
        {row.mobile && <a className="btn ghost" href={`tel:${row.mobile.replace(/\s/g, "")}`}><i className="ph ph-phone" aria-hidden="true"></i>Call</a>}
      </div>
      {paid.length > 0 && (
        <Notice tone="ok" icon="credit-card">
          Booked {paid.length} paid 1:1 {paid.length === 1 ? "session" : "sessions"} · {inr(paid.reduce((s, b) => s + (b.amount || 0), 0))} — see “1:1 payments”.
        </Notice>
      )}
      <Details rows={[
        ["Submitted on", fmtDateTime(row.timestamp)],
        ...FIELDS.map(([k, label]) => [label, row[k]]),
        ["Form language", { hi: "Hindi", hinglish: "Hinglish", en: "English" }[row.language]],
        ["Saved by", row.origin === "google-sheet" ? "Imported from the Google Sheet" : "Website"],
        ["Record ID", row.id && <span className="mono">{row.id}</span>],
      ]} />
    </>
  );
}

function SetupHelp({ message }) {
  return (
    <div className="card soft setup">
      <h3><i className="ph ph-plug" aria-hidden="true"></i> Connect the Google Sheet to import older forms</h3>
      <p className="muted">{message}</p>
      <ol>
        <li>Open your Google Sheet → <b>Extensions → Apps Script</b>, replace <code>Code.gs</code> with the new version from the project, and save.</li>
        <li>In Apps Script, open <b>Project Settings → Script properties</b> and add <code>ADMIN_READ_TOKEN</code> with a long random value (at least 24 characters).</li>
        <li><b>Deploy → Manage deployments → ✏️ Edit → Version: New version → Deploy</b> (the URL stays the same).</li>
        <li>On the server (Hostinger → Node.js → Environment variables) add <code>SHEET_API_URL</code> = the Web App URL and <code>SHEET_READ_TOKEN</code> = the same token, then save.</li>
      </ol>
    </div>
  );
}
