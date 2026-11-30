/* ============ Admin page (/admin/) ============
 * Sign in with ADMIN_PASSWORD (set on the server) → summary, 1:1 payments (+ meeting times), form submissions,
 * prices & session lengths. Everything is read from MongoDB through the server's /api/admin/* endpoints.
 */
import { useCallback, useEffect, useMemo, useState } from "react";
import { api, inr, session } from "./lib.js";
import Payments from "./Payments.jsx";
import Submissions from "./Submissions.jsx";
import Prices from "./Prices.jsx";

export default function Admin() {
  const [token, setToken] = useState(session.load);
  const signOut = useCallback(() => { session.clear(); setToken(""); }, []);
  if (!token) return <Login onSignedIn={(t) => { session.save(t); setToken(t); }} />;
  return <Dashboard token={token} onSignOut={signOut} />;
}

// ---------------- Sign-in ----------------

function Login({ onSignedIn }) {
  const [password, setPassword] = useState("");
  const [show, setShow] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function submit(e) {
    e.preventDefault();
    if (!password.trim()) return setError("Enter the admin password.");
    setBusy(true);
    setError("");
    try {
      const { token } = await api("/api/admin/login", { method: "POST", body: { password } });
      onSignedIn(token);
    } catch (err) {
      setError(err.message);
      setBusy(false);
    }
  }

  return (
    <main className="login-wrap">
      <form className="card login" onSubmit={submit} noValidate>
        <img src="../assets/logo.png" alt="" className="login-logo" />
        <h1>Mind Behind Money</h1>
        <p className="muted">Admin sign-in</p>
        <label htmlFor="pw">Password</label>
        <div className="pw-row">
          <input id="pw" type={show ? "text" : "password"} autoComplete="current-password" autoFocus value={password}
            onChange={(e) => setPassword(e.target.value)} aria-invalid={error ? "true" : undefined} aria-describedby="pw-err" />
          <button type="button" className="icon-btn" onClick={() => setShow((s) => !s)} aria-label={show ? "Hide password" : "Show password"}>
            <i className={`ph ph-${show ? "eye-slash" : "eye"}`} aria-hidden="true"></i>
          </button>
        </div>
        <p className="error" id="pw-err" role="alert">{error}</p>
        <button className="btn primary wide" disabled={busy}>{busy ? "Signing in…" : "Sign in"}</button>
      </form>
    </main>
  );
}

// ---------------- Dashboard ----------------

const TABS = [
  { id: "payments", label: "1:1 payments", icon: "credit-card" },
  { id: "forms", label: "Form submissions", icon: "list-checks" },
  { id: "prices", label: "Prices & sessions", icon: "sliders-horizontal" },
];
const tabFromHash = () => (TABS.some((t) => `#${t.id}` === location.hash) ? location.hash.slice(1) : "payments");

const idle = { loading: true, data: null, error: null };

function Dashboard({ token, onSignOut }) {
  const [tab, setTab] = useState(tabFromHash);
  const [bookings, setBookings] = useState(idle);
  const [forms, setForms] = useState(idle);
  const [plans, setPlans] = useState(idle);
  const [refreshedAt, setRefreshedAt] = useState(null);

  const call = useCallback(async (path, opts = {}) => {
    try {
      return await api(path, { ...opts, token });
    } catch (err) {
      if (err.status === 401) onSignOut();
      throw err;
    }
  }, [token, onSignOut]);

  const load = useCallback(() => {
    const get = (path, set) => {
      set((s) => ({ ...s, loading: true }));
      return call(path).then(
        (data) => set({ loading: false, data, error: null }),
        (error) => set((s) => ({ loading: false, data: s.data, error })),
      );
    };
    Promise.all([
      get("/api/admin/bookings", setBookings),
      get("/api/admin/submissions", setForms),
      get("/api/admin/plans", setPlans),
    ]).then(() => setRefreshedAt(new Date()));
  }, [call]);

  useEffect(load, [load]);
  useEffect(() => {
    const onHash = () => setTab(tabFromHash());
    addEventListener("hashchange", onHash);
    return () => removeEventListener("hashchange", onHash);
  }, []);

  const list = bookings.data?.bookings ?? [];
  const rows = forms.data?.rows ?? [];

  const stats = useMemo(() => {
    const now = new Date();
    const monthStart = new Date(now.getFullYear(), now.getMonth(), 1).getTime();
    const thisMonth = list.filter((b) => new Date(b.createdAt).getTime() >= monthStart);
    const formsThisMonth = rows.filter((r) => new Date(r.timestamp).getTime() >= monthStart).length;
    return {
      revenue: list.reduce((s, b) => s + (b.amount || 0), 0),
      monthCount: thisMonth.length,
      monthRevenue: thisMonth.reduce((s, b) => s + (b.amount || 0), 0),
      toSchedule: list.filter((b) => !b.meeting?.at && !["completed", "cancelled", "no-show"].includes(b.meeting?.status)).length,
      upcoming: list.filter((b) => b.meeting?.status === "scheduled" && b.meeting.at && new Date(b.meeting.at) >= now).length,
      formsThisMonth,
    };
  }, [list, rows]);

  function updateBooking(updated) {
    setBookings((s) => ({ ...s, data: { ...s.data, bookings: s.data.bookings.map((b) => (b.id === updated.id ? updated : b)) } }));
  }

  function go(id) {
    history.replaceState(null, "", `#${id}`);
    setTab(id);
  }

  const busy = bookings.loading || forms.loading || plans.loading;

  return (
    <div className="shell">
      <header className="topbar">
        <div className="brand">
          <img src="../assets/logo.png" alt="" />
          <div><strong>Mind Behind Money</strong><small>Admin</small></div>
        </div>
        <div className="top-actions">
          {refreshedAt && <small className="muted hide-sm">Updated {refreshedAt.toLocaleTimeString("en-IN", { timeStyle: "short" })}</small>}
          <button className="btn ghost" onClick={load} disabled={busy}>
            <i className={`ph ph-arrows-clockwise${busy ? " spin" : ""}`} aria-hidden="true"></i><span className="hide-sm">Refresh</span>
          </button>
          <button className="btn ghost" onClick={onSignOut}><i className="ph ph-sign-out" aria-hidden="true"></i><span className="hide-sm">Sign out</span></button>
        </div>
      </header>

      <main className="content">
        <section className="stats" aria-label="Summary">
          <Stat icon="list-checks" label="Form submissions" value={forms.data ? forms.data.total.toLocaleString("en-IN") : forms.error ? "—" : "…"}
            sub={forms.data ? `${stats.formsThisMonth} this month` : forms.error ? "Could not load" : ""} />
          <Stat icon="users-three" label="Paid 1:1 sessions" value={bookings.data ? list.length : "…"} sub={bookings.data ? `${stats.monthCount} this month` : ""} />
          <Stat icon="currency-inr" label="Total collected" value={bookings.data ? inr(stats.revenue) : "…"} sub={bookings.data ? `${inr(stats.monthRevenue)} this month` : ""} />
          <Stat icon="calendar-check" label="Meetings" value={bookings.data ? stats.upcoming : "…"}
            sub={bookings.data ? `upcoming · ${stats.toSchedule} to schedule` : ""} tone={stats.toSchedule ? "warn" : ""} />
        </section>

        <nav className="tabs" role="tablist" aria-label="Sections">
          {TABS.map((t) => (
            <button key={t.id} role="tab" aria-selected={tab === t.id} className={tab === t.id ? "active" : ""} onClick={() => go(t.id)}>
              <i className={`ph ph-${t.icon}`} aria-hidden="true"></i>{t.label}
              {t.id === "payments" && stats.toSchedule > 0 && <span className="badge warn">{stats.toSchedule}</span>}
            </button>
          ))}
        </nav>

        <section role="tabpanel">
          {tab === "payments" && <Payments state={bookings} forms={rows} call={call} onUpdated={updateBooking} />}
          {tab === "forms" && <Submissions state={forms} bookings={list} call={call} onImported={load} />}
          {tab === "prices" && <Prices state={plans} call={call} onSaved={(data) => setPlans({ loading: false, data, error: null })} />}
        </section>
      </main>
    </div>
  );
}

function Stat({ icon, label, value, sub, tone = "" }) {
  return (
    <div className={`card stat ${tone}`}>
      <span className="stat-icon" aria-hidden="true"><i className={`ph ph-${icon}`}></i></span>
      <div>
        <p className="stat-label">{label}</p>
        <p className="stat-value">{value}</p>
        {sub && <p className="stat-sub">{sub}</p>}
      </div>
    </div>
  );
}
