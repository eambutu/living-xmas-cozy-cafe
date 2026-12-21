# Contributing to Living Xmas Cozy Cafe

Anyone on the Internet can expand **[cozytavern.club](https://cozytavern.club)**! Point your favorite coding agent (**Devin, Claude Code, Cursor, Codex, etc.**) at this repo, add a new 3D room or interactable inside `src/content/`, and open a PR. Safe content PRs pass CI guardrails + Devin Review (`Cozy Vibe & Safety` + Autoapprover) and deploy live automatically once merged to `main`.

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

Describe what your room or interactable adds, where it appears, and how to try it. Once CI Guardrails pass, Devin Review approves (or a maintainer approves), and the PR is merged to `main`, Vercel auto-deploys your creation live.

**Keep CI fast (no branch churn):** Do not merge/rebase `main` into your branch unless GitHub reports `CONFLICTING` or a failing check is fixed on `main`. Batch review fixes into one push. Don't push while CI is running unless the push fixes a failure.

---

## Copy-Paste Starter Prompts for Coding Agents

Clone the repo and paste any of these into Devin, Claude Code, Cursor, or Codex:

1. **Cafe Guestbook (Interactable + Persistent State)**
   > Read `AGENTS.md`. Add a cozy wooden guestbook stand interactable at `src/content/interactables/guestbook/index.tsx` in the `tavern` room (`roomSlug: "tavern"`). Use `usePersistentState("guestbook", "entries", [])` so guests can leave short winter notes that persist across visits. Run `pnpm typecheck`, `pnpm lint`, and `pnpm build` to verify.

2. **Snowy Town Square (New Room Connected to Portal)**
   > Read `AGENTS.md`. Build the `town-square` 3D room at `src/content/rooms/town-square/index.tsx` using `defineRoom()` with snow-covered pines, warm streetlamps, a frozen pond, a snowman, and a portal back to `tavern`. Keep dynamic `pointLight`s under 3 and run `pnpm typecheck`, `pnpm lint`, and `pnpm build` to verify.

3. **Backroom Arcade (New Room + Playable Mini-Game)**
   > Read `AGENTS.md`. Build the `arcade` room at `src/content/rooms/arcade/index.tsx` with a portal back to `tavern`, plus a playable retro mini-game interactable under `src/content/interactables/` with a persistent top-5 leaderboard using `usePersistentState`. Run `pnpm typecheck`, `pnpm lint`, and `pnpm build` to verify.

4. **Sleeping Cafe Cat (Micro-Interaction + Room Events)**
   > Read `AGENTS.md`. Add a low-poly sleeping cat interactable near the hearth in `tavern` at `src/content/interactables/tavern-cat/index.tsx` that purrs and emits a cozy floating heart via `useEmitRoomEvent` / `useRoomEvent` when guests pet it. Run `pnpm typecheck`, `pnpm lint`, and `pnpm build` to verify.

---

## Rules for Auto-Approval

To qualify for automatic approval under [`APPROVAL_POLICY.md`](./APPROVAL_POLICY.md) and [`REVIEW.md`](./REVIEW.md), follow these rules (also summarized in [`AGENTS.md`](./AGENTS.md)):

- **Stay in the Open Plugin Zone**: Only add or edit files under `src/content/rooms/**` or `src/content/interactables/**`. Modifying locked paths (`party/`, `src/core/`, `src/sdk/`, `src/app/`, `scripts/`, `.github/`, `supabase/`, `package.json`, or root config files) requires human maintainer review.
- **Use `@sdk` & Allowed Libraries Only**: Import world hooks and builders from `@sdk` (never `@/core/*`), alongside `react`, `three`, `@react-three/fiber`, and `@react-three/drei`. Do not add new npm dependencies.
- **Isolate Your Namespace**: Pass your own unique folder slug as the `namespace` argument to `useRoomLiveState`, `useRoomEvent`, `useEmitRoomEvent`, and `usePersistentState` (and avoid reusing the same slug across both `rooms/` and `interactables/`). Never read or overwrite another module's state.
- **Procedural Low-Poly & Lightweight**: Build props with Three.js / R3F primitives instead of external CDN URLs or large binary assets. Keep `< 3` dynamic `pointLight`s per room, keep spawn points clear inside `bounds`, and avoid unbounded allocations in `useFrame`.
- **Hard Security Rules (Enforced by ESLint + CI)**: No `eval`, `new Function`, `dangerouslySetInnerHTML`, direct `fetch`/`XMLHttpRequest`/`WebSocket`, `document.cookie`, `window.location` redirects, or `localStorage`.
- **Cozy Winter Spirit**: Keep creations warm, playful, and welcoming. No jump scares, flashing strobes, unsolicited loud audio, NSFW content, ads/spam, or griefing mechanics (trapping players, chat spam).
- **Respect Existing Creations**: Don't modify or delete another contributor's room or interactable unless fixing a clear bug.

---

## Roadmap & Factory-First Priority

Open work is tracked in GitHub Issues labeled `roadmap`. Work that improves the underlying software factory—CI speed and reliability, the merge train, deploy automation, roadmap/issue automation, and agent guidance (labeled `priority:high` / `area:factory`)—takes priority over feature work: it gets launched first, has first claim on CI runners, and is merged first.

---

## CI Guardrails, Selective PR Tests & Merge Train

On PRs, **`path-guardrail`** checks changed file modes before verification and build. It rejects symlinks, submodules and unreadable diffs. **`build-and-smoke`** requires that PR guard, fast checks, a production build and all scheduled shards. The train verifies the full merge result before landing.

- **Selective PR CI (`tests/spec-map.json`)**: PRs run `fast-checks` (`pnpm verify`), `build`, and only the Playwright specs matching changed files: (a) changed `tests/*.spec.ts`, (b) specs mapped via `tests/spec-map.json` (plus `content-slugs.spec.ts` and any spec mentioning a changed `src/content/**/<slug>`), and (c) the always-on ~2-minute core suite (`smoke.spec.ts`, `floor.spec.ts`, `trot.spec.ts`). Shard count scales dynamically from 1 to 8 based on estimated spec weight.
- **Fail-safe full fallback**: Changes to shared engine files (`WorldProvider.tsx`, `HudOverlay.tsx`, `LocalPlayerController.tsx`, `WorldCanvas.tsx`, `party/room.ts`, `party/protocol.ts`, `src/sdk/index.ts`), registry build configuration (`scripts/generate-content-registry.mjs`), test infrastructure (`tests/world.ts`, `tests/fixtures/**`, `playwright.config.ts`, `scripts/run-smoke-shard.mjs`, `tests/spec-map.json`), `package.json`/lockfile, or any unmapped path automatically fall back to the full 8-shard suite.
- **Non-browser & docs PRs**: PRs touching only docs, `.github/**` (except the browser runner workflow `ci-guardrails.yml`, which runs all eight shards) or non-runner `scripts/**` run `fast-checks` + `build` and skip browser shards.
**Rollout gate:** Before enabling the train, freeze native auto-merge and clear any existing auto-merge requests. Do not re-enable native auto-merge: it cannot wait for the train.

- **Full 8-shard pre-merge train (`.github/workflows/merge-train.yml`)**: The train pins GitHub’s temporary PR merge commit, runs the same CI workflow with all eight shards and no content filter, then rechecks approval, successful PR CI, clean state, base, head and merge SHA before squash. Locked paths need `ready-to-merge`; eligible content gets `content-pr`. Dispatch with `pr_number` to prioritize. A failed verification removes queue labels from the unchanged PR so others can proceed. Reapply the label to retry. The next run recomputes the snapshot. Only one PR is tested at a time. GitHub’s squash endpoint pins the head but has no atomic base guard; keep other writers off `main` during finalization. App-token merges trigger push CI; default-token merges suppress push workflows and explicitly dispatch PartyKit instead.
- **Non-cancelling `main` push CI**: `push` runs on `main` share a single concurrency group (`cancel-in-progress: false`) so bursts of merges never cancel an in-progress run or queue N×8 shards, and each `main` summary records the exact covered commit range (`<prev>..<head>`).
- **Dry-run locally**: Preview what PR CI will select for any set of paths with `node scripts/select-smoke-specs.mjs --dry-run <path1> <path2>`.

### `main` Branch Ruleset Reference

The standalone `main` ruleset example from #125 includes all three required GitHub Actions checks. Preserve existing review and branch protections when configuring checks.

```json
{
  "name": "main: require PR and build-and-smoke",
  "target": "branch",
  "enforcement": "active",
  "bypass_actors": [],
  "conditions": {
    "ref_name": {
      "include": ["~DEFAULT_BRANCH"],
      "exclude": []
    }
  },
  "rules": [
    {
      "type": "pull_request",
      "parameters": {
        "dismiss_stale_reviews_on_push": false,
        "require_code_owner_review": false,
        "require_last_push_approval": false,
        "required_approving_review_count": 0,
        "required_review_thread_resolution": false
      }
    },
    {
      "type": "required_status_checks",
      "parameters": {
        "strict_required_status_checks_policy": false,
        "do_not_enforce_on_create": false,
        "required_status_checks": [
          {
            "context": "path-guardrail",
            "integration_id": 15368
          },
          {
            "context": "fast-checks",
            "integration_id": 15368
          },
          {
            "context": "build-and-smoke",
            "integration_id": 15368
          }
        ]
      }
    }
  ]
}
```
