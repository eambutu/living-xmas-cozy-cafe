import type { Recipe } from "./Treats";

export function MenuIllustration({ recipe }: { recipe: Recipe }) {
  return (
    <svg aria-hidden="true" width="46" height="40" viewBox="0 0 46 40" className="shrink-0">
      <ellipse cx="23" cy="33" rx="19" ry="3.5" fill="#e3cbab" />
      {recipe.iced && (
        <g strokeLinecap="round">
          <path d="M12 9h22l-2 22q-9 4-18 0z" fill={recipe.liquid} stroke="#795479" strokeWidth="1.5" />
          <path d="M13 11q10 5 20 0" fill="none" stroke="#fff5db" strokeWidth="4" />
          <ellipse cx="23" cy="9" rx="11" ry="4" fill="#ad603a" stroke="#fff7dd" strokeWidth="1.5" />
          {[16, 22, 28].map(x => (
            <rect key={x} x={x - 2} y={x === 22 ? 3 : 6} width="5" height="5" rx="1" fill="#c7ecff" stroke="white" transform={`rotate(${x === 22 ? -20 : 18} ${x} 7)`} />
          ))}
          <path d="M16 16l1 10" stroke="#fff" strokeWidth="2" />
          <path d="M22 29l3-10m-2 7-2-3m2 3 4-2" stroke="#416545" fill="none" />
          <path d="M24 21l2-5" stroke="#693e90" strokeWidth="3" strokeDasharray="1 2" />
        </g>
      )}
      {recipe.kind === "drink" && !recipe.iced && (
        <g strokeLinecap="round">
          <path d="M30 16c15-5 12 12-1 10" fill="none" stroke={recipe.glaze} strokeWidth="4" />
          <path d="M7 14h27c0 14-5 19-13 19S7 28 7 14" fill={recipe.glaze} stroke="#aa794b" />
          <ellipse cx="20.5" cy="14" rx="13" ry="4" fill={recipe.liquid} stroke="#daa653" strokeWidth="1.6" />
          <path d="M15 14q1-2 5 0 6-2 6 0l-6 2z" fill="#fff4ce" />
          <path d="M16 9q2-2 0-4m6 3q3-2 0-6m6 7q2-2 0-4" stroke="#c39258" strokeWidth="1.75" fill="none" />
          <path d="m20 21 1.5 3 3 1-3 1-1.5 3-1.5-3-3-1 3-1z" fill="#efc574" />
        </g>
      )}
      {recipe.name === "Butter Croissant" && (
        <g stroke="#ad5d30" strokeWidth="1.4" fill="#ed9a30">
          <path d="M13 14C4 14 2 31 8 32l9-13m16-5c9 0 11 17 5 18l-9-13" />
          <path d="M12 13Q8 20 14 27l9-4 9 4q6-7 2-14-11-8-22 0z" fill="#f6b041" />
          <path d="M16 10q7-6 14 0l-3 14q-4 1-8 0z" />
          <path d="M20 13q3-2 6 0" stroke="#ffe8a6" strokeWidth="3" strokeLinecap="round" />
        </g>
      )}
      {recipe.name === "Strawberry Shortcake" && (
        <g>
          <rect x="6" y="16" width="34" height="17" rx="3" fill="#edb456" />
          <path d="M6 16h34M6 25h34" stroke="#fffef6" strokeWidth="6" />
          <path d="M16 10c0-9 14-9 14 0q-7 12-14 0" fill="#c64232" />
          <path d="M22 6q-7 0-6-5l7 3q5-5 7-3-1 5-8 5" fill="#557c42" />
          {[12, 23, 34].map((x) => <circle key={x} cx={x} cy="25" r="2.6" fill="#e5654c" />)}
        </g>
      )}
      {recipe.name === "Matcha Scone" && (
        <g stroke="#667532" strokeLinejoin="round" strokeWidth="1.5">
          <path d="M6 16 38 21V30L6 31Z" fill="#bfbc64" />
          <path d="M6 16 17 6 38 21 6 23Z" fill="#91a342" />
          <path d="M12 17h3m2-5h3m2 6h4" stroke="#fff9ed" strokeWidth="3" />
        </g>
      )}
      {recipe.name === "Chestnut Mont Blanc" && (
        <g>
          <rect x="6" y="26" width="34" height="7" rx="3" fill="#df9a47" />
          <path d="M8 24h30M11 20h24M14 16h18M18 12h10" stroke="#b87545" strokeWidth="4" strokeLinecap="round" />
          <circle cx="23" cy="7" r="5" fill="#6b3524" />
        </g>
      )}
      {recipe.name === "Matcha Roll" && (
        <g>
          <rect x="7" y="7" width="33" height="26" rx="12" fill="#5e7835" />
          <circle cx="20" cy="20" r="13" fill="#96ab48" />
          <path d="M19 20c0-4 5-3 5 0 1 8-12 7-11-1 0-10 16-10 16 2" fill="none" stroke="#fff6da" strokeWidth="3" strokeLinecap="round" />
        </g>
      )}
      {recipe.name === "Cinnamon Roll" && (
        <g>
          <rect x="5" y="15" width="36" height="18" rx="8" fill="#ad5729" />
          <ellipse cx="23" cy="18" rx="18" ry="11" fill="#ed9b43" />
          <path d="M23 18c-4 0-3-4 2-3 8 1 4 8-4 7C5 21 12 9 26 11c15 2 12 13 2 14v5m-16-9v6" fill="none" stroke="#fff4d4" strokeWidth="2.7" strokeLinecap="round" />
        </g>
      )}
      {recipe.name === "Gingerbread" && (
        <g transform="rotate(12 23 20)">
          <path d="M14 20h18M23 20l-7 11m7-11 7 11" stroke="#af5b2d" strokeWidth="9" strokeLinecap="round" />
          <circle cx="23" cy="11" r="8.5" fill="#c6783c" />
          <path d="M19 10h2m4 0h2m-7 3q3 3 6 0m-3 10v2" stroke="#fff6da" strokeWidth="1.8" fill="none" />
          <path d="M17 19h12" stroke="#b6322f" strokeWidth="3" />
        </g>
      )}
    </svg>
  );
}
