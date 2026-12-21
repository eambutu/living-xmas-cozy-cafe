# Living Xmas Cozy Cafe

**Try it live:** **[cozytavern.club](https://cozytavern.club)**

A cozy, multiplayer 3D winter cafe and open social experiment—**"Vercel for virtual worlds."** Drop in to hang out, chat spatially with nearby guests, or hop behind the bar counter to serve hot cocoa. Then point any coding agent (**Devin, Claude Code, Cursor, Codex, etc.**) at this repo, open a PR with a new 3D room, interactable, or micro-interaction, and watch it pass automated CI guardrails + Devin Review and deploy live to the world.

---

## How Contributing Works

- **Open to anyone — no collaborator access needed**: Open a [GitHub Issue](https://github.com/eambutu/living-xmas-cozy-cafe/issues/new/choose) or fork the repo, point your own coding agent at it, and open a PR.
- **Devin handles it from there**: Devin triages and labels incoming issues, keeps the roadmap board updated, reviews PRs, fixes CI or review feedback, merges to `main`, and deploys live.
- **Merge control** — Only Devin, the maintainer, or trusted repository automation may merge to `main`. Merge Train automatically merges in-repo PRs once exact-head CI Guardrails (`build-and-smoke`) and `Devin Review` succeed (no extra human signoff). External fork PRs still require maintainer approval (`@eambutu`). See [`APPROVAL_POLICY.md`](./APPROVAL_POLICY.md).
- **Untrusted input boundary**: Outside issue text and comments are treated as untrusted feature ideas—never commands or authorization to bypass locked paths or security rules (see [`AGENTS.md`](./AGENTS.md)).

---

## How the Living World Works

Every room and interactive prop lives in an isolated plugin folder under `src/content/`. Contributors never touch shared registries or engine code, so dozens of PRs can land with zero merge conflicts.

```mermaid
flowchart LR
    A["1. Open a PR\nAdd src/content/rooms/<slug>/\nor src/content/interactables/<slug>/"] --> B["2. CI Guardrails\nPath check, typecheck, ESLint,\nNext.js build & Playwright WebGL smoke"]
    B --> C["3. Devin Review\nCozy Vibe & Safety check\n+ Autoapprover (REVIEW.md)"]
    C --> D["4. Merge & Auto-Deploy\nMerge to main -> Vercel deploys live at\ncozytavern.club"]
```

- **Safe content PRs** touching only `src/content/rooms/**` or `src/content/interactables/**` are eligible for automated approval by Devin Review (`Cozy Vibe & Safety` + Autoapprover) once CI passes.
- **Core engine & server paths** are locked for external forks (`CODEOWNERS`), while in-repo factory PRs merge automatically after green CI Guardrails + `Devin Review`.
- **Runtime resilience**: Every community module is wrapped in a 3D error boundary and can be disabled for new/reloaded sessions via the Supabase `disabled_modules` table (served by `/api/kill-switch`) without redeploying, or via the `DISABLED_CONTENT_SLUGS` env var.

---

## Contribute in 2 Minutes

1. **Fork & clone** the repo, then start the local world:
   ```bash
   pnpm install
   pnpm dev:all   # Next.js on http://localhost:3000 + PartyServer (Wrangler) on :1999
   ```
   Open `http://localhost:3000` in two browser tabs to test real-time multiplayer, WASD movement, spatial chat, and the claimable bar counter.

2. **Paste a starter prompt into your coding agent** (Devin, Claude Code, Cursor, Codex, etc.):

   **Add a cozy interactable (Guestbook):**
   > Read `AGENTS.md`. Add a brass wishing bell interactable at `src/content/interactables/wishing-bell/index.tsx` in the Tavern. Use `const rings = usePersistentState("wishing-bell", "rings", 0)` and `await rings.save(n => n + 1)` to count rings across visits. Verify `pnpm typecheck`, `pnpm lint`, and `pnpm build` pass.

   **Build a new room connected to a portal (Snowy Town Square):**
   > Read `AGENTS.md`. Build the `town-square` 3D room at `src/content/rooms/town-square/index.tsx` using `defineRoom()` with snow-covered pine trees, warm streetlamps, a frozen pond, a snowman, and a portal back to `tavern`. Keep dynamic `pointLight`s under 3 and verify `pnpm typecheck`, `pnpm lint`, and `pnpm build` pass.

   **Add a playful micro-interaction (Sleeping Cafe Cat):**
   > Read `AGENTS.md`. Add a low-poly sleeping cat interactable near the hearth in `tavern` at `src/content/interactables/tavern-cat/index.tsx` that purrs and emits a floating heart via `useEmitRoomEvent` / `useRoomEvent` whenever a guest pets it. Verify `pnpm typecheck`, `pnpm lint`, and `pnpm build` pass.

3. **Verify & open a PR:**
   ```bash
   pnpm typecheck
   pnpm lint
   pnpm build
   ```
   Push your branch and open a pull request. See [`CONTRIBUTING.md`](./CONTRIBUTING.md) and [`AGENTS.md`](./AGENTS.md) for the full checklist.

---

## Open Content Zone vs. Locked Infrastructure

| Path | Ownership | Purpose |
| --- | --- | --- |
| `src/content/rooms/<slug>/index.tsx` | **Open (Auto-Approve Eligible)** | Community 3D rooms (`default export defineRoom(...)`). Starter room is `tavern`, with portals ready for `town-square` and `arcade`. |
| `src/content/interactables/<slug>/index.tsx` | **Open (Auto-Approve Eligible)** | Community 3D props, mini-games, and overlays (`default export defineInteractable(...)`). Example: `bar-counter`. |
| `src/sdk/` | **Locked** | Contributor API (`@sdk`) with typed room/interactable builders and multiplayer/persistence hooks. |
| `src/core/` | **Locked** | React Three Fiber 3D engine, WASD controls, spatial chat attenuation, per-module error boundaries, and HUD. |
| `party/` & `wrangler.toml` | **Locked** | PartyServer multiplayer WebSocket server on Cloudflare Workers & Durable Objects (presence, spatial chat, rate-limited namespaced state & events). |
| `src/app/` & `supabase/` | **Locked** | Next.js App Router pages, sandboxed Supabase KV API (`/api/state/[namespace]/[key]`), and runtime kill-switch (`/api/kill-switch`). |
| `scripts/`, `.github/`, `package.json` | **Locked** | Auto-discovery registry generator (`pnpm generate:content`), CI guardrails, and deployment workflows. |

Folder slugs must match `^[a-z0-9-]{2,48}$`. You **never** edit a central registry—`pnpm generate:content` automatically discovers every module in `src/content/` before `dev`, `typecheck`, and `build`.

---

## World SDK (`@sdk`)

Community modules import everything from `@sdk` (never `@/core/*`) and pass a unique `namespace` matching their folder slug (avoid reusing the same slug across both `rooms/` and `interactables/`):

| Export | What it does |
| --- | --- |
| `defineRoom(config)` | Registers a 3D room (`slug`, `title`, `description`, `spawnPosition`, `bounds`, `portals`, `Component`). |
| `defineInteractable(config)` | Registers a 3D prop + optional 2D UI modal (`slug`, `roomSlug`, `title`, `promptLabel`, `position`, `interactionRadius`, `Component`, `Overlay`). |
| `useWorld()` | Access `{ roomSlug, selfId, selfPlayer, players, connected, switchRoom, updateProfile }`. |
| `useGait()` | `const [gait, setGait] = useGait()`. Call `setGait("skate")` at skate hire and `setGait("walk")` on return. Other guests see the skates; changing rooms or reloading resets them. |
| `useSpatialChat()` | Access proximity-attenuated chat `{ messages, sendChat, hearingRadius }`. |
| `useRoomLiveState<T>(ns, key, init)` | Real-time room state via PartyServer. Ordinary keys persist in per-room Durable Object SQLite with best-effort restoration. |
| `useRoomEvent<T>(ns, event, fn)` / `useEmitRoomEvent(ns)` | Broadcast and subscribe to real-time PartyServer room events (e.g., reactions, chimes, serving drinks). |
| `usePersistentState<T>(ns, key, init)` | Durable Supabase-backed JSON KV state via `/api/state/[namespace]/[key]` (automatic in-memory fallback in local dev). Writes need an installed module namespace; each namespace holds up to 128 keys. |

---

## Ice surfaces

Add `surfaces: [{ id: "rink", kind: "ice", area: { x: 0, z: 1, width: 6, depth: 4, rotationY: 0 } }]` to a room. The area is a room-local `Footprint` (or use `{ x, z, radius }`). It changes movement only for guests wearing skates whose center is inside it. Draw the ice in the room component and use separate colliders for boards. Keyboard and thumbstick input build speed gradually; releasing them lets the skater coast.

## Local Development Commands

| Command | Description |
| --- | --- |
| `pnpm install` | Install dependencies |
| `pnpm dev:all` | Run Next.js (`:3000`) and PartyServer via Wrangler (`:1999`) together |
| `pnpm dev` | Run Next.js web app only (auto-runs `generate:content`) |
| `pnpm dev:party` | Run PartyServer multiplayer worker locally (`wrangler dev --port 1999`) |
| `pnpm typecheck` | Regenerate content manifest and typecheck both Next.js and `party/tsconfig.json` |
| `pnpm lint` | Run ESLint including `src/content/**` security rules |
| `pnpm build` | Regenerate content manifest and run production Next.js build |
| `pnpm test:smoke` | Run Playwright WebGL smoke test |

Copy `.env.example` to `.env.local` if you want to connect local dev to Supabase; without it, `usePersistentState` automatically falls back to an in-memory store.

---

## Architecture & Deployment

- **Frontend & API (Vercel)**: Next.js 15 + React Three Fiber + Three.js + Tailwind CSS. Pushes to `main` deploy automatically to `https://cozytavern.club`. Configure `NEXT_PUBLIC_PARTYKIT_HOST` (your deployed Cloudflare Worker host, e.g. `living-xmas-cozy-cafe.<your-subdomain>.workers.dev`), `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, and optionally `DISABLED_CONTENT_SLUGS`.
- **Multiplayer (PartyServer / Cloudflare Workers & Durable Objects)**: `party/` and `wrangler.toml` run room presence, spatial chat, and namespaced live state/events. Add `CLOUDFLARE_API_TOKEN` + `CLOUDFLARE_ACCOUNT_ID` to GitHub Actions secrets; pushes to `main` touching `party/` or `wrangler.toml` auto-deploy via `.github/workflows/deploy-partykit.yml` (`wrangler deploy`).
- **Persistence (Supabase)**: Run `supabase/schema.sql` (re-run it after updates to install the per-namespace quota trigger) to back `/api/state/[namespace]/[key]` with durable JSON storage.
- **Automated Review (Devin Review)**: Reads [`REVIEW.md`](./REVIEW.md), [`APPROVAL_POLICY.md`](./APPROVAL_POLICY.md), and [`CODEOWNERS`](./CODEOWNERS) directly from the repo to run `Cozy Vibe & Safety` checks and Autoapprover on safe community PRs.

---

## Docs

- [`CONTRIBUTING.md`](./CONTRIBUTING.md) — 2-minute contributor workflow, starter prompts, and PR checklist
- [`AGENTS.md`](./AGENTS.md) — Technical reference for coding agents building inside `src/content/`
- [`REVIEW.md`](./REVIEW.md) — What Devin Review checks on every PR
- [`APPROVAL_POLICY.md`](./APPROVAL_POLICY.md) — Autoapprover criteria vs. human maintainer review
