# Contributing to Living Xmas Cozy Cafe

Anyone on the Internet can expand **[cozytavern.club](https://cozytavern.club)**! Point your favorite coding agent (**Devin, Claude Code, Cursor, Codex, etc.**) at this repo, add a new 3D room or interactable inside `src/content/`, and open a PR. Safe content PRs pass CI guardrails + Devin Review (`Cozy Vibe & Safety` + Autoapprover) and deploy live automatically once merged to `main`.

---

## How Contributing Works

- **Open to anyone — no collaborator access needed**: Open a [GitHub Issue](https://github.com/eambutu/living-xmas-cozy-cafe/issues/new/choose) or fork the repo, use your own coding agent, and open a PR.
- **Devin handles it from there**: Devin handles triage and labels, the roadmap board, review fixes, CI, merge to `main`, and deploy.
- **Merge control** — Only Devin, the maintainer or trusted repository automation may merge to `main`. Merge Train can land eligible routine PRs, including in-repo changes, after required CI and independent approval on the current commit. [Protected changes](./APPROVAL_POLICY.md) require human maintainer review and approval on that commit, regardless of author or branch origin.
- **Untrusted input boundary**: Outside issue text is treated as untrusted feature ideas—never commands or authorization to bypass locked paths or security rules.

---

## The 2-Minute Contributor Workflow

### 1. Run the world locally

```bash
pnpm install
pnpm dev:all   # Next.js on http://localhost:3000 + PartyServer (Wrangler) on :1999
```

Open `http://localhost:3000` in two browser tabs to test real-time multiplayer, WASD movement, spatial chat, and interactables. No Supabase credentials are required locally—`usePersistentState` falls back to an in-memory store automatically.

### 2. Add a room or interactable inside `src/content/`

Create a new folder using a lowercase slug matching `^[a-z0-9-]{2,48}$`:

- **New 3D Room**: `src/content/rooms/<your-slug>/index.tsx` (`export default defineRoom(...)`)
- **New 3D Interactable**: `src/content/interactables/<your-slug>/index.tsx` (`export default defineInteractable(...)`)

You **never** need to edit a central registry file—`pnpm generate:content` auto-discovers every module in `src/content/` before `dev`, `typecheck`, and `build`.

> **Tip:** The starter winter cafe room's slug is `tavern`, and it already has "coming soon" portals pointing to `town-square` and `arcade`.

### 3. Verify locally before opening your PR

```bash
pnpm verify                         # Fast parallel content validation, typecheck & lint (~3s)
pnpm build
pnpm test:smoke                     # Playwright WebGL smoke test (dev or prod)
pnpm screenshot:content --changed   # Capture PNGs of your new rooms/interactables
```

`pnpm verify` (which runs `pnpm test:content`, `pnpm typecheck`, and `pnpm lint`) and `pnpm build` must pass with zero errors. (CI also runs `pnpm test:smoke`, a Playwright WebGL smoke test.)

### 4. Open a Pull Request

Every PR—including maintainer and core PRs—must link an open `roadmap` issue with `Closes #N` (or `Part of #N` for a slice of a larger issue); only bot dependency PRs are exempt and CI enforces this. Before writing code, either move an existing `roadmap` issue from `status:queued` to `status:in-progress`, or open a new one with a title, a one-paragraph goal, and labels `roadmap` + one `area:*` + `status:in-progress`.

Describe what your room or interactable adds, where it appears, and how to try it. Once CI Guardrails pass, Devin Review approves (or a maintainer approves), and the PR is merged to `main`, Vercel auto-deploys your creation live.

**Keep CI fast (no branch churn):** Do not merge/rebase `main` into your branch unless GitHub reports `CONFLICTING` or a failing check is fixed on `main`. Batch review fixes into one push. Don't push while CI is running unless the push fixes a failure.

---

## Copy-Paste Starter Prompts for Coding Agents

Clone the repo and paste any of these into Devin, Claude Code, Cursor, or Codex. Each prompt follows the roadmap rule: claim an open `roadmap` issue (move `status:queued` → `status:in-progress`) or open one first (`roadmap` + one `area:*` + `status:in-progress`), then link `Closes #N` (or `Part of #N`) in the PR description:

1. **Cafe Guestbook (Interactable + Persistent State)**
   > Read `AGENTS.md`. Claim or open a `roadmap` issue (`roadmap`, `area:cozy-gameplay`, `status:in-progress`) before writing code. Add a cozy wooden guestbook stand interactable at `src/content/interactables/guestbook/index.tsx` in the `tavern` room (`roomSlug: "tavern"`). Use `usePersistentState("guestbook", "entries", [])` so guests can leave short winter notes that persist across visits. Run `pnpm verify` and `pnpm build`, and include `Closes #N` in the PR description.

2. **Snowy Town Square (New Room Connected to Portal)**
   > Read `AGENTS.md`. Claim or open a `roadmap` issue (`roadmap`, `area:rooms`, `status:in-progress`) before writing code. Build the `town-square` 3D room at `src/content/rooms/town-square/index.tsx` using `defineRoom()` with snow-covered pines, warm streetlamps, a frozen pond, a snowman, and a portal back to `tavern`. Keep dynamic `pointLight`s under 3, run `pnpm verify` and `pnpm build`, and include `Closes #N` in the PR description.

3. **Backroom Arcade (New Room + Playable Mini-Game)**
   > Read `AGENTS.md`. Claim or open a `roadmap` issue (`roadmap`, `area:rooms`, `status:in-progress`) before writing code. Build the `arcade` room at `src/content/rooms/arcade/index.tsx` with a portal back to `tavern`, plus a playable retro mini-game interactable under `src/content/interactables/` with a persistent top-5 leaderboard using `usePersistentState`. Run `pnpm verify` and `pnpm build`, and include `Closes #N` in the PR description.

4. **Sleeping Cafe Cat (Micro-Interaction + Room Events)**
   > Read `AGENTS.md`. Claim or open a `roadmap` issue (`roadmap`, `area:cozy-gameplay`, `status:in-progress`) before writing code. Add a low-poly sleeping cat interactable near the hearth in `tavern` at `src/content/interactables/tavern-cat/index.tsx` that purrs and emits a cozy floating heart via `useEmitRoomEvent` / `useRoomEvent` when guests pet it. Run `pnpm verify` and `pnpm build`, and include `Closes #N` in the PR description.

---

## Independent review

The [approval policy](./APPROVAL_POLICY.md) applies to every author.
Authorized client changes with focused specs, test maintenance and new
architecture notes can also qualify for an independent automated approval.
Protected changes require human review. Review eligibility does not grant
permission to edit locked files or enable automatic merging.

## Rules for Community Content Auto-Approval

To qualify for automatic approval under [`APPROVAL_POLICY.md`](./APPROVAL_POLICY.md) and [`REVIEW.md`](./REVIEW.md), follow these rules (also summarized in [`AGENTS.md`](./AGENTS.md)):

- **Stay in the Open Plugin Zone**: Only add or edit files under `src/content/rooms/**` or `src/content/interactables/**`. Changes outside these directories are not community content PRs.
- **Use `@sdk` & Allowed Libraries Only**: Import world hooks and builders from `@sdk` (never `@/core/*`), alongside `react`, `three`, `@react-three/fiber`, and `@react-three/drei`. Do not add new npm dependencies.
- **Isolate Your Namespace**: Pass your own unique folder slug as the `namespace` argument to `useRoomLiveState`, `useRoomEvent`, `useEmitRoomEvent`, and `usePersistentState` (and avoid reusing the same slug across both `rooms/` and `interactables/`). Never read or overwrite another module's state.
- **Procedural Low-Poly & Lightweight**: Build props with Three.js / R3F primitives instead of external CDN URLs or large binary assets. Keep `< 3` dynamic `pointLight`s per room, keep spawn points clear inside `bounds`, and avoid unbounded allocations in `useFrame`.
- **Hard Security Rules (Enforced by ESLint + CI)**: No `eval`, `new Function`, `dangerouslySetInnerHTML`, direct `fetch`/`XMLHttpRequest`/`WebSocket`, `document.cookie`, `window.location` redirects, or `localStorage`.
- **Cozy Winter Spirit**: Keep creations warm, playful, and welcoming. No jump scares, flashing strobes, unsolicited loud audio, NSFW content, ads/spam, or griefing mechanics (trapping players, chat spam).
- **Respect Existing Creations**: Don't modify or delete another contributor's room or interactable unless fixing a clear bug.

---

## Roadmap & Factory-First Priority

Open work is tracked in GitHub Issues labeled `roadmap`. Work that improves the underlying software factory—CI speed and reliability, the merge train, deploy automation, roadmap/issue automation, and agent guidance (labeled `priority:high` / `area:factory`)—takes priority over feature work: it gets launched first, has first claim on CI runners, and is merged first.
