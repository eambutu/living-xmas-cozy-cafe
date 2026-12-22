import type { ReactNode } from "react";

export function MapEmblem({ title, children }: { title: string; children: ReactNode }) {
  return (
    <svg viewBox="0 0 160 110" strokeLinecap="round" strokeLinejoin="round">
      <title>{title}</title>
      <ellipse cx="80" cy="96" rx="49" ry="8" fill="#b98448" opacity=".32" />
      <path fill="#cf8830" d="m28 26 3 9 7 3-7 3-3 9-3-9-7-3 7-3Zm106 22 2 7 6 2-6 2-2 7-2-7-6-2 6-2Z" />
      <g stroke="#512f26" strokeWidth="4" fill="#fff8e5">
        {children}
      </g>
    </svg>
  );
}
