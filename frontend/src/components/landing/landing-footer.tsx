import { Link } from "react-router-dom";

import { Brand } from "../layout/brand";
import { NAV_LINKS } from "./landing-content";

export function LandingFooter() {
  return (
    <footer className="landing-footer">
      <div className="landing-container landing-footer__inner">
        <div className="landing-footer__brand">
          <Brand to="/home" />
          <p>MeoDesk keeps your classes, students, schedule, attendance and tuition in one friendly place.</p>
        </div>
        <nav className="landing-footer__nav" aria-label="Footer">
          <div className="landing-footer__link-column">
            <h2>Explore</h2>
            {NAV_LINKS.map((link) => (
              <a key={link.href} href={link.href}>{link.label}</a>
            ))}
          </div>
          <div className="landing-footer__link-column">
            <h2>Account</h2>
            <Link to="/sign-in">Sign in</Link>
            <Link to="/register">Create account</Link>
          </div>
        </nav>
        <div className="landing-footer__bottom">
          <p>© {new Date().getFullYear()} MeoDesk</p>
          <div className="landing-footer__socials" role="group" aria-label="Social media">
            <svg viewBox="0 0 24 24" role="img" aria-label="Facebook">
              <path d="M13.5 21v-8h2.7l.4-3h-3.1V8.1c0-.9.3-1.5 1.6-1.5h1.7V3.9c-.3 0-1.3-.1-2.5-.1-2.5 0-4.2 1.5-4.2 4.4V10H7.3v3h2.8v8h3.4Z" />
            </svg>
            <svg viewBox="0 0 24 24" role="img" aria-label="LinkedIn">
              <path d="M5 8.5a1.8 1.8 0 1 0 0-3.6 1.8 1.8 0 0 0 0 3.6ZM3.5 10h3v10h-3zM9 10h2.9v1.4h.1c.4-.8 1.4-1.7 2.9-1.7 3.1 0 3.6 2 3.6 4.6V20h-3v-5.1c0-1.2 0-2.7-1.7-2.7s-1.9 1.3-1.9 2.6V20H9z" />
            </svg>
            <svg viewBox="0 0 24 24" role="img" aria-label="Instagram">
              <rect x="3.5" y="3.5" width="17" height="17" rx="5" />
              <circle cx="12" cy="12" r="4" />
              <circle cx="17.5" cy="6.8" r="1" />
            </svg>
          </div>
        </div>
      </div>
    </footer>
  );
}
