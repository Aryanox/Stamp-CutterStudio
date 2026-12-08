import { useEffect, useState } from "react";
import "./footer.css";

/*
 * The Guides links point at the control-panel groups that actually exist in
 * this single-page app. There are no guide pages, About or Privacy documents
 * yet, so those keep the reference's placeholder "#" target rather than
 * inventing a route.
 */
const GUIDES = [
  { label: "Cutting a stamp", href: "#group-stamp" },
  { label: "Postmark styles", href: "#group-postmark" },
  { label: "Printing a sheet", href: "#group-export" },
  { label: "Keyboard shortcuts", href: "#keyboard-shortcuts", action: "shortcuts" },
];

const STUDIO = [
  { label: "About", href: "#" },
  { label: "Changelog", href: "#" },
  { label: "Send feedback", href: "#" },
  { label: "Privacy", href: "#" },
];

/* no studio accounts exist yet, so these keep the reference's "#" target */
const SOCIAL = [
  {
    label: "Twitter",
    icon: (
      <path d="M22 4s-.7 2.1-2 3.4c1.6 10-9.4 17.3-18 11.6 2.2.1 4.4-.6 6-2C3 15.5.5 9.6 3 5c2.2 2.6 5.6 4.1 9 4-.9-4.2 4-6.6 7-3.8 1.1 0 3-1.2 3-1.2z" />
    ),
  },
  {
    label: "LinkedIn",
    icon: (
      <>
        <rect x="3" y="3" width="18" height="18" rx="4" />
        <path d="M8 11v5M8 8v.01M12 16v-5M12 13.5a2.5 2.5 0 0 1 5 0V16" />
      </>
    ),
  },
  {
    label: "GitHub",
    icon: (
      <>
        <path d="M15 22v-4a4.8 4.8 0 0 0-1-3.5c3 0 6-2 6-5.5.08-1.25-.27-2.48-1-3.5.28-1.15.28-2.35 0-3.5 0 0-1 0-3 1.5-2.64-.5-5.36-.5-8 0C6 2 5 2 5 2c-.3 1.15-.3 2.35 0 3.5A5.4 5.4 0 0 0 4 9c0 3.5 3 5.5 6 5.5-.39.49-.68 1.05-.85 1.65-.17.6-.22 1.23-.15 1.85v4" />
        <path d="M9 18c-4.51 2-5-2-7-2" />
      </>
    ),
  },
  {
    label: "Instagram",
    icon: (
      <>
        <rect x="2" y="2" width="20" height="20" rx="5" />
        <path d="M16 11.37A4 4 0 1 1 12.63 8 4 4 0 0 1 16 11.37zM17.5 6.5h.01" />
      </>
    ),
  },
];

const prefersReducedMotion = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches;

const monthYear = (date) =>
  `${date.toLocaleString("en", { month: "short" }).toUpperCase()} ${date.getFullYear()}`;

export default function Footer({ onOpenShortcuts }) {
  const [today, setToday] = useState(() => new Date());

  /* a tab left open overnight should still show the right day */
  useEffect(() => {
    const refresh = () => setToday(new Date());
    document.addEventListener("visibilitychange", refresh);
    return () => document.removeEventListener("visibilitychange", refresh);
  }, []);

  const backToTop = () => {
    window.scrollTo({ top: 0, behavior: prefersReducedMotion() ? "auto" : "smooth" });
  };

  /*
   * A Guides link points at a chapter of the controls panel. A collapsed
   * chapter hides its body, so open it first, then scroll the chapter (not the
   * hidden body) into view inside whichever container scrolls it.
   */
  const jumpToChapter = (event) => {
    const id = event.currentTarget.hash.slice(1);
    const body = id ? document.getElementById(id) : null;
    if (!body) return;
    event.preventDefault();
    const chapter = body.closest(".acc") || body;
    const head = chapter.querySelector(".acc-head");
    if (head?.getAttribute("aria-expanded") === "false") head.click();
    chapter.scrollIntoView({
      behavior: prefersReducedMotion() ? "auto" : "smooth",
      block: "center",
    });
  };

  const onGuideClick = (event, link) => {
    if (link.action === "shortcuts") {
      event.preventDefault();
      onOpenShortcuts?.();
      return;
    }
    jumpToChapter(event);
  };

  return (
    <footer className="site-footer">
      <div className="site-footer__perf" aria-hidden="true" />

      <div className="site-footer__grid">
        <div className="site-footer__brand">
          <p className="site-footer__wordmark">Stamp Cutter Studio</p>
          <p className="site-footer__blurb">Perforated, postmarked and ready to print.</p>
          <ul className="site-footer__social" role="list" aria-label="Social media">
            {SOCIAL.map((item) => (
              <li key={item.label}>
                <a href="#" aria-label={item.label}>
                  <svg viewBox="0 0 24 24" aria-hidden="true">
                    {item.icon}
                  </svg>
                </a>
              </li>
            ))}
          </ul>
        </div>

        <nav className="site-footer__col" aria-labelledby="footer-guides">
          <h2 id="footer-guides">Guides</h2>
          <ul>
            {GUIDES.map((link) => (
              <li key={link.label}>
                <a
                  className="site-footer__link"
                  href={link.href}
                  onClick={(event) => onGuideClick(event, link)}
                >
                  {link.label}
                </a>
              </li>
            ))}
          </ul>
        </nav>

        <nav className="site-footer__col" aria-labelledby="footer-studio">
          <h2 id="footer-studio">Studio</h2>
          <ul>
            {STUDIO.map((link) => (
              <li key={link.label}>
                <a className="site-footer__link" href={link.href} onClick={jumpToChapter}>
                  {link.label}
                </a>
              </li>
            ))}
          </ul>
        </nav>

        <div className="site-footer__postmark" aria-hidden="true">
          <svg viewBox="0 0 260 160" fill="none" stroke="currentColor">
            <defs>
              <path id="pm-top" d="M30 80A50 50 0 0 1 130 80" />
              <path id="pm-bot" d="M18 80A62 62 0 0 0 142 80" />
            </defs>
            <circle cx="80" cy="80" r="72" strokeWidth="2.2" />
            <circle cx="80" cy="80" r="40" strokeWidth="1.6" />
            <g
              fill="currentColor"
              stroke="none"
              fontSize="8.5"
              fontWeight="500"
              letterSpacing="1.6"
              textAnchor="middle"
            >
              <text>
                <textPath href="#pm-top" startOffset="50%">
                  STAMP CUTTER STUDIO
                </textPath>
              </text>
              <text>
                <textPath href="#pm-bot" startOffset="50%">
                  FIRST DAY OF ISSUE
                </textPath>
              </text>
              <text className="site-footer__day" x="80" y="82">
                {String(today.getDate()).padStart(2, "0")}
              </text>
              <text x="80" y="100" fontSize="9.5" fontWeight="500" letterSpacing="1.2">
                {monthYear(today)}
              </text>
            </g>
            <g strokeWidth="2.2" strokeLinecap="round">
              <path d="M150 54q6-7 12 0t12 0t12 0t12 0t12 0t12 0t12 0t12 0" />
              <path d="M150 70q6-7 12 0t12 0t12 0t12 0t12 0t12 0t12 0t12 0" />
              <path d="M150 86q6-7 12 0t12 0t12 0t12 0t12 0t12 0t12 0t12 0" />
              <path d="M150 102q6-7 12 0t12 0t12 0t12 0t12 0t12 0t12 0t12 0" />
            </g>
          </svg>
        </div>
      </div>

      <div className="site-footer__perf" aria-hidden="true" />

      <div className="site-footer__base">
        <p>© {today.getFullYear()} Stamp Cutter Studio</p>
        <button className="site-footer__pill" type="button" onClick={backToTop}>
          <svg viewBox="0 0 24 24" aria-hidden="true">
            <path d="M12 19V5M5 12l7-7 7 7" />
          </svg>
          Back to top
        </button>
      </div>
    </footer>
  );
}
