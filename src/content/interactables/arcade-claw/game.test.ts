import { bed, chute, collect, Crane, high, isPrize, shelfOf, toys } from "./game";

// Compile this file with tsc --module commonjs --target es2022 --skipLibCheck
// --outDir /tmp/claw and run node --test /tmp/claw/game.test.js.
function check(condition: boolean, message: string) {
  if (!condition) throw new Error(message);
}

for (const toy of toys) {
  const game = new Crane();
  game.steer(toy.x, toy.z);
  check(game.target === toy, "Each prize has its own reachable position");
  check(game.drop() && !game.drop(), "Only one drop per play");
  game.steer(-toy.x, -toy.z);
  check(!game.advance(700) && game.height < high && game.target === toy, "Locked while lowering");
  check(!game.advance(350) && game.grip === 1 && game.toyHeight === bed, "Grab at the bed");
  check(!game.advance(400) && game.toyHeight > bed && game.height < high, "Lift the chosen plush");
  check(!game.advance(900) && game.travel === .5 && game.grip === 1, "Carry without awarding");
  check(!game.advance(1049) && game.travel === 1 && game.toyHeight < bed, "Release into chute");
  check(game.advance(1) === toy.prize && game.phase === "aim", "Award upon delivery");
  check(game.x === chute.x && game.z === chute.z && !game.advance(5000), "No repeat award");
}

const miss = new Crane();
miss.steer(5, -5);
check(miss.x === 2 && miss.z === -2, "Rails limit travel");
miss.steer(-1, 0);
miss.drop();
check(!miss.advance(5000) && miss.result === "miss" && miss.grip === 0, "Empty lift resets");
miss.steer(1, 0);
check(miss.drop() && miss.advance(5000) === "bear", "Recover after a miss even on slow frames");

const initial = { bear: 3, penguin: -1, mug: "two", fake: 12 };
const win = { prize: "bear", id: "1-2" } as const;
const saved = collect(initial, win);
check(collect(saved, win).bear === 4, "Retry after lost response does not duplicate a win");
check(collect(saved, { ...win, id: "3-4" }).bear === 5, "Distinct deliveries count independently");
const retry = { ...win, before: shelfOf(initial) };
let latest = saved;
for (let i = 0; i < 63; i++) latest = collect(latest, { prize: "mug", id: "2-" + i });
check(collect(latest, retry).bear === 4, "Oldest known delivery still deduplicates");
latest = collect(latest, { prize: "mug", id: "2-63" });
let blocked = false;
try { collect(latest, retry); } catch { blocked = true; }
check(blocked && latest.bear === 4, "Evicted delivery cannot be counted twice on retry");
check(collect(latest, { prize: "bear", id: "5-6" }).bear === 5, "A failed initial read has no retry baseline");
check(collect(latest, { ...retry, prize: "penguin" }).penguin === 1, "Retry when prize count hasn't moved");
check(initial.bear === 3 && saved.bear === 4, "Pure conflict-replayable update");
check(saved.penguin === 0 && saved.mug === 0 && !("fake" in saved), "Ignore malformed counts");
check(shelfOf(JSON.parse(JSON.stringify(saved))).bear === 4, "Reload saved collection");
check(!isPrize("constructor") && !isPrize(null) && isPrize("snowman"), "Validate room events");
