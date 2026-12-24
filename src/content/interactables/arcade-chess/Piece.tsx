import { isWhite } from "./chess";

const silhouettes: Record<string, string> = {
  p: "M13 29Q18 26 18 20C10 14 16 8 20 8S30 14 22 20Q22 26 27 29Z",
  r: "M12 29L14 17L10 14V7H14V11H18V7H22V11H26V7H30V14L26 17L28 29Z M14 17H26",
  n: "M10 29Q11 23 18 18L12 20L8 16L14 9L14 5L19 8L23 6Q34 15 29 29Z M16 13L17 12 M22 13Q25 19 18 23",
  b: "M11 29L16 23Q7 18 20 6Q33 18 24 23L29 29Z M16 23H24 M24 11L19 17",
  q: "M12 29L13 23L8 10L16 16L20 6L24 16L32 10L27 23L28 29Z M13 23H27",
  k: "M12 29L13 23Q2 9 17 13L20 16L23 13Q38 9 27 23L28 29Z M13 23H27 M20 16V4 M16 8H24",
};

export function Piece({ piece }: { piece: string }) {
  const white = isWhite(piece);
  const kind = piece.toLowerCase();
  return (
    <svg aria-hidden="true" viewBox="0 0 40 40" className="w-[94%] drop-shadow-[0_1px_0_#40261b66]"
      stroke={white ? "#58351f" : "#ffdf9a"} strokeWidth={white ? 1.8 : 1.5}
      fill={white ? "#fff9e4" : "#21252a"} strokeLinejoin="round" strokeLinecap="round">
      <path d={silhouettes[kind]} />
      <path d="M11 29H29L32 34H8Z" />
      {kind === "q" && <g fill="#d89635">
        <circle cx="8" cy="10" r="1.8" /><circle cx="20" cy="6" r="1.8" /><circle cx="32" cy="10" r="1.8" />
      </g>}
    </svg>
  );
}
