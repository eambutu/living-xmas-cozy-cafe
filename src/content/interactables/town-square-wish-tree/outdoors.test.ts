import { addServing, readServings } from "../cocoa-cart/counter";
import { drawBottle, plainText, readStamp, wishText } from "./paper";

// Compile with tsc --module commonjs --target es2022 --skipLibCheck --outDir /tmp/outdoors,
// then node --test /tmp/outdoors/town-square-wish-tree/outdoors.test.js.
function check(ok: boolean, reason: string) {
  if (!ok) throw new Error(reason);
}

check(plainText(" \n\t\u202e\u200b", 160) === "", "Invisible-only wishes cannot be hung");
check(plainText("\u200d", 160) === "\u200d", "Keep previously accepted notes on a shared read or append");
check(wishText("\u200d \ufe0f\u2060", 160) === "", "A stamp cannot stand in for visible writing");
check(wishText("☃️ and 👨‍👧", 160) === "☃️ and 👨‍👧", "Preserve variation selectors and joins in visible wishes");
check(plainText("  Good\n luck\u0000! ", 160) === "Good luck !", "Normalize control characters");
check(plainText("a".repeat(159) + "❄冬", 160) === "a".repeat(159) + "❄", "Bound the note");
check(plainText("a".repeat(31) + "🎄", 32) === "a".repeat(31), "Do not split a guest name's last glyph");

for (const stamp of ["Snowflake", "Fir", "Star"]) {
  check(readStamp(`123-456-789-${stamp}`) === stamp, "Preserve each stamp through an older client's ID-only copy");
}
for (const id of [undefined, "123-456-789", "Fir", "123-Fir\u202e", "123-<svg>", "123-Star-extra"]) {
  check(readStamp(id) === "Snowflake", "Legacy IDs and unrecognized suffixes use the default stamp");
}

const mine = { authorId: "pip", message: "My bottle" };
const other = { authorId: "jun", message: "Hello Pip" };
check(!drawBottle([], "pip"), "Empty shore");
check(!drawBottle([mine, { authorId: "", message: "unattributed" }], "pip"), "Only known other authors");
check(drawBottle([mine, other, mine], "pip") === other, "Never draw your own bottle");

const first = addServing(null, "cocoa");
const next = addServing(first, "chestnuts");
const replay = addServing(next, "cocoa");
check(first.chestnuts === 0 && next.cocoa === 1, "No mutation of previous snapshots");
check(replay.cocoa === 2 && replay.chestnuts === 1, "Replay on top of another visitor's order");
for (const invalid of [-1, "3", 1.5, 1e30, null]) {
  const orders = readServings({ chestnuts: invalid, cocoa: 4 });
  check(orders.chestnuts === 0 && orders.cocoa === 4, "Sanitize each persisted total independently");
}
