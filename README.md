# Living Xmas Cozy Cafe

An open, agent-assisted multiplayer 3D winter tavern built with **Next.js**, **React Three Fiber**, **PartyServer (Cloudflare Durable Objects)**, and **Supabase**. Anyone can open a PR with a coding agent to add new rooms or interactables—safe PRs in `src/content/` pass automated guardrails + Devin Review and auto-deploy live.

## Quickstart

```bash
pnpm install
pnpm dev:all   # Next.js on :3000 + PartyServer (Wrangler) on :1999
```

Open `http://localhost:3000` in two browser tabs to test real-time 3D multiplayer, spatial text chat, and the claimable Tavern Bar counter.

## Architecture

- **`src/content/` (Open Plugin Zone)**: Auto-discovered `rooms/<slug>/index.tsx` and `interactables/<slug>/index.tsx`. Zero shared-file edits required.
- **`src/sdk/` (Locked Contributor API)**: `defineRoom`, `defineInteractable`, `useWorld`, `useSpatialChat`, `useRoomLiveState`, `useRoomEvent`, `usePersistentState`.
- **`src/core/` (Locked 3D Engine)**: R3F scene, WASD movement, spatial chat attenuation, per-module 3D error boundaries, and runtime kill-switch.
- **`party/` (Locked Multiplayer Server)**: Generic PartyServer room server on Cloudflare Workers & Durable Objects (presence, spatial chat, rate-limited namespaced live state/events).
- **`src/app/api/` + `supabase/schema.sql`**: Sandboxed Supabase KV persistence (`/api/state/[namespace]/[key]`) and runtime module kill-switch (`/api/kill-switch`).

## Deployment

1. **Vercel**: Import this GitHub repo into Vercel and set:
   - `NEXT_PUBLIC_PARTYKIT_HOST` (your deployed Cloudflare Worker host, e.g. `living-xmas-cozy-cafe.<your-subdomain>.workers.dev`)
   - `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY` (after running `supabase/schema.sql`)
2. **PartyServer (Cloudflare Workers)**: Add `CLOUDFLARE_API_TOKEN` + `CLOUDFLARE_ACCOUNT_ID` to GitHub Actions secrets. Pushes to `main` touching `party/` or `wrangler.toml` auto-deploy via `.github/workflows/deploy-partykit.yml` (`wrangler deploy`).
3. **Devin Review**: Enable Auto-Review, Code owners, and Autoapprover (start in Shadow mode) in Devin Settings > Review—it reads `REVIEW.md`, `APPROVAL_POLICY.md`, and `CODEOWNERS` directly from this repo.
