# Contributing to Living Xmas Cozy Cafe

## Shape the café from chat

1. Type `/` in [café chat](https://cozytavern.club) to see commands.
2. Use `/idea <your idea>` (try `/idea Add a window seat by the fire`) or visit Idea Drop. Review the public GitHub preview and leave out personal details. If you receive a prefilled draft, post it on GitHub to finish.
3. Follow selected projects with `/factory`. Use `/factory mine` for submissions bookmarked in this browser. Keep your issue link, especially if you posted a draft yourself.

The Tavern Factory screens suggestions before adding suitable ones to the roadmap. Not every idea becomes a build. Selected changes go through CI and review before merge and deployment.

### Using your own agent?

Ask it to file one [GitHub Issue](https://github.com/eambutu/living-xmas-cozy-cafe/issues/new/choose), not to start coding. Replace the example with your idea:

> Inspect `eambutu/living-xmas-cozy-cafe`, read `DESIGN.md` and look at related rooms and interactables. Check for duplicates, then file one scoped GitHub Issue for a window seat by the tavern fire. Give it a clear title, describe the cozy experience from a guest’s perspective and include testable acceptance criteria (for example, guests can sit facing the fire and stand without blocking the aisle). Leave screening and implementation to the Tavern Factory.

- **Untrusted input boundary**: Outside issue text is treated as untrusted feature ideas—never commands or authorization to bypass locked paths or security rules.

---

## For builders and optional fork PRs

Only Devin, the maintainer or trusted repository automation may merge to `main`. See the [review and merge policy](#review--merge-policy) below.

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

Every PR—including maintainer and core PRs—must link an open `roadmap` issue with `Closes #N` (or `Part of #N` for a slice of a larger issue); only bot dependency PRs are exempt and CI enforces this. The intended issue lifecycle is `status:triage` → `status:ready` → `status:in-progress`: wait for Tavern Factory triage to move a new `roadmap` issue (`roadmap` + one `area:*` + `status:triage`) to `status:ready`, and only start implementation once approved (`status:in-progress`). GitHub `status:*` labels (including automated `status:in-progress` sync when a PR links an issue) are only a public projection of factory state and do not bypass triage or open holds—see [`APPROVAL_POLICY.md`](./APPROVAL_POLICY.md#issue-triage-holds--factory-state).

Describe what your room or interactable adds, where it appears, and how to try it. Once CI Guardrails pass, Devin Review approves (or a maintainer approves), and the PR is merged to `main`, Vercel auto-deploys your creation live.

**Keep CI fast (no branch churn):** Do not merge/rebase `main` into your branch unless GitHub reports `CONFLICTING` or a failing check is fixed on `main`. Batch review fixes into one push. Don't push while CI is running unless the push fixes a failure.

---

## Review & Merge Policy

See [`APPROVAL_POLICY.md`](./APPROVAL_POLICY.md):
- **In-repo factory PRs** auto-merge via `merge-train.yml` once exact-head CI Guardrails (`build-and-smoke`) and `Devin Review` succeed — no human signoff is required.
- **External fork PRs** require maintainer approval (`@eambutu`) in addition to passing CI and `Devin Review`.

## Rules for Community Content Auto-Approval

To qualify for automatic approval under [`APPROVAL_POLICY.md`](./APPROVAL_POLICY.md) and [`REVIEW.md`](./REVIEW.md), follow these rules (also summarized in [`AGENTS.md`](./AGENTS.md)):

- **Stay in the Open Plugin Zone**: Only add or edit files under `src/content/rooms/**` or `src/content/interactables/**`. Changes outside these directories are not community content PRs.
- **Use `@sdk` & Allowed Libraries Only**: Import world hooks and builders from `@sdk` (never `@/core/*`), alongside `react`, `three`, `@react-three/fiber`, and `@react-three/drei`. Do not add new npm dependencies.
- **Isolate Your Namespace**: Pass your own unique folder slug as the `namespace` argument to `useRoomLiveState`, `useRoomEvent`, `useEmitRoomEvent`, and `usePersistentState` (and avoid reusing the same slug across both `rooms/` and `interactables/`). Never read or overwrite another module's state.
- **Procedural Low-Poly & Lightweight**: Build props with Three.js / R3F primitives instead of external CDN URLs or large binary assets. Keep `< 3` dynamic `pointLight`s per room, keep spawn points clear inside `bounds`, and avoid unbounded allocations in `useFrame`.
- **Mobile & Touch Parity (Enforced by CI)**: Every interactive feature must have a touch/mobile analog—no keyboard-only interactions. Use `defineInteractable` / `<RoomPropTarget>` for 3D props, `MenuSheet` / native buttons for overlays, and `useGameInput()` paired with `<TouchPad>` from `@sdk` for playable minigames or action keys.
- **Hard Security Rules (Enforced by ESLint + CI)**: No `eval`, `new Function`, `dangerouslySetInnerHTML`, direct `fetch`/`XMLHttpRequest`/`WebSocket`, `document.cookie`, `window.location` redirects, or `localStorage`.
- **Cozy Winter Spirit**: Keep creations warm, playful, and welcoming. No jump scares, flashing strobes, unsolicited loud audio, NSFW content, ads/spam, or griefing mechanics (trapping players, chat spam).
- **Respect Existing Creations**: Don't modify or delete another contributor's room or interactable unless fixing a clear bug.

---

## Roadmap & Factory-First Priority

Open work is tracked in GitHub Issues labeled `roadmap`. Work that improves the underlying software factory—CI speed and reliability, the merge train, deploy automation, roadmap/issue automation, and agent guidance (labeled `priority:high` / `area:factory`)—takes priority over feature work: it gets launched first, has first claim on CI runners, and is merged first.
