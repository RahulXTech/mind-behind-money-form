/* ============ Session plans (prices + lengths) ============
 * The prices and lengths in CONFIG.SESSION_PLANS are only the starting values: the admin page can change them, and
 * the server (GET /api/plans) has the current ones. usePlans() shows the config values at once, then the server's.
 * Whatever the page shows, the amount charged is always the one the server puts on the Razorpay order.
 */
import { useEffect, useState } from "react";
import { CONFIG } from "./config.js";

const isInt = (v) => Number.isInteger(v) && v > 0;

/** "15 मिनट" / "15 minutes" … built from the minutes, so a changed length shows correctly in every language. */
export const planLabel = (t, minutes) => t("{n} मिनट").replace("{n}", String(minutes));

export function usePlans() {
  const [plans, setPlans] = useState(CONFIG.SESSION_PLANS);
  useEffect(() => {
    if (!CONFIG.API_URL) return undefined;
    const ctrl = new AbortController();
    fetch(CONFIG.API_URL.replace(/\/+$/, "") + "/api/plans", { signal: ctrl.signal })
      .then((r) => (r.ok ? r.json() : null))
      .then((json) => {
        const live = json?.plans;
        if (!live || typeof live !== "object") return;
        setPlans((list) => list.map((p) => {
          const s = live[p.id];
          return s && isInt(s.amount) && isInt(s.minutes) ? { ...p, amount: s.amount, minutes: s.minutes } : p;
        }));
      })
      .catch(() => {}); // keep the config values
    return () => ctrl.abort();
  }, []);
  return plans;
}
