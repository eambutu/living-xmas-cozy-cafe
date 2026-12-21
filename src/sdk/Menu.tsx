import type { ButtonHTMLAttributes, ReactNode } from "react";
import "./menu.css";

// A two-ink maker's mark, shared by the tavern's printed menus.
export function HouseMark() {
  return (
    <svg aria-hidden="true" width="76" height="64" viewBox="0 0 76 64" fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round">
      {[false, true].map((flip) => (
        <g key={String(flip)} transform={flip ? "translate(76) scale(-1 1)" : undefined}>
          <path d="M36 58Q6 54 8 23M10 38Q4 34 3 25M16 46Q7 43 2 35M23 52Q10 51 6 45M29 56Q18 58 13 54" />
          <path d="M9 32Q12 27 13 21M13 42Q11 35 16 30M18 48Q15 42 18 37M26 54Q21 50 22 46" />
          <path d="m16 7 1.3 5 4 1-4 1.2L16 19l-1.2-4.8-4-1.2 4-1z" fill="currentColor" stroke="none" />
          <circle cx="29" cy="57" r="2.6" fill="#c96743" />
          <circle cx="23" cy="60" r="1.7" fill="#c96743" />
          <circle cx="6" cy="16" r="1" fill="currentColor" />
        </g>
      ))}
      <path d="M31 21c3-5-6-6-1-12m8 11c4-7-7-8 0-17m6 18c5-5-4-7 1-11" strokeWidth="1.6" />
      <path d="M51 28c13-5 9 10-3 10" strokeWidth="2.5" />
      <path d="M21 27q1 15 11 17h8q10-2 12-17z" fill="#fff0c6" />
      <ellipse cx="36.5" cy="27" rx="15.5" ry="3" fill="#183e36" strokeWidth="1.6" />
      <path d="M36 32v9m-4-7 8 5m-8 0 8-5" stroke="#184537" strokeWidth="1.3" />
      <path d="M19 45q18 9 36 0z" fill="currentColor" />
    </svg>
  );
}

interface MenuSheetProps {
  title: string;
  eyebrow: string;
  onClose: () => void;
  children: ReactNode;
  label?: string;
  id?: string;
  role?: "region" | "dialog";
  busy?: boolean;
  className?: string;
}

export function MenuSheet({ title, eyebrow, onClose, children, label, id, role = "dialog", busy, className = "" }: MenuSheetProps) {
  return (
    <section id={id} role={role} aria-label={label ?? title} aria-busy={busy || undefined} className={`menu-sheet ${className}`}>
      <header className="menu-masthead">
        <HouseMark />
        <div>
          <div className="menu-caption">{eyebrow}</div>
          <h2>{title}</h2>
        </div>
        <button type="button" autoFocus={role === "dialog"} aria-label="Close" title="Close" onClick={onClose} className="menu-close">
          <svg aria-hidden="true" width="16" height="16" viewBox="0 0 16 16" stroke="currentColor" strokeWidth="1.8">
            <path d="M3 3l10 10M3 13 13 3" />
          </svg>
        </button>
      </header>
      <div className="menu-paper">{children}</div>
    </section>
  );
}

export function MenuRule({ children }: { children: ReactNode }) {
  return <h3 className="menu-rule menu-caption">{children}</h3>;
}

export function MenuAction({ className = "", type = "button", ...props }: ButtonHTMLAttributes<HTMLButtonElement>) {
  return <button type={type} className={`menu-action ${className}`} {...props} />;
}

export function MenuTabs({ label, children }: { label: string; children: ReactNode }) {
  return <div role="group" aria-label={label} className="menu-tabs">{children}</div>;
}
