export function MicIcon({ muted = false }: { muted?: boolean }) {
  return (
    <svg width="16" height="16" aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round">
      <rect x="9" y="2" width="6" height="11" rx="3" />
      <path d="M5 10a7 7 0 0 0 14 0M12 17v5M8 22h8" />
      {muted && <path d="M3 3l18 18" />}
    </svg>
  );
}
