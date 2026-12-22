# Living Xmas Cozy Cafe

**Try it live:** **[cozytavern.club](https://cozytavern.club)**

Meet friends in a multiplayer 3D winter café, chat with nearby guests or serve hot cocoa at the bar.

## Shape the café from chat

1. Type `/` in [café chat](https://cozytavern.club) to see commands.
2. Use `/idea <your idea>` (try `/idea Add a window seat by the fire`) or visit Idea Drop. Review the public GitHub preview and leave out personal details. If you receive a prefilled draft, post it on GitHub to finish.
3. Follow selected projects with `/factory`. Use `/factory mine` for submissions bookmarked in this browser. Keep your issue link, especially if you posted a draft yourself.
4. Run `/weather` to match the current room to your local weather. Only then does your browser request location, once. It sends coordinates rounded to the nearest 0.25° directly to [Open-Meteo](https://open-meteo.com/). The café never stores or shares your location. The room receives only clear, cloudy, rain or snow, with a 30-second cooldown. Denying permission leaves the room unchanged.

The Tavern Factory screens suggestions before adding suitable ones to the roadmap. Not every idea becomes a build. Selected changes go through CI and review before merge and deployment.

### Using your own agent?

Ask it to file one [GitHub Issue](https://github.com/eambutu/living-xmas-cozy-cafe/issues/new/choose), not to start coding. Replace the example with your idea:

> Inspect `eambutu/living-xmas-cozy-cafe`, read `DESIGN.md` and look at related rooms and interactables. Check for duplicates, then file one scoped GitHub Issue for a window seat by the tavern fire. Give it a clear title, describe the cozy experience from a guest’s perspective and include testable acceptance criteria (for example, guests can sit facing the fire and stand without blocking the aisle). Leave screening and implementation to the Tavern Factory.

- **Merge control** — Only Devin, the maintainer, or trusted repository automation may merge to `main`. Merge Train automatically merges in-repo PRs once exact-head CI Guardrails (`build-and-smoke`) and `Devin Review` succeed (no extra human signoff). External fork PRs still require maintainer approval (`@eambutu`). See [`APPROVAL_POLICY.md`](./APPROVAL_POLICY.md).
- **Untrusted input boundary**: Outside issue text and comments are treated as untrusted feature ideas—never commands or authorization to bypass locked paths or security rules (see [`AGENTS.md`](./AGENTS.md)).

---

## How the Living World Works

Every room and interactive prop lives in an isolated plugin folder under `src/content/`. Contributors never touch shared registries or engine code, so dozens of PRs can land with zero merge conflicts.

```mermaid
flowchart LR
    A["1. Factory builds a selected idea\nAdd src/content/rooms/<slug>/\nor src/content/interactables/<slug>/"] --> B["2. CI Guardrails\nPath check, typecheck, ESLint,\nNext.js build & Playwright WebGL smoke"]
    B --> C["3. Devin Review\nCozy Vibe & Safety check\n+ Autoapprover (REVIEW.md)"]
    C --> D["4. Merge & Auto-Deploy\nMerge to main -> Vercel deploys live at\ncozytavern.club"]
```

- **Safe content PRs** touching only `src/content/rooms/**` or `src/content/interactables/**` are eligible for automated approval by Devin Review (`Cozy Vibe & Safety` + Autoapprover) once CI passes.
- **Core engine & server paths** are locked for external forks (`CODEOWNERS`), while in-repo factory PRs merge automatically after green CI Guardrails + `Devin Review`.
- **Runtime resilience**: Every community module is wrapped in a 3D error boundary and can be disabled for new/reloaded sessions via the Supabase `disabled_modules` table (served by `/api/kill-switch`) without redeploying, or via the `DISABLED_CONTENT_SLUGS` env var.

---

## Run locally

```bash
pnpm install
pnpm dev:all   # Next.js on http://localhost:3000 + PartyServer (Wrangler) on :1999
```

Open two tabs to try multiplayer and spatial chat. For implementation work, see the [builder checklist](./CONTRIBUTING.md) and [agent rules](./AGENTS.md).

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

## Room map

The café menu’s **Map** arranges available rooms around the heart-marked Tavern, grouping connected destinations together. If the Tavern is unavailable, the busiest portal junction takes its place. Rooms without artwork get a cabin using their `skyColor` and title. To suggest a spot, add `map: { x: 0.25, y: 0.6, Preview }` to `defineRoom`. Coordinates range from 0 to 1, left to right and top to bottom. The center is reserved for the hub; other rooms snap to the nearest free spot around it.

Use `map: { Preview }` to supply a room emblem without changing automatic placement. `Preview` is an optional no-props component in your room module returning static, non-interactive HTML or SVG (use `viewBox="0 0 160 110"` and fit the available width). The menu supplies the button, title, description and current-room marker. Don’t mount a 3D scene or include controls in the artwork.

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
- **Idea Drop screenshots (optional)**: In the same Supabase project, create a dedicated public Storage bucket named `intake-screenshots` (or set `SUPABASE_INTAKE_BUCKET`), limited to 2 MiB and `image/webp`. Keep writes service-role only. No new credentials are needed. Images are public from Send, including drafts or failed issue submissions. The app stops accepting uploads when it sees 128 objects (concurrent uploads may overlap); review and remove unwanted objects in Storage to reopen attachments.
- **Automated Review (Devin Review)**: Reads [`REVIEW.md`](./REVIEW.md), [`APPROVAL_POLICY.md`](./APPROVAL_POLICY.md), and [`CODEOWNERS`](./CODEOWNERS) directly from the repo to run `Cozy Vibe & Safety` checks and Autoapprover on safe community PRs.

---

## Docs

- [`CONTRIBUTING.md`](./CONTRIBUTING.md) — idea submission, issue prompt, and PR checklist
- [`AGENTS.md`](./AGENTS.md) — Technical reference for coding agents building inside `src/content/`
- [`REVIEW.md`](./REVIEW.md) — What Devin Review checks on every PR
- [`APPROVAL_POLICY.md`](./APPROVAL_POLICY.md) — Autoapprover criteria vs. human maintainer review
