import type { Stamp } from "./paper";

export function Seal({ stamp }: { stamp: Stamp }) {
  const color = { Snowflake: "#a7332d", Fir: "#286151", Star: "#925515" }[stamp];
  return (
    <svg aria-hidden="true" viewBox="-20 -20 40 40" width="36" fill="none" stroke={color} strokeLinecap="round">
      <circle r="18" strokeWidth="1.5" />
      <circle r="15" strokeDasharray="1 3" />
      {stamp === "Snowflake" && [0, 60, 120].map(angle => (
        <path key={angle} transform={`rotate(${angle})`} strokeWidth="1.6"
          d="M0-11v22M-3-9l3 3 3-3M-3 9l3-3 3 3" />
      ))}
      {stamp === "Fir" && <path fill={color} d="M0-11l-6 8h3l-5 6h4l-5 5H9L4 3h4l-5-6h3zM0 8v4" />}
      {stamp === "Star" && <path fill={color} d="M0-11l3 7 8 1-6 5 2 8-7-4-7 4 2-8-6-5 8-1z" />}
    </svg>
  );
}

function Lantern({ x, y }: { x: number; y: number }) {
  return (
    <g transform={`translate(${x} ${y})`}>
      <path stroke="#f7b95a" d={`M0 ${-y + 19}V-14M0 13v12`} />
      <path fill="#c3472c" d="M0 19l-4 14 4-2 4 2z" />
      <rect x="-9" y="-17" width="18" height="34" rx="3" fill="#b53522" stroke="#ffac52" />
      <ellipse rx="14" ry="14" fill="#ff993e" stroke="#ffce64" />
      <ellipse rx="9" ry="14" fill="#ffe68b" />
      <path stroke="#de6a35" opacity=".65" d="M-11-8h22M-14-3h28M-14 3h28M-11 8h22" />
      <circle cy="20" r="2.5" fill="#ffbf52" />
    </g>
  );
}

export function Branch() {
  return (
    <>
      <svg aria-hidden="true" viewBox="0 0 360 160" fill="none" strokeLinecap="round">
        <Lantern x={26} y={75} />
        <Lantern x={334} y={99} />
        <path stroke="#502c26" strokeWidth="12" d="M-6 15Q75 42 161 31T366 19" />
        <path stroke="#814730" strokeWidth="4" d="M-6 17Q75 44 161 33T366 21" />
        <path stroke="#63372c" strokeWidth="5" d="M66 28l34-16 10-15m-10 15 35-6M283 21l-35-10-12-16" />
        <path stroke="#d4e4ed" strokeWidth="8" d="M-5 9Q70 36 159 25T366 13M78 22l23-14 26-4M281 16l-33-10-10-9" />
        <path stroke="#fff9e9" strokeWidth="5" d="M-5 7Q70 34 132 25M165 22Q265 9 306 12M320 10h41" />
        {[false, true].map(flip => (
          <g key={String(flip)} transform={flip ? "translate(360 -4) scale(-1 1)" : undefined}>
            <path stroke="#436c5d" strokeWidth="3" d="M77 37L26 24M33 23l12 10m-4-11 13 15m-5-13 13 13M52 19l17 15M39 18l14 11" />
            <g fill="#ce4531">
              <circle cx="66" cy="32" r="4" /><circle cx="74" cy="34" r="4" /><circle cx="69" cy="39" r="3" />
            </g>
            <path fill="#ffda87" d="M113 42l1 5 4 1-4 1-1 5-1-5-4-1 4-1zM8 104l2 6 4 1-4 1-2 5-1-5-4-1 4-1z" />
          </g>
        ))}
      </svg>
      <svg aria-hidden="true" viewBox="0 0 360 80">
        {[false, true].map(flip => (
          <g key={String(flip)} transform={flip ? "translate(360 7) scale(-1 1)" : undefined}>
            <path fill="#345365" d="M4 80L28 26l9 18 8-30 24 66z" />
            <path fill="#1a3946" d="M-20 80L0 54h-8L6 35h-7L11 8l12 27h-6l12 19h-7l18 26z" />
            <path fill="#b7d1d6" d="M4 25l7-17 7 17-8-5zM0 43l6-9 12 2 5 8-14-5z" />
          </g>
        ))}
        <path fill="#abc6d0" d="M0 65Q46 58 109 78Q267 83 360 61V80H0Z" />
        <path fill="#e1edf0" d="M0 68Q89 85 211 73T360 69V80H0Z" />
      </svg>
    </>
  );
}
