// a8 through h1 in display order. Uppercase pieces belong to White.
export const files = "abcdefgh";
export const square = (i: number) => files[i % 8] + (8 - Math.floor(i / 8));
export const isWhite = (piece: string) => piece >= "A" && piece <= "Z";
export const promotions = ["q", "r", "b", "n"] as const;
export type Move = { from: number; to: number; promote?: typeof promotions[number] };
type Position = {
  board: string;
  white: boolean;
  rooks: number[]; // Original corner squares still eligible for castling
  ep: number;
};

export const start: Position = {
  board: "rnbqkbnrpppppppp" + ".".repeat(32) + "PPPPPPPPRNBQKBNR",
  white: true, rooks: [0, 7, 56, 63], ep: -1,
};

function attacks(board: string, from: number, to: number) {
  const dx = to % 8 - from % 8;
  const dy = Math.floor(to / 8) - Math.floor(from / 8);
  const diagonal = Math.abs(dx) === Math.abs(dy);
  const straight = !dx || !dy;
  switch (board[from].toLowerCase()) {
    case "p": return diagonal && dy === (isWhite(board[from]) ? -1 : 1);
    case "k": return Math.max(Math.abs(dx), Math.abs(dy)) === 1;
    case "n": return Math.abs(dx * dy) === 2;
    case "b": if (!diagonal) return false; break;
    case "r": if (!straight) return false; break;
    case "q": if (!straight && !diagonal) return false; break;
    default: return false;
  }
  const step = Math.sign(dx) + 8 * Math.sign(dy);
  for (let i = from + step; i !== to; i += step) {
    if (board[i] !== ".") return false;
  }
  return from !== to;
}

function threatened(board: string, target: number, white: boolean) {
  for (let i = 0; i < 64; i++) {
    if (board[i] !== "." && isWhite(board[i]) !== white && attacks(board, i, target)) return true;
  }
  return false;
}

function inCheck(board: string, white: boolean) {
  return threatened(board, board.indexOf(white ? "K" : "k"), white);
}

function canMove({ board, white, rooks, ep }: Position, from: number, to: number) {
  if (board[to] !== "." && isWhite(board[to]) === white) return false;
  const piece = board[from].toLowerCase();
  if (piece === "p" && board[to] === "." && to !== ep) {
    const step = white ? -8 : 8;
    return to === from + step || (Math.floor(from / 8) === (white ? 6 : 1)
      && to === from + 2 * step && board[from + step] === ".");
  }
  if (piece === "k" && from === (white ? 60 : 4) && Math.abs(to - from) === 2) {
    const rook = from + (to > from ? 3 : -4);
    const via = (from + to) / 2;
    return rooks.includes(rook) && attacks(board, rook, from)
      && !inCheck(board, white) && !threatened(board, via, white);
  }
  return attacks(board, from, to);
}

function movePieces({ board, white, ep }: Position, { from, to, promote }: Move) {
  const next = board.split("");
  const piece = board[from].toLowerCase();
  next[from] = ".";
  next[to] = promote ? (white ? promote.toUpperCase() : promote) : board[from];
  if (piece === "p" && to === ep) next[to + (white ? 8 : -8)] = ".";
  if (piece === "k" && Math.abs(to - from) === 2) {
    const rook = from + (to > from ? 3 : -4);
    next[(from + to) / 2] = board[rook];
    next[rook] = ".";
  }
  return next.join("");
}

export function legalMoves(position: Position) {
  const { board, white } = position;
  const moves: Move[] = [];
  for (let from = 0; from < 64; from++) {
    if (board[from] === "." || isWhite(board[from]) !== white) continue;
    for (let to = 0; to < 64; to++) {
      if (!canMove(position, from, to) || inCheck(movePieces(position, { from, to }), white)) continue;
      if (board[from].toLowerCase() === "p" && (to < 8 || to >= 56)) {
        for (const promote of promotions) moves.push({ from, to, promote });
      } else moves.push({ from, to });
    }
  }
  return moves;
}

function bareMaterial(board: string) {
  const pieces = board.replace(/[.k]/gi, "").toLowerCase();
  if (/^n?$/.test(pieces)) return true;
  if (/[^b]/.test(pieces)) return false;
  const colors = new Set<number>();
  for (let i = 0; i < 64; i++) {
    if (board[i].toLowerCase() === "b") colors.add((i + Math.floor(i / 8)) % 2);
  }
  return colors.size <= 1;
}

export function game(position = start, history: string[] = [], last?: Move) {
  const { board, white, rooks, ep } = position;
  const moves = legalMoves(position);
  const check = inCheck(board, white);
  const canCapture = moves.some(m => m.to === ep && board[m.from].toLowerCase() === "p");
  const key = [board, white, rooks, canCapture ? ep : -1].join("/");
  let result = "";
  if (!moves.length) result = check ? (white ? "Black wins by mate" : "White wins by mate") : "Draw · stalemate";
  else if (bareMaterial(board)) result = "Draw · insufficient material";
  else if (history.length >= 100) result = "Draw · 50 moves";
  else if (history.filter(k => k === key).length >= 2) result = "Draw · repetition";
  return { ...position, moves: result ? [] : moves, result, check, last, history: [...history, key] };
}

export type Game = ReturnType<typeof game>;

export function play(state: Game, move: Move) {
  if (!state.moves.includes(move)) return state;
  const { from, to } = move;
  const piece = state.board[from].toLowerCase();
  const irreversible = piece === "p" || state.board[to] !== ".";
  return game({
    board: movePieces(state, move),
    white: !state.white,
    ep: piece === "p" && Math.abs(from - to) === 16 ? (from + to) / 2 : -1,
    rooks: state.rooks.filter(i => i !== from && i !== to && !(piece === "k" && (i >= 56) === state.white)),
  }, irreversible ? [] : state.history, move);
}

const values: Record<string, number> = { ".": 0, p: 1, n: 3, b: 3, r: 5, q: 9, k: 0 };

export function chooseMove(state: Game) {
  let best: Move | undefined;
  let high = -Infinity;
  for (const move of state.moves) {
    const board = movePieces(state, move);
    const { to, promote } = move;
    let score = values[state.board[to].toLowerCase()] + Math.random();
    if (promote) score += values[promote] - 1;
    if (threatened(board, to, state.white)) score -= values[board[to].toLowerCase()];
    if (inCheck(board, !state.white)) score += 0.5;
    if (score > high) {
      high = score;
      best = move;
    }
  }
  return best;
}
