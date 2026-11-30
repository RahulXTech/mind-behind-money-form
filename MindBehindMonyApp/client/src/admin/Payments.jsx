/* 1:1 payments: every paid session, the customer's full payment history, and the meeting time for each session. */
import { useMemo, useState } from "react";
import { Details, Drawer, Empty, Notice } from "./ui.jsx";
import {
  downloadCsv, fmtDate, fmtDateTime, fromLocalInput, inr, matches, MEETING_STATUS, meetingState, samePerson, toLocalInput, whatsappLink,
} from "./lib.js";

const FILTERS = [
  ["all", "All"],
  ["", "Not scheduled"],
  ["upcoming", "Upcoming"],
  ["overdue", "Time passed"],
  ["completed", "Completed"],
  ["cancelled", "Cancelled"],
  ["no-show", "No-show"],
];

export default function Payments({ state, forms, call, onUpdated }) {
  const [q, setQ] = useState("");
  const [filter, setFilter] = useState("all");
  const [openId, setOpenId] = useState(null);
  const [syncing, setSyncing] = useState(false);
  const [syncMsg, setSyncMsg] = useState(null);
  const list = state.data?.bookings ?? [];

  // Copies every 1:1 session from MongoDB to the Google Sheet's "1:1 Sessions" tab (adds missing rows, refreshes the rest)
  async function syncSheet() {
    setSyncing(true);
    setSyncMsg(null);
    try {
      const r = await call("/api/admin/sync-sheet", { method: "POST", body: {} });
      setSyncMsg({ tone: "ok", text: `Google Sheet “1:1 Sessions” tab is up to date: ${r.added} added, ${r.updated} refreshed.` });
    } catch (err) {
      setSyncMsg({ tone: "bad", text: err.message });
    } finally {
      setSyncing(false);
    }
  }

  const shown = useMemo(() => list.filter((b) =>
    (filter === "all" || meetingState(b).key === filter) &&
    matches(q, b.name, b.email, b.mobile, b.id, b.payment?.paymentId, b.payment?.orderId, b.topic)), [list, q, filter]);

  const open = list.find((b) => b.id === openId);

  if (state.error && !state.data) {
    return <Notice tone="bad" icon="warning">Could not load payments: {state.error.message}</Notice>;
  }

  function exportCsv() {
    downloadCsv(`mbm-payments-${new Date().toISOString().slice(0, 10)}.csv`, [
      [(b) => fmtDateTime(b.createdAt), "Paid on"], ["id", "Booking ID"], ["name", "Name"], ["mobile", "Phone"], ["email", "Email"],
      [(b) => `${b.minutes} min`, "Session"], ["amount", "Amount (₹)"], ["topic", "Topic"],
      [(b) => meetingState(b).label, "Meeting status"], [(b) => fmtDateTime(b.meeting?.at), "Meeting time"], [(b) => b.meeting?.note, "Meeting note"],
      [(b) => b.payment?.method, "Method"], [(b) => b.payment?.paymentId, "Payment ID"], [(b) => b.payment?.orderId, "Order ID"],
    ], shown);
  }

  return (
    <div className="panel">
      <div className="toolbar">
        <label className="search">
          <i className="ph ph-magnifying-glass" aria-hidden="true"></i>
          <input type="search" placeholder="Search name, phone, email, booking or payment ID" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search payments" />
        </label>
        <select value={filter} onChange={(e) => setFilter(e.target.value)} aria-label="Filter by meeting">
          {FILTERS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
        </select>
        <button className="btn ghost" onClick={exportCsv} disabled={!shown.length}><i className="ph ph-download-simple" aria-hidden="true"></i>CSV</button>
        <button className="btn ghost" onClick={syncSheet} disabled={syncing || !list.length}
          title="New sessions are copied automatically; this sends all of them again (no duplicates)">
          <i className={`ph ph-${syncing ? "arrows-clockwise spin" : "google-drive-logo"}`} aria-hidden="true"></i>
          {syncing ? "Copying…" : "Copy to Google Sheet"}
        </button>
      </div>
      {syncMsg && <p className={`form-msg ${syncMsg.tone}`} role="status">{syncMsg.text}</p>}

      {state.loading && !state.data ? <Empty icon="hourglass">Loading payments…</Empty>
        : !list.length ? <Empty icon="credit-card">No paid sessions yet. Every successful 1:1 payment shows up here.</Empty>
        : !shown.length ? <Empty icon="magnifying-glass">Nothing matches this search.</Empty>
        : (
          <>
            <p className="count">{shown.length === list.length ? `${list.length} payments` : `${shown.length} of ${list.length} payments`} · {inr(shown.reduce((s, b) => s + (b.amount || 0), 0))}</p>
            <div className="table-wrap">
              <table className="table">
                <thead>
                  <tr><th>Paid on</th><th>Customer</th><th>Session</th><th className="num">Amount</th><th>Meeting</th><th className="hide-md">Payment ID</th></tr>
                </thead>
                <tbody>
                  {shown.map((b) => {
                    const m = meetingState(b);
                    return (
                      <tr key={b.id} onClick={() => setOpenId(b.id)} tabIndex={0} onKeyDown={(e) => e.key === "Enter" && setOpenId(b.id)} aria-label={`Open ${b.name}`}>
                        <td className="nowrap">{fmtDate(b.createdAt)}<small>{b.id}</small></td>
                        <td><strong>{b.name}</strong><small>{b.mobile}</small><small>{b.email}</small></td>
                        <td className="nowrap">{b.minutes} min</td>
                        <td className="num nowrap">{inr(b.amount)}</td>
                        <td><span className={`pill ${m.tone}`}>{m.label}</span>{b.meeting?.at && <small>{fmtDateTime(b.meeting.at)}</small>}</td>
                        <td className="hide-md mono">{b.payment?.paymentId}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </>
        )}

      {open && (
        <Drawer title={open.name} onClose={() => setOpenId(null)}>
          <BookingDetail booking={open} all={list} forms={forms} call={call} onUpdated={onUpdated} onOpen={setOpenId} />
        </Drawer>
      )}
    </div>
  );
}

function BookingDetail({ booking: b, all, forms, call, onUpdated, onOpen }) {
  const history = all.filter((x) => samePerson(x, b));
  const formRows = forms.filter((r) => samePerson(r, b));
  const spent = history.reduce((s, x) => s + (x.amount || 0), 0);
  const wa = whatsappLink(b.mobile);
  const paymentLink = b.payment?.paymentId ? `https://dashboard.razorpay.com/app/payments/${encodeURIComponent(b.payment.paymentId)}` : "";

  return (
    <>
      <div className="quick-actions">
        {wa && <a className="btn ghost" href={wa} target="_blank" rel="noopener noreferrer"><i className="ph ph-whatsapp-logo" aria-hidden="true"></i>WhatsApp</a>}
        <a className="btn ghost" href={`mailto:${b.email}`}><i className="ph ph-envelope-simple" aria-hidden="true"></i>Email</a>
        <a className="btn ghost" href={`tel:${b.mobile.replace(/\s/g, "")}`}><i className="ph ph-phone" aria-hidden="true"></i>Call</a>
      </div>

      <MeetingEditor key={b.id} booking={b} call={call} onUpdated={onUpdated} />

      <h3>Session</h3>
      <Details rows={[
        ["Booking ID", <span className="mono">{b.id}</span>],
        ["Session", `1:1 · ${b.minutes} minutes`],
        ["Topic", b.topic || "—"],
        ["Website language", { hi: "Hindi", hinglish: "Hinglish", en: "English" }[b.language] || b.language],
        ["Preferred date (old form)", b.preferredDate && fmtDate(b.preferredDate)],
        ["Preferred time (old form)", b.timeSlot],
      ]} />

      <h3>Payment</h3>
      <Details rows={[
        ["Amount", <strong>{inr(b.amount)}</strong>],
        ["Paid on", fmtDateTime(b.payment?.paidAt || b.createdAt)],
        ["Method", b.payment?.method || "—"],
        ["Payment ID", paymentLink ? <a className="mono" href={paymentLink} target="_blank" rel="noopener noreferrer">{b.payment.paymentId}</a> : "—"],
        ["Order ID", <span className="mono">{b.payment?.orderId}</span>],
      ]} />

      <h3>Customer</h3>
      <Details rows={[["Name", b.name], ["Phone / WhatsApp", b.mobile], ["Email", b.email]]} />

      <h3>Payment history of this customer</h3>
      <p className="muted small">{history.length} {history.length === 1 ? "session" : "sessions"} · {inr(spent)} in total (matched by email or phone)</p>
      <ul className="history">
        {history.map((x) => (
          <li key={x.id} className={x.id === b.id ? "current" : ""}>
            <button type="button" onClick={() => onOpen(x.id)} disabled={x.id === b.id}>
              <span>{fmtDate(x.createdAt)} · {x.minutes} min</span>
              <span className="nowrap">{inr(x.amount)}</span>
              <span className={`pill ${meetingState(x).tone}`}>{meetingState(x).label}</span>
            </button>
          </li>
        ))}
      </ul>
      {formRows.length > 0 && (
        <p className="muted small"><i className="ph ph-list-checks" aria-hidden="true"></i> Also filled the website form {formRows.length}× (latest {fmtDate(formRows[0].timestamp)}) — see “Form submissions”.</p>
      )}
    </>
  );
}

function MeetingEditor({ booking: b, call, onUpdated }) {
  const [at, setAt] = useState(toLocalInput(b.meeting?.at));
  const [status, setStatus] = useState(b.meeting?.status || "");
  const [note, setNote] = useState(b.meeting?.note || "");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState(null);

  const dirty = at !== toLocalInput(b.meeting?.at) || status !== (b.meeting?.status || "") || note !== (b.meeting?.note || "");

  async function save(next = { at, status, note }) {
    setBusy(true);
    setMsg(null);
    try {
      const { booking } = await call("/api/admin/meeting", { method: "POST", body: { bookingId: b.id, at: fromLocalInput(next.at), status: next.status, note: next.note } });
      onUpdated(booking);
      setAt(toLocalInput(booking.meeting?.at));
      setStatus(booking.meeting?.status || "");
      setNote(booking.meeting?.note || "");
      setMsg({ tone: "ok", text: "Saved." });
    } catch (err) {
      setMsg({ tone: "bad", text: err.message });
    } finally {
      setBusy(false);
    }
  }

  const when = b.meeting?.at ? fmtDateTime(b.meeting.at) : "";
  const message = when
    ? `Hi ${b.name}, your 1:1 session (${b.minutes} min) with Mind Behind Money is scheduled for ${when}. Booking ID: ${b.id}`
    : `Hi ${b.name}, thank you for booking a 1:1 session (${b.minutes} min) with Mind Behind Money. When would be a good time for you? Booking ID: ${b.id}`;
  const wa = whatsappLink(b.mobile, message);

  return (
    <form className="meeting card soft" onSubmit={(e) => { e.preventDefault(); save(); }}>
      <h3><i className="ph ph-calendar-check" aria-hidden="true"></i> Meeting time</h3>
      <div className="grid-2">
        <label>Date & time
          <input type="datetime-local" value={at} onChange={(e) => { setAt(e.target.value); if (e.target.value && !status) setStatus("scheduled"); }} />
        </label>
        <label>Status
          <select value={status} onChange={(e) => setStatus(e.target.value)}>
            {Object.entries(MEETING_STATUS).map(([v, s]) => <option key={v} value={v}>{s.label}</option>)}
          </select>
        </label>
      </div>
      <label>Note <span className="muted">(only you see this: meeting link, what was discussed…)</span>
        <textarea rows={2} maxLength={500} value={note} onChange={(e) => setNote(e.target.value)} />
      </label>
      <div className="row">
        <button className="btn primary" disabled={busy || !dirty}>{busy ? "Saving…" : "Save meeting"}</button>
        {(b.meeting?.at || b.meeting?.status || b.meeting?.note) && (
          <button type="button" className="btn ghost" disabled={busy}
            onClick={() => { setAt(""); setStatus(""); setNote(""); save({ at: "", status: "", note: "" }); }}>Clear</button>
        )}
        {wa && (
          <a className="btn ghost" href={wa} target="_blank" rel="noopener noreferrer" title={message}>
            <i className="ph ph-whatsapp-logo" aria-hidden="true"></i>{when ? "Send time on WhatsApp" : "Ask on WhatsApp"}
          </a>
        )}
      </div>
      {msg && <p className={`form-msg ${msg.tone}`} role="status">{msg.text}</p>}
      {dirty && when && <p className="muted small">Saved time: {when}</p>}
    </form>
  );
}
