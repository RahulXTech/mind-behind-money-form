/* Prices & session lengths: what the website shows and what Razorpay charges for each 1:1 session. */
import { useEffect, useState } from "react";
import { Empty, Notice } from "./ui.jsx";
import { fmtDateTime, inr } from "./lib.js";

export default function Prices({ state, call, onSaved }) {
  const data = state.data;
  const [form, setForm] = useState(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState(null);

  const fromData = (d) => Object.fromEntries(Object.entries(d.plans).map(([id, p]) => [id, { amount: String(p.amount), minutes: String(p.minutes) }]));
  useEffect(() => { if (data) setForm(fromData(data)); }, [data]);

  if (state.error && !data) return <Notice tone="bad" icon="warning">Could not load prices: {state.error.message}</Notice>;
  if (!data || !form) return <Empty icon="hourglass">Loading prices…</Empty>;

  const { limits } = data;
  const dirty = Object.entries(form).some(([id, p]) => p.amount !== String(data.plans[id].amount) || p.minutes !== String(data.plans[id].minutes));
  const set = (id, key, value) => { setForm((f) => ({ ...f, [id]: { ...f[id], [key]: value.replace(/\D/g, "") } })); setMsg(null); };

  async function save(e) {
    e.preventDefault();
    const plans = Object.fromEntries(Object.entries(form).map(([id, p]) => [id, { amount: Number(p.amount), minutes: Number(p.minutes) }]));
    setBusy(true);
    setMsg(null);
    try {
      const saved = await call("/api/admin/plans", { method: "POST", body: { plans } });
      onSaved(saved);
      setMsg({ tone: "ok", text: "Saved. The website shows the new values within about a minute; new payments use them right away." });
    } catch (err) {
      setMsg({ tone: "bad", text: err.message });
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className="panel prices" onSubmit={save}>
      <div className="plan-grid">
        {Object.entries(data.plans).map(([id, p]) => (
          <fieldset key={id} className="card plan">
            <legend>{p.name}</legend>
            <label>Session length (minutes)
              <input inputMode="numeric" value={form[id].minutes} onChange={(e) => set(id, "minutes", e.target.value)}
                aria-describedby={`help-${id}`} required />
            </label>
            <label>Price (₹)
              <input inputMode="numeric" value={form[id].amount} onChange={(e) => set(id, "amount", e.target.value)} required />
            </label>
            <p className="muted small" id={`help-${id}`}>Now: {p.minutes} min · {inr(p.amount)}</p>
          </fieldset>
        ))}
      </div>
      <p className="muted small">
        Price: whole rupees, {inr(limits.minAmount)} to {inr(limits.maxAmount)}. Length: {limits.minMinutes} to {limits.maxMinutes} minutes.
        {data.updatedAt ? ` Last changed ${fmtDateTime(data.updatedAt)}.` : " Using the original prices (never changed)."}
      </p>
      <Notice icon="info">
        People who are already in the middle of paying keep the price they saw. Past bookings are not changed.
      </Notice>
      <div className="row">
        <button className="btn primary" disabled={busy || !dirty}>{busy ? "Saving…" : "Save prices"}</button>
        {dirty && <button type="button" className="btn ghost" disabled={busy} onClick={() => { setForm(fromData(data)); setMsg(null); }}>Undo changes</button>}
      </div>
      {msg && <p className={`form-msg ${msg.tone}`} role="status">{msg.text}</p>}
    </form>
  );
}
