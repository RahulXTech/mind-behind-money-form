import { useEffect, useRef, useState } from "react";
import { CONFIG } from "./config.js";
import { translate } from "./translations.js";
import Booking from "./Booking.jsx";
import { usePlans } from "./plans.js";

/* Paid consultation website (consult.axamp.com): book and pay for a 1:1 session.
 * The free connect form is a separate website (CONFIG.FREE_URL). */
const LANG_KEY = "mbm-lang";
const HTML_LANG = { en: "en", hi: "hi", hinglish: "hi-Latn" };

function savedLang() {
  try {
    const saved = localStorage.getItem(LANG_KEY);
    if (Object.hasOwn(HTML_LANG, saved || "")) return saved;
  } catch (_) {}
  return "en";
}

export default function App() {
  const [lang, setLang] = useState(savedLang);
  const [bookingDone, setBookingDone] = useState(false);
  const [round, setRound] = useState(0); // +1 = a fresh, empty booking form ("book another session")
  const plans = usePlans(); // current prices + lengths (admin-editable, from the server)

  const cardRef = useRef(null);
  const rainRef = useRef(null);
  const t = (s) => translate(lang, s);

  useEffect(() => {
    try { localStorage.setItem(LANG_KEY, lang); } catch (_) {}
    document.documentElement.lang = HTML_LANG[lang];
  }, [lang]);

  function scrollToCard() {
    const card = cardRef.current;
    if (card.getBoundingClientRect().top < 0) card.scrollIntoView({ behavior: "smooth", block: "start" });
  }
  useEffect(() => { if (bookingDone) scrollToCard(); }, [bookingDone]);

  function bookAgain() {
    setBookingDone(false);
    setRound((n) => n + 1);
    scrollToCard();
  }

  // ---------- Celebration ----------
  function coinRain() {
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const rain = rainRef.current;
    for (let i = 0; i < 28; i++) {
      const c = document.createElement("span");
      c.className = "coin";
      c.textContent = "₹";
      c.style.left = Math.random() * 100 + "vw";
      c.style.animationDuration = 1.8 + Math.random() * 1.6 + "s";
      c.style.animationDelay = Math.random() * 0.8 + "s";
      const s = 22 + Math.random() * 16;
      c.style.width = c.style.height = s + "px";
      c.style.fontSize = s * 0.5 + "px";
      rain.appendChild(c);
      setTimeout(() => c.remove(), 4500);
    }
  }

  return (
    <>
      {/* Decorative background */}
      <div className="bg" aria-hidden="true">
        <div className="glow"></div>
        <div className="float bubble b1">
          <svg viewBox="0 0 64 64"><rect x="14" y="34" width="8" height="14" rx="2" fill="#7FB3AE"/><rect x="27" y="26" width="8" height="22" rx="2" fill="#2A7470"/><rect x="40" y="18" width="8" height="30" rx="2" fill="#2A7470"/><path d="M12 30 L26 20 L34 25 L50 12" stroke="#E3A93A" strokeWidth="3.5" fill="none" strokeLinecap="round" strokeLinejoin="round"/></svg>
        </div>
        <div className="float bubble b2">
          <svg viewBox="0 0 64 64"><circle cx="32" cy="32" r="17" fill="#E3A93A" stroke="#B9801E" strokeWidth="3"/><text x="32" y="40" textAnchor="middle" fontFamily="Poppins, sans-serif" fontWeight="800" fontSize="22" fill="#1E2530">₹</text></svg>
        </div>
        <div className="float bubble b3">
          <svg viewBox="0 0 64 64"><path d="M32 12a14 14 0 0 0-8 25.5V43h16v-5.5A14 14 0 0 0 32 12z" fill="#E3A93A"/><rect x="25" y="46" width="14" height="4" rx="2" fill="#1E2530"/><rect x="27" y="52" width="10" height="3.5" rx="1.75" fill="#1E2530"/></svg>
        </div>
        <div className="float coins c1"><i></i><i></i><i></i><i></i></div>
        <div className="float coins c2"><i></i><i></i><i></i></div>
      </div>

      <main className="wrap">
        {/* Left: brand story */}
        <section className="hero">
          <div className="brand-row">
            <div className="logo-ring">
              <img src="assets/logo.png" alt="Mind Behind Money logo" width="180" height="180" />
            </div>
            <div className="brand-text">
              <p className="eyebrow">Money <span>·</span> Mindset <span>·</span> Business</p>
              <h1 className="brand">
                <span className="brand-top">Mind Behind</span>
                <span className="brand-bottom">Money</span>
              </h1>
              <p className="tagline">Paise ke peeche ki soch</p>
            </div>
          </div>

          {lang === "en" ? (
            <h2 className="pitch">Take your business <br className="hide-sm" />to the <span className="hl">next level</span></h2>
          ) : (
            <h2 className="pitch">{t("अपने बिज़नेस को")} <br className="hide-sm" /><span className="hl">{t("अगले लेवल")}</span> {t("पर ले जाएँ")}</h2>
          )}

          <ul className="stats">
            <li><strong>30K+</strong><span>{t("फ़ॉलोअर्स")}</span></li>
            <li><strong>5M+</strong><span>{t("व्यूज़ / 30 दिन")}</span></li>
          </ul>
        </section>

        {/* Right: booking card */}
        <section className="card" id="card" aria-labelledby="form-title" ref={cardRef}>
          <div className="card-head" id="cardHead" hidden={bookingDone}>
            <h3 id="form-title">{t("1:1 सेशन बुक करें")}</h3>
            <div className="lang-toggle" role="group" aria-label="भाषा / Language">
              {[["en", "English"], ["hi", "हिंदी"], ["hinglish", "Hinglish"]].map(([code, label]) => (
                <button key={code} type="button" data-lang={code} aria-pressed={String(lang === code)}
                  onClick={() => code !== lang && setLang(code)}>{label}</button>
              ))}
            </div>
          </div>

          <Booking key={round} t={t} lang={lang} plans={plans} prefill={{}} onAgain={bookAgain}
            onConfirmed={() => { setBookingDone(true); coinRain(); }} />

          {CONFIG.FREE_URL && (
            <p className="free-link" hidden={bookingDone}>
              {t("अभी पेमेंट नहीं करना चाहते?") + " "}
              <a href={CONFIG.FREE_URL}>{t("फ़्री कंसल्टेशन फ़ॉर्म भरें")}<i className="ph ph-arrow-right" aria-hidden="true"></i></a>
            </p>
          )}
        </section>
      </main>

      <footer className="foot">© <span id="year">{new Date().getFullYear()}</span> Mind Behind Money</footer>

      <div className="coin-rain" id="coinRain" aria-hidden="true" ref={rainRef}></div>
    </>
  );
}
