import { stickerLabels, type StickerId } from "../../../../party/stickers";

const ink = "#553021";
const cream = "#fff6da";
const butter = "#ffdc91";
const berry = "#c34c40";
const blush = "#ee9274";
const pine = "#386754";
const sage = "#97b497";
const honey = "#d99452";

function Spark({ x, y, size = 1 }: { x: number; y: number; size?: number }) {
  return (
    <path transform={`translate(${x} ${y}) scale(${size})`} fill={butter} strokeWidth="2.5"
      d="M0-10Q1-1 8 0Q1 1 0 10Q-1 1-8 0Q-1-1 0-10Z" />
  );
}

function Steam() {
  return <path fill="none" stroke="#aa6a3e" strokeWidth="4" d="M30 26c6-7-7-9-1-16m14 13c8-7-7-11 1-18m13 21c6-7-6-9 0-14" />;
}

function Cocoa() {
  return (
    <>
      <Steam />
      <path fill="none" strokeWidth="14" d="M65 48c30-13 24 26-1 23" />
      <path fill="none" stroke={berry} strokeWidth="7" d="M65 48c30-13 24 26-1 23" />
      <path fill={berry} d="M14 39q0 32 8 41t40 3q10-3 10-44Z" />
      <path stroke={blush} strokeWidth="5" d="M22 52l2 14" />
      <ellipse cx="43" cy="39" rx="29" ry="9" fill="#8e4f32" stroke={cream} strokeWidth="5" />
      <ellipse cx="43" cy="39" rx="30" ry="10" fill="none" />
      <g fill={cream} strokeWidth="2.5">
        <rect x="26" y="31" width="15" height="12" rx="4" transform="rotate(12 33 37)" />
        <rect x="45" y="28" width="16" height="13" rx="4" transform="rotate(-14 53 34)" />
      </g>
      <path stroke="none" fill={cream} d="M44 78C13 58 41 50 44 61C50 50 74 59 44 78" />
      <Spark x={77} y={21} size={0.8} />
    </>
  );
}

function Wave() {
  return (
    <>
      <path fill={pine} d="M17 80q18-29 42-15l16 16q-27 14-58-1Z" />
      <circle cx="20" cy="36" r="13" fill={honey} />
      <circle cx="20" cy="36" r="6" fill="#9f5437" stroke="none" />
      <path fill={honey} d="M12 53C11 17 70 16 71 51S13 82 12 53Z" />
      <g fill={ink} stroke="none">
        <circle cx="28" cy="49" r="3.4" /><circle cx="52" cy="49" r="3.4" />
        <ellipse cx="40" cy="59" rx="13" ry="10" fill={cream} />
        <ellipse cx="40" cy="55" rx="5" ry="3.5" />
        <ellipse cx="21" cy="57" rx="5" ry="3" fill={blush} />
        <ellipse cx="60" cy="57" rx="5" ry="3" fill={blush} />
      </g>
      <path fill="none" strokeWidth="2.6" d="M40 56v4m-6 1q3 4 6-1q3 5 6 1" />
      <path fill={berry} d="M20 29Q33-8 76 16L65 36Z" />
      <path fill={cream} d="M24 20q24-4 43 9c8 5 2 16-5 13Q41 32 22 34c-9 1-9-13 2-14Z" />
      <circle cx="76" cy="17" r="10" fill={cream} />
      <path fill={honey} d="M59 80q-1-26 12-28c22-4 15 32-4 32" />
      <path stroke="none" fill={ink} d="M67 69q8-12 12 1q-6 5-12-1" />
      <path strokeWidth="4" d="M68 62h0m6-3h0m5 5h0M80 45l2-6m5 11 5-3" />
    </>
  );
}

function Snow() {
  return (
    <g transform="translate(48 48)">
      {[0, 60, 120, 180, 240, 300].map((angle) => (
        <g key={angle} transform={`rotate(${angle})`}>
          <path stroke={pine} strokeWidth="10" d="M0 0V-39M-10-30 0-21 10-30" fill="none" />
          <path stroke="#a7d6ca" strokeWidth="4" d="M0 0V-39M-10-30 0-21 10-30" fill="none" />
          <circle cx="20" cy="-34" r="3.8" fill={butter} strokeWidth="2.5" />
        </g>
      ))}
      <path d="M0-20 17-10 17 10 0 20-17 10-17-10Z" fill={cream} stroke={pine} />
      <path d="M0 11C-22-4-5-15 0-5C6-15 22-4 0 11" stroke="none" fill={berry} />
    </g>
  );
}

function Latte() {
  return (
    <>
      <ellipse cx="44" cy="52" rx="39" ry="36" fill={sage} />
      <rect x="64" y="46" width="27" height="19" rx="9" fill={cream} transform="rotate(24 64 46)" />
      <circle cx="43" cy="46" r="33" fill={cream} />
      <circle cx="43" cy="46" r="26" fill="#b96b39" strokeWidth="2.5" />
      <g transform="rotate(-14 43 46)" fill={cream} stroke="none">
        <path d="M43 60C4 40 36 24 43 37C49 24 81 40 43 60" />
        <path d="M22 42q1 19 22 25q-17-11-22-25M64 42Q63 61 42 67q17-11 22-25" />
      </g>
      <Spark x={78} y={16} />
      <Spark x={15} y={15} size={0.65} />
    </>
  );
}

function Thanks() {
  return (
    <>
      <ellipse cx="45" cy="78" rx="36" ry="10" fill={sage} />
      <path fill="none" strokeWidth="12" d="M72 49c25-10 21 18-6 17" />
      <path fill="none" stroke={cream} strokeWidth="6" d="M72 49c25-10 21 18-6 17" />
      <path fill={pine} d="M12 35Q11 76 36 79h17Q76 75 76 35Z" />
      <ellipse cx="44" cy="35" rx="32" ry="7" fill={honey} />
      <path fill="none" stroke={cream} strokeWidth="2.6" d="M50 35q21-2 18 15" />
      <path fill={butter} strokeWidth="2.3" d="M68 48l9 10-10 7-7-12Z" />
      <g stroke="none" fontWeight="800" fontSize="23" textAnchor="middle">
        <text x="43" y="24" transform="rotate(-6 43 24)" fill={berry}>thank</text>
        <text x="39" y="64" fill={cream}>you</text>
      </g>
      <Spark x={82} y={17} size={0.72} />
    </>
  );
}

function Nap() {
  return (
    <>
      <path fill={pine} d="M6 71q5-19 43-17t41 20Q84 90 42 87T6 71Z" />
      <path fill={honey} d="M23 64Q28 16 68 27c27 6 30 44-3 48Z" />
      <path stroke="#a5532e" strokeWidth="6" d="M64 31l-3 10m14-4-5 9" />
      <path fill={cream} d="M12 49 11 22q0-7 21 9l10-1q16-21 18-12l2 26C77 83 1 86 12 49Z" />
      <path stroke="none" fill={honey} d="M14 25q20 13 20 9l-3 10-17 4Zm29 8 14-14 3 24-14-1Z" />
      <path fill="none" d="M18 53q5 6 11-1m11-1q6 5 11-2M33 58h4l-2 2Z" />
      <path strokeWidth="2.6" d="M16 60 6 58m12 6L8 67" />
      <path fill={honey} d="M86 54q-3 14-28 10c-17-3-20 15-1 16q24 2 29-12" />
      <path fill="none" stroke={pine} d="M68 13h7l-7 8h7m6-15h8l-8 9h8" />
    </>
  );
}

function Party() {
  return (
    <>
      <path fill={berry} d="M10 82 29 34 61 65 15 87Q7 90 10 82Z" />
      <path fill={butter} strokeWidth="2.5" d="m16 67 6-15 26 19-14 7Z" />
      <ellipse cx="45" cy="49" rx="23" ry="10" transform="rotate(45 45 49)" fill="#8a4932" />
      <path fill="none" strokeWidth="5" stroke={pine} d="M42 43C36 18 61 30 49 7m6 46c22-15 14 11 33 3" />
      <path stroke={berry} strokeWidth="5" fill="none" d="M27 24q-3-12-16-7m61 20 11-6M67 73l9 7" />
      <Spark x={68} y={19} size={1.4} />
      <Spark x={12} y={42} size={0.7} />
      <circle cx="85" cy="72" r="4" fill={sage} />
      <circle cx="35" cy="10" r="3" fill={butter} />
    </>
  );
}

function Laugh() {
  return (
    <>
      <circle cx="47" cy="51" r="37" fill="#b76c37" />
      <circle cx="46" cy="48" r="32" fill={honey} stroke={cream} strokeDasharray="5 6" />
      <g transform="rotate(-10 46 48)">
        <path fill="none" strokeWidth="5" d="m29 33 9 8-11 2m36-10-9 8 11 2" />
        <path fill={ink} d="M29 53q17 4 34-1C57 78 35 79 29 53Z" />
        <path fill={blush} stroke="none" d="M36 64q10-8 20 0-10 12-20 0" />
        <path fill="#b9ded5" d="M18 45C0 43 2 63 12 58Q17 56 18 45Zm56 0c18-2 16 18 6 13q-5-2-6-13Z" />
      </g>
      <path stroke={berry} strokeWidth="5" d="M73 17l5-9m4 16 8-4" />
    </>
  );
}

function Mitten() {
  return (
    <>
      <path fill={berry} d="M23 74Q10 45 31 38q9-4 11-19c3-19 24-12 16 16 30-6 28 24 7 42Z" />
      <path fill="none" stroke={blush} d="M56 36q-14 4-11 15m31-3-10 2m6 10-8 1" />
      <rect x="17" y="69" width="55" height="17" rx="6" fill={cream} transform="rotate(5 44 77)" />
      <path stroke={pine} strokeWidth="3" d="m26 73-1 7m10-6-1 7m10-6-1 7m10-6-1 7m10-6-1 7" />
      <path stroke={cream} d="M25 55h16m-12-7 8 14m-8 0 8-14" />
      <Spark x={21} y={22} />
      <Spark x={77} y={16} size={0.8} />
    </>
  );
}

function Brb() {
  return (
    <g transform="rotate(7 48 48)">
      <path fill={cream} d="M21 25h54l-7 56q-21 8-40 0Z" />
      <path fill={pine} d="M15 29v-8l6-2 2-10h50l2 10 6 2v8Z" />
      <path stroke={sage} d="M26 19h43" />
      <path fill={butter} d="M20 39h56l-3 31q-25 4-50 0Z" />
      <text fill={ink} stroke="none" x="48" y="62" fontSize="25" fontWeight="800" textAnchor="middle">brb</text>
      <path fill="none" stroke={berry} strokeWidth="4" d="M5 45h7m-3 10h5m68-20 7-4m-6 13h8" />
    </g>
  );
}

function Hug() {
  return (
    <>
      <path fill={cream} d="M28 35C1-1 36-9 42 30h10c6-40 41-31 14 5C106 75-6 81 28 35Z" />
      <path stroke={blush} strokeWidth="6" d="m27 16 6 12m34-12-6 12" />
      <path strokeWidth="6" d="M35 45h0m24 0h0" />
      <path strokeWidth="2.6" d="m44 48 6 5m0-5-6 5" />
      <path fill={berry} d="M47 89C-10 64 32 39 47 61 63 38 104 65 47 89Z" />
      <path fill={cream} d="M23 55c24-2 15 21 3 16Q10 66 23 55Zm48 0c-24-2-15 21-3 16q16-5 3-16Z" />
      <Spark x={10} y={40} size={0.7} />
      <Spark x={85} y={38} size={0.7} />
    </>
  );
}

function Toast() {
  return (
    <>
      <g transform="translate(5 5) scale(.896)">
        {[false, true].map((right) => (
          <g key={String(right)} transform={right ? "translate(96) scale(-1 1)" : undefined}>
            <g transform="rotate(15 42 29)">
              <path fill="none" strokeWidth="9" d="M18 44C-2 38 0 65 19 63" />
              <path fill="none" stroke={cream} strokeWidth="3" d="M18 44C-2 38 0 65 19 63" />
              <path fill={right ? pine : berry} d="M15 31h32v43q-16 5-32 0Z" />
              <ellipse fill={butter} cx="31" cy="31" rx="16" ry="5" />
              <path fill="none" stroke={cream} d="m17 52 7 6 7-6 7 6 7-6" />
              <path fill="none" stroke={cream} strokeWidth="2" d="M18 67h26" />
            </g>
          </g>
        ))}
      </g>
      <path stroke={berry} strokeWidth="5" d="M35 18l-5-6m31 6 5-6" />
      <Spark x={48} y={14} />
    </>
  );
}

const illustrations = {
  cocoa: Cocoa, wave: Wave, snow: Snow, latte: Latte,
  thanks: Thanks, nap: Nap, party: Party, laugh: Laugh,
  mitten: Mitten, brb: Brb, hug: Hug, toast: Toast,
};

export function Sticker({ id, size = 52 }: { id: StickerId; size?: number }) {
  const Illustration = illustrations[id];
  return (
    <svg role="img" aria-label={stickerLabels[id]} width={size} height={size} viewBox="0 0 96 96"
      className="inline-block align-middle font-serif" stroke={ink} strokeWidth="3.7" strokeLinecap="round" strokeLinejoin="round">
      <Illustration />
    </svg>
  );
}
