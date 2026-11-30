/* Small shared pieces of the admin page. */
import { useEffect, useRef } from "react";

/** Side panel (full screen on phones). Closes with Esc, the ✕ button or a click outside. */
export function Drawer({ title, onClose, children }) {
  const ref = useRef(null);
  const close = useRef(onClose);
  close.current = onClose;
  useEffect(() => {
    const prev = document.activeElement;
    ref.current?.focus();
    const onKey = (e) => e.key === "Escape" && close.current();
    addEventListener("keydown", onKey);
    document.body.classList.add("no-scroll");
    return () => {
      removeEventListener("keydown", onKey);
      document.body.classList.remove("no-scroll");
      prev?.focus?.();
    };
  }, []);
  return (
    <div className="overlay" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <aside className="drawer" role="dialog" aria-modal="true" aria-label={title} tabIndex={-1} ref={ref}>
        <header className="drawer-head">
          <h2>{title}</h2>
          <button className="icon-btn" onClick={onClose} aria-label="Close"><i className="ph ph-x" aria-hidden="true"></i></button>
        </header>
        <div className="drawer-body">{children}</div>
      </aside>
    </div>
  );
}

export function Notice({ tone = "info", icon = "info", children }) {
  return <div className={`notice ${tone}`}><i className={`ph ph-${icon}`} aria-hidden="true"></i><div>{children}</div></div>;
}

export function Empty({ icon, children }) {
  return <div className="empty"><i className={`ph ph-${icon}`} aria-hidden="true"></i><p>{children}</p></div>;
}

export function Details({ rows }) {
  return (
    <dl className="details">
      {rows.filter(([, v]) => v !== undefined && v !== null && v !== "").map(([k, v]) => (
        <div key={k}><dt>{k}</dt><dd>{v}</dd></div>
      ))}
    </dl>
  );
}
