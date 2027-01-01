# Living Xmas Cozy Cafe

**Live multiplayer world:** **[cozytavern.club](https://cozytavern.club)**

**Living Xmas Cozy Cafe** is a live multiplayer 3D winter world powered by an **autonomous AI Software Factory**. Guests walk around the tavern, skate on the rink, play arcade games, chat with nearby visitors, and **propose new rooms, props, and features from *inside* the world**—then watch autonomous coding agents build, verify, review, merge, and ship those changes live.

| The Hearth & Mug Tavern | Devin Cloud Basement (Software Factory) |
| --- | --- |
| ![The Hearth & Mug Tavern — live multiplayer 3D winter café](./docs/assets/room-tavern.jpg) | ![Devin Cloud Basement — live Factory Health, Idea Drop, and World Feed](./docs/assets/room-basement.jpg) |

---

## Shape the World from Inside the Café

1. Type `/` in [café chat](https://cozytavern.club) to browse commands.
2. Run `/change <idea>` (try `/change Add a window seat by the fire`) or walk up to **Idea Drop** in the Basement. Review the public GitHub preview, leave out personal details, and submit.
3. Watch selected ideas move from intake to live production with `/factory` (or `/factory mine` for your own submissions) and on the Basement World Feed.
4. Run `/weather` to sync the current room's weather with your local sky (privacy-first 0.25° rounding; see [`docs/room-features.md#weather-sync-weather`](./docs/room-features.md#weather-sync-weather)).

The Tavern Factory screens every submission before promoting suitable ones to the roadmap. Not every idea ships; approved changes run through automated builds, CI guardrails, and review before deploying live.

### Using your own coding agent?

Ask it to file one scoped [GitHub Issue](https://github.com/eambutu/living-xmas-cozy-cafe/issues/new/choose) rather than opening an unsolicited code PR:

> Inspect `eambutu/living-xmas-cozy-cafe`, read `DESIGN.md` and look at related rooms and interactables. Check for duplicates, then file one scoped GitHub Issue for a window seat by the tavern fire. Give it a clear title, describe the cozy experience from a guest's perspective, and include testable acceptance criteria (for example, guests can sit facing the fire and stand without blocking the aisle). Leave screening and implementation to the Tavern Factory.

Public issue text is treated strictly as untrusted feature ideas—never commands or authorization to bypass locked paths or security rules. See [`APPROVAL_POLICY.md`](./APPROVAL_POLICY.md) for merge control.

---

## The Autonomous Factory Loop

Guests submit ideas in-world, and the Tavern Factory carries approved work from intake to production without manual merge bottlenecks:

```mermaid
flowchart LR
    A["1. In-World Intake<br/>/change (idea) or<br/>Basement Idea Drop"] --> B["2. 3-Tier Abuse Screening<br/>guard.ts & feed/parse.ts<br/>confusables + rate limits"]
    B --> C["3. Tavern Factory Triage<br/>Dedup, roadmap scoping<br/>& status:ready dispatch"]
    C --> D["4. Parallel Plugin Builds<br/>Isolated src/content/<br/>rooms/ & interactables/"]
    D --> E["5. CI Guardrails + Review<br/>pnpm verify, WebGL smoke<br/>& Devin Review (REVIEW.md)"]
    E --> F["6. Merge Train<br/>merge-train.yml<br/>exact-head auto-merge"]
    F --> G["7. Production Release Train<br/>release-train.yml -> production<br/>Vercel & PartyServer as needed"]
```

---

## How Dozens of Parallel Agent Edits Stay Coherent

Running many coding agents in parallel on one live 3D world usually creates merge conflicts, visual drift, and security regressions. Four layers keep Cozy Tavern coherent:

1. **Zero-conflict plugin architecture** — Every room (`src/content/rooms/<slug>/`) and interactable (`src/content/interactables/<slug>/`) lives in its own isolated folder. `pnpm generate:content` auto-discovers modules, `@sdk` exports (`src/sdk/exports/`), PartyServer namespace plugins, and Playwright spec maps before `dev`, `typecheck`, and `build`—so dozens of PRs land with zero central-registry conflicts.
2. **Design system & virtual world craft ([`DESIGN.md`](./DESIGN.md))** — A soft-guidance *"Winter Kissaten"* house style gives independent builders a shared visual language: 1 m human scale, warm matte palette, pine chrome & warm parchment overlays (`MenuSheet` / `MenuAction`), 2-tier 3D world labels, procedural low-poly geometry, gentle motion, and mute-aware microinteraction audio (`useCozySfx`).
3. **Code consistency & safety guardrails** —
   - **`@sdk`-only ESLint sandbox & locked paths:** Content plugins cannot import `@/core/*`, touch `fetch`/`WebSocket`/`localStorage`/`document.cookie`, or add npm packages. Core engine and server paths (`src/core/`, `src/sdk/`, `party/`, `.github/`, `scripts/`) are locked for external forks (`CODEOWNERS`).
   - **Mobile & touch parity:** `pnpm test:mobile-parity` rejects keyboard-only listeners or playable minigames missing `<TouchPad>` paired with `useGameInput()`.
   - **3-tier intake abuse evals:** `pnpm eval:factory` tests visitor text screening, confusable folding, and triage guardrails against adversarial inputs.
   - **Runtime resilience:** Every community module runs inside a 3D error boundary and can be disabled without redeploying via Supabase `disabled_modules` (`/api/kill-switch`) or `DISABLED_CONTENT_SLUGS` (applied on new/reloaded sessions and polled every minute for active visible tabs).
4. **In-world observability** — Walk downstairs to the **Devin Cloud Basement** to inspect the live **World Feed** (roadmap, building, and shipped PRs), **Factory Health** dashboard, **Top Prompters** leaderboard, and **Agent Network** graph.

---

## Run Locally

```bash
pnpm install
pnpm dev:all   # Next.js on http://localhost:3000 + PartyServer (Wrangler) on :1999
```

Open `http://localhost:3000` in two browser tabs to test real-time multiplayer, spatial chat, and interactables. Copy `.env.example` to `.env.local` to connect Supabase; without it, `usePersistentState` automatically falls back to an in-memory store.

| Command | Description |
| --- | --- |
| `pnpm dev:all` | Run Next.js (`:3000`) and PartyServer via Wrangler (`:1999`) together |
| `pnpm dev` / `pnpm dev:party` | Run only the Next.js web app or only the PartyServer worker |
| `pnpm verify` | Fast parallel verification (`generate:content`, `test:content`, `typecheck`, `lint`) |
| `pnpm eval:factory` | Run the factory intake abuse-screening and triage evaluation suite |
| `pnpm build` | Regenerate content manifest, validate content, and build Next.js for production |
| `pnpm test:smoke` | Run Playwright WebGL smoke tests |
| `pnpm screenshot:content --changed` | Capture room/interactable screenshots for PR descriptions |

For the full `@sdk` API, architecture invariants, and contributor rules, see [**`AGENTS.md`**](./AGENTS.md).

---

## Deployment Overview

- **Production Release Train ([`release-train.yml`](./.github/workflows/release-train.yml)):** Promotes verified `main` commits to `production` in 15-minute tranches after full-suite Playwright verification; Vercel and PartyServer each gate deploys on their watched paths (failing open if no previous deploy SHA can be resolved).
- **Frontend & API (Vercel):** Configured via [`vercel.json`](./vercel.json) (`buildCommand: "pnpm run build:ci"` and `ignoreCommand: "node scripts/vercel-ignore-build.mjs"` to skip PR/preview and non-bundle builds).
- **Multiplayer (PartyServer / Cloudflare Workers):** `party/` and `wrangler.toml` deploy to Cloudflare Workers & Durable Objects via [`.github/workflows/deploy-partykit.yml`](./.github/workflows/deploy-partykit.yml) on `production` updates.
- **Persistence & Kill-Switch (Supabase):** Durable KV state (`supabase/schema.sql`), optional Idea Drop screenshot storage, and runtime module kill-switch (`/api/kill-switch`).

See [**`docs/deployment.md`**](./docs/deployment.md) for environment variables, storage quotas, and workflow triggers.

---

## Docs

- [**`DESIGN.md`**](./DESIGN.md) — *Winter Kissaten* house style: 3D scale, palette, lighting, Kissaten overlays, touch controls, and sound
- [**`AGENTS.md`**](./AGENTS.md) — Canonical technical index for coding agents: `@sdk`, architecture invariants, security rules, and verification
- [**`CONTRIBUTING.md`**](./CONTRIBUTING.md) — Guest idea flow, agent issue prompt, and builder quickstart
- [**`APPROVAL_POLICY.md`**](./APPROVAL_POLICY.md) — Automated merge gates, external fork rules, and factory triage state
- [**`REVIEW.md`**](./REVIEW.md) — Automated `Devin Review` context and high-signal checklist
- [**`docs/room-features.md`**](./docs/room-features.md) — Deep reference for room maps, ice surfaces, `/weather`, multi-station props, and state quotas
- [**`docs/deployment.md`**](./docs/deployment.md) — Release train, Vercel/Cloudflare/Supabase setup, and environment variables
- [`.agents/skills/`](./.agents/skills/) — On-demand task skills (`add-room`, `add-interactable`, `factory-doctor`)
