# Contributing to Living Xmas Cozy Cafe

Anyone on the internet can expand this 3D winter tavern! Open a PR with your favorite coding agent (Devin, Claude Code, Cursor, Codex, etc.) and once CI + Devin Review approve it, your creation deploys live automatically.

## 2-Minute Local Setup

```bash
pnpm install
pnpm dev:all   # Starts Next.js (port 3000) + PartyKit multiplayer (port 1999)
```

Open `http://localhost:3000` (open two tabs to test multiplayer + spatial chat).

### Fast Verification & Screenshots

```bash
pnpm verify                         # Fast parallel content validation, typecheck & lint (~3s)
pnpm test:content                   # Validate src/content/** contracts & light budget (<1s)
pnpm test:smoke                     # Playwright WebGL smoke test (dev or prod)
pnpm screenshot:content --changed   # Capture PNGs of your new rooms/interactables
```

## Starter Prompts for Your Coding Agent

Copy-paste any of these into your agent after cloning:

1. **Tavern Guestbook**:
   > Read `AGENTS.md`. Add a cozy wooden guestbook stand interactable at `src/content/interactables/guestbook/index.tsx` in the `tavern` room. Use `usePersistentState("guestbook", "entries", [])` so guests can leave short winter notes that persist across visits.
2. **Snowy Town Square**:
   > Read `AGENTS.md`. Build the `town-square` 3D room at `src/content/rooms/town-square/index.tsx` with snow-covered pines, warm streetlamps, a frozen pond, a snowman, and a portal back to `tavern`.
3. **Backroom Arcade**:
   > Read `AGENTS.md`. Build the `arcade` room at `src/content/rooms/arcade/index.tsx` with a portal back to `tavern`, plus a playable retro mini-game interactable with a persistent top-5 leaderboard using `usePersistentState`.
4. **Sleeping Tavern Cat**:
   > Read `AGENTS.md`. Add a low-poly sleeping cat interactable near the fireplace in `tavern` at `src/content/interactables/tavern-cat/index.tsx` that purrs/emits a cozy floating heart when guests pet it.
