# Architecture Design Doc: Core & Party Scoping Refactor

- **Issue**: [#132](https://github.com/eambutu/living-xmas-cozy-cafe/issues/132) (`priority:high`, `area:factory`)
- **Status**: Proposed — **Plan only; awaiting maintainer approval before implementation**
- **Related**: [#131](https://github.com/eambutu/living-xmas-cozy-cafe/issues/131) (selective PR browser tests via `tests/spec-map.json` + full 8-shard pre-merge train)

---

## 1. Problem Statement & Git History Analysis

`src/content/` already gives community rooms and interactables a zero-conflict plugin boundary. By contrast, engine-level social and gameplay features (stickers, emotes, follow mode, seated activities, servings, chimes, world clock, vinyl controls, mobile controls) all wire through six monolithic shared files:

| File | Current LOC | Edits in last 30 commits | Edits in last 50 commits |
| --- | ---: | ---: | ---: |
| `src/core/HudOverlay.tsx` | 590 | 10 (33.3%) | 21 (42.0%) |
| `src/core/WorldProvider.tsx` | 1,217 | 7 (23.3%) | 19 (38.0%) |
| `party/room.ts` | 1,402 | 7 (23.3%) | 17 (34.0%) |
| `party/protocol.ts` | 248 | 4 (13.3%) | 13 (26.0%) |
| `src/core/LocalPlayerController.tsx` | 620 | 2 (6.7%) | 9 (18.0%) |
| `src/core/useDirectory.ts` | 150 | 4 (13.3%) | 6 (12.0%) |

### Aggregate Churn (Last 30 & 50 Commits on `main` through `2c9cd45`)

| Metric | Last 30 commits | Last 50 commits |
| --- | ---: | ---: |
| Touches ≥ 1 of the 6 hot files | **15 / 30 (50.0%)** | **34 / 50 (68.0%)** |
| Touches ≥ 2 of the 6 hot files | **8 / 30 (26.7%)** | **21 / 50 (42.0%)** |
| Touches any file in `src/core/` or `party/` | 17 / 30 (56.7%) | 36 / 50 (72.0%) |
| Content-only (`src/content/**`) | 4 / 30 (13.3%) | 5 / 50 (10.0%) |

### Co-Edit Hotspots (Within Commits)

A single feature PR routinely modifies the same four-file cluster (`party/protocol.ts` ↔ `party/room.ts` ↔ `src/core/WorldProvider.tsx` ↔ `src/core/HudOverlay.tsx`):

| Co-edited file pair | Co-edits (last 30) | Co-edits (last 50) |
| --- | ---: | ---: |
| `party/room.ts` ↔ `src/core/WorldProvider.tsx` | 4 | **14** |
| `party/protocol.ts` ↔ `party/room.ts` | 4 | **13** (100% of `protocol.ts` edits) |
| `party/protocol.ts` ↔ `src/core/WorldProvider.tsx` | 3 | **12** |
| `src/core/HudOverlay.tsx` ↔ `src/core/WorldProvider.tsx` | 5 | **10** |
| `src/core/WorldCanvas.tsx` ↔ `src/core/WorldProvider.tsx` | 1 | **9** |
| `src/core/WorldProvider.tsx` ↔ `src/core/soundEffects.ts` | 1 | **9** |
| `src/core/WorldProvider.tsx` ↔ `src/core/useDirectory.ts` | 4 | 6 |
| `src/core/HudOverlay.tsx` ↔ `src/core/PlayerActions.tsx` | 3 | 7 |

### Conflict exposure across changes

Reproduce with `git log -50 --format=%H --name-only 2c9cd45`: group unique paths per hash, count each unordered pair once per commit and repeat for the first 30 groups. The six files above are the roadmap watchlist, not the entire ranking: after the leading four, `tests/hud.spec.ts` and `src/core/WorldTargets.tsx` each changed 11 times, `PlayerActions.tsx` and `soundEffects.ts` 10 each.

Across **49 adjacent commit pairs**, both commits touched `HudOverlay.tsx` in 8 pairs, `WorldProvider.tsx` in 8, `party/room.ts` and `party/protocol.ts` in 6 each, and `WorldTargets.tsx` in 5. Counts overlap. This measures repeated edits, not simultaneous branches or actual Git conflicts. The initial open-PR snapshot also showed 5 of 12 branches touching at least one of the leading four (#106, #73, #70, #69, #59).

Squash history loses conflict resolutions. For direct evidence, a separate scan of 45 recently merged PRs (`gh pr list --state merged --limit 45 --json number,commits`, headlines containing “conflict”) found two explicit merge resolutions, both in [#107](https://github.com/eambutu/living-xmas-cozy-cafe/pull/107): `arcade/play.tsx` and `tests/lighting.spec.ts`. Neither is a shared shell. We can locate exposure in the engine, **not** conclude most actual conflicts occur there.

---

## 2. Proposed Scoping Architecture

### Design Principles

- **Keep `src/content/` and `@sdk` untouched for contributors**: All `@sdk` hooks (`useWorld`, `useSpatialChat`, `useCozySfx`, `useRoomEvent`, `useEmitRoomEvent`, `useRoomLiveState`, `usePersistentState`) keep their exact signatures and behavior.
- **Static registration, not dynamic `import()`**: Feature registries are plain static TypeScript arrays/maps so Next.js tree-shaking, TypeScript exhaustiveness checking, and Cloudflare Worker bundling work with zero runtime overhead.
- **Thin, stable shells**: `HudShell.tsx`, `RoomTransportProvider.tsx`, `party/room.ts`, and `LocalPlayerController.tsx` become small, rarely-edited orchestrators. Edits to those shells, shared SDK, test harness or unmapped paths trigger full 8-shard CI fallback.
- **1:1 path-to-spec ownership**: Each feature owns a predictable client folder (`src/core/features/<feature>/`) and, when server-backed, a handler (`party/handlers/<feature>.ts`) and protocol slice (`party/protocol/<feature>.ts`) that map cleanly in `tests/spec-map.json`.

---

### 2.1 HUD Slot / Registry (Replacing Monolithic `HudOverlay.tsx`)

Today `HudOverlay.tsx` (590 lines) directly imports and lays out `RoomMenu`, `WorldTime`, `MenuSwitch`, `NowPlaying`, `Participants`, `CharacterPicker`, `GuestCard`, `PlayerActions`, `WalkStick`, `EmoteBar`, `StickerPicker`, `FollowingPill`, `RecoveringServing`, and `LiveUpdateNotice`, plus the spatial chat composer.

#### Proposed Structure

```text
src/core/hud/
  HudShell.tsx          # Thin 4-row CSS grid shell (~120 LOC); renders slots only
  slots.ts              # Slot types & static registry (or per-slot entry arrays)
  HudUiContext.tsx      # Shared ephemeral HUD coordination (overlayOpen, participantsOpen, dmThread, chatFieldRef)
  MenuSwitch.tsx        # Reusable switch primitive for cafe-menu:ambience items
  PortalPrompt.tsx      # Unbuilt-room portal prompt (center-overlay)
  InteractableSheet.tsx # Active interactable Overlay wrapper (center-overlay)
```

#### Named Slots Matching the Existing 4-Row Grid

| Slot ID | Grid region in `HudShell.tsx` | Initial feature registrations (ordered) |
| --- | --- | --- |
| `top-bar` | Row 1 (`data-hud-controls`) | `RoomMenu` (10), `Participants` (20), `NowPlaying` (30), `CharacterPicker` (40) |
| `cafe-menu:ambience` | Inside `RoomMenu` Ambience section | `WorldTime` (10), `SoundMuteSwitch` (20), `MusicVolumeSlider` (30), `NotificationsSwitch` (40), `CafeStyleSelect` (50) |
| `cafe-menu:controls` | Inside `RoomMenu` Controls `<dl>` | Feature-contributed keybinding rows (desktop + coarse pointer) |
| `status-banner` | Row 2 (`role="status"`) | `FollowingPill` (10), `RecoveringServingBanner` (20), `LiveUpdateBanner` (30, hidden when recovering) |
| `center-overlay` | Row 3 (modal/sheet stage) | `InteractableSheet` (10), `PortalPrompt` (20), `GuestCard` (30), future `WelcomeCard` (5) |
| `bottom-bar` | Row 4 (`data-hud-controls`) | `PlayerActions` (10), `WalkStick` (20), `SpatialChatBar` (30) |
| `chat-composer` | Left of `<ChatField>` inside `SpatialChatBar` | `EmoteBar` (10), `StickerPicker` (20) |

#### Slot Contract (`src/core/hud/slots.ts`)

```ts
export type HudSlotId =
  | "top-bar"
  | "cafe-menu:ambience"
  | "cafe-menu:controls"
  | "status-banner"
  | "center-overlay"
  | "bottom-bar"
  | "chat-composer";

export interface HudSlotItem<P = Record<string, never>> {
  id: string;
  slot: HudSlotId;
  order: number;
  Component: React.ComponentType<P>;
}
```

**Why this eliminates churn**:
- Adding a new chat composer widget (like `StickerPicker` in #110) or a new status banner (like `FollowingPill` in #115) or a new Ambience toggle (like `BrowserNotifications` in #61 or `MusicVolumeSlider` in #75) adds a component inside `src/core/features/<feature>/` and registers one line in the feature's slot array—never touching `HudShell.tsx` or unrelated HUD panels.
- `HudOverlay.tsx` stays as a tiny re-export wrapper (`export { HudShell as HudOverlay } from "./hud/HudShell"`) so `TavernApp.tsx` and existing imports don't break.

---

### 2.2 Splitting `WorldProvider.tsx` into Focused Feature Stores & Hooks

Today `WorldProvider.tsx` (1,217 lines) combines 11 distinct concerns inside one component and exposes a 70-field `WorldContextValue`. Every feature PR adds state, socket `case` branches, and callbacks to `WorldProvider.tsx`, causing both merge conflicts and unnecessary re-renders across the entire tree.

#### Proposed Layered Provider Architecture

```text
<RoomTransportProvider>          # WebSocket, heartbeat, serverNow, send(), onMessage(), ns_event/ns_state, kill-switch, room registry
  <DirectoryProvider>            # WorldServer socket (lobby), cross-room guests, DMs, shoulder taps
    <PresenceProvider>           # selfPlayer, players, profile persistence, away, head-look, reload snapshot
      <NotificationsProvider>    # toast, pings, chimes, browser notifications, soundMuted, playSfx
        <MovementProvider>       # floor, autoWalk, walkInput, walkToFloor, sit/stand, room transitions
          <FollowProvider>       # followingGuest, followGuest, stopFollowing, followRoom
            <ChatProvider>       # spatialChat, latestBubbleByPlayer, sendChat (text + stickers), hearingRadius
              <ServingsProvider> # settings, slides, consumables, orders, barista, recoveringServing
                <ActivitiesProvider>  # seated activity state, toggleActivity, workspaceFull
                  <TavernPropsProvider> # hearth, candles, lighter
                    <InteractionsProvider> # targets, registerRoomProp, primary/hint, interact()
                      <WorldCompatBridge>  # Composes legacy useWorldContext() for incremental migration + @sdk
                        {children}
```

> **Composition ergonomics**: `WorldProvider.tsx` becomes a ~40-line static composition of these providers (no business logic, no `switch (msg.type)`). Once `WorldCompatBridge` is in place, individual consumers migrate to focused hooks (`useChat()`, `useFollow()`, `useServingsStore()`, `usePresence()`, `useMovement()`, `useDirectoryStore()`, `useNotifications()`, `useTavernProps()`, `useActivities()`) without a flag-day rewrite.

#### Core Transport Contract (`src/core/transport/RoomTransportContext.tsx`)

```ts
export interface RoomTransport {
  roomSlug: string;
  activeRoom: RoomDefinition;
  rooms: RoomDefinition[];
  roomInteractables: InteractableDefinition[];
  disabledSlugs: Set<string>;
  selfId: string;
  connected: boolean;
  ticket: WorldTicket | null;
  serverNow: () => number;
  send: (msg: ClientMessage) => void;
  subscribeMessage: <T extends ServerMessage["type"]>(
    type: T,
    handler: (msg: Extract<ServerMessage, { type: T }>) => void,
  ) => () => void;
  // Namespaced SDK primitives
  roomState: Record<string, Record<string, unknown>>;
  setNamespaceState: (namespace: string, key: string, value: unknown) => void;
  emitNamespaceEvent: (namespace: string, event: string, payload: unknown) => void;
  subscribeNamespaceEvent: (namespace: string, event: string, handler: EventHandler) => () => void;
}
```

#### `LocalPlayerController.tsx` Decoupling

`LocalPlayerController.tsx` (620 lines) is also in the hot-6 list because movement features (tap-to-walk in #112, follow mode in #115, seated zoom in #57) edit its `useFrame` loop directly. We keep the 60fps `useFrame` loop allocation-free by extracting pure controller helpers:
- `src/core/features/movement/useTapToWalk.ts` + `WalkDestinationMarker.tsx`
- `src/core/features/follow/useFollowStep.ts` (pure ref-based step/replan function called inside `useFrame`)
- `src/core/features/movement/useKeyboardWalk.ts` (WASD/arrows + Space/E/Q/B/F/R/1–5 key routing via a small keybinding map)

`LocalPlayerController.tsx` remains the thin R3F `<group>` / `useFrame` driver calling those ref-based step functions—no React state churn on every frame.

---

### 2.3 `party/` Message-Handler Registry (Splitting `party/room.ts` & `party/protocol.ts`)

Today `party/room.ts` (1,402 lines) contains both `WorldServer` (lines 223–426) and `CozyRoomServer` (lines 428–1388), with a single 475-line `switch (msg.type)` in `CozyRoomServer.onMessage`, 20+ private fields mixing unrelated domains, and a 248-line `party/protocol.ts` owning every message type.

#### Split Protocol Modules (`party/protocol/`)

```text
party/protocol/
  common.ts       # Vec3, HeadLook, headLook(), timing/close-code constants, ConsoleCommand
  presence.ts     # PlayerState, ProfilePatch, join/away/look/update_profile/welcome/player_*
  movement.ts     # move, slide
  chat.ts         # MessageBody, SpatialChatMessage, chat
  servings.ts     # Order, set_down/take_order/take_dish/confirm_serving/serving_changed/serving_denied
  activities.ts   # Activity, activities, isActivity, set_activity
  hearth.ts       # stoke, hearth_stoked
  candles.ts      # candle, CandleAction
  namespace.ts    # ns_event, ns_state_set, ns_state_updated
  world.ts        # WorldGuest, DirectMessage, WorldTicket, WorldRequest, WorldEvent (directory/dm/tap/follow)
party/protocol.ts # Barrel composing ClientMessage, ServerMessage, WorldRequest, WorldEvent & re-exporting all types
```

`party/protocol.ts` remains the single import path for any caller that wants the full union, while feature handlers and client feature stores import directly from `party/protocol/<feature>.ts` so `tests/spec-map.json` can map a protocol edit to a single feature's specs instead of triggering full fallback.

#### Server Handler Registry (`party/dispatch.ts` & `party/handlers/`)

```text
party/
  room.ts                  # Thin Cloudflare Worker entrypoint (~220 LOC): exports CozyRoomServer, WorldServer, default.fetch
  world-server.ts          # WorldServer DO class (~100 LOC) dispatching to party/handlers/world/*
  dispatch.ts              # RoomContext, WorldContext, RoomHandler, WorldHandler interfaces + createDispatcher()
  storage.ts               # SQLite persistence helpers (chat history, hearth, roomState keys) + quota helpers
  handlers/
    presence.ts            # join, away, look, update_profile, ping/heartbeat, disconnect cleanup
    movement.ts            # move, stride validation & relay throttling (uses party/movement.ts)
    chat.ts                # chat, mentions, stickers, rate limit & history persistence (uses party/mentions.ts, party/stickers.ts)
    servings.ts            # set_down, take_order, take_dish, confirm_serving, barista & prep timers (uses party/servings.ts, party/barista.ts)
    activities.ts          # set_activity, seat-bound activity persistence across reconnects
    hearth.ts              # stoke, tavern hearth SQLite load/save (uses party/hearth.ts)
    candles.ts             # candle, wick rate limit & lighter idle return (uses party/candles.ts)
    emotes.ts              # EMOTE_NAMESPACE hook registered on namespace.ts (emote cooldown + future chat action lines)
    namespace.ts           # owns ns_event & ns_state_set (shared rate limit, quota, overheadLightsOn, persistence) + per-namespace hook registry
  handlers/world/
    directory.ts           # presence ticket verification, directory/present/left, roomClosed handoff
    dm.ts                  # dm, dm_failed, inbox/send rate limits
    follow.ts              # follow, follower notifications, disconnect cleanup
    shoulder-tap.ts        # shoulder_tap, send/receive cooldowns
```

#### Handler Interface (`party/dispatch.ts`)

```ts
export interface RoomContext {
  readonly roomName: string;
  readonly players: Map<string, PlayerState>;
  readonly roomState: Map<string, Record<string, unknown>>;
  send: (conn: RoomConnection, msg: ServerMessage) => void;
  broadcast: (msg: ServerMessage, exclude?: string[]) => void;
  takeCooldown: (key: string, ms?: number) => boolean;
  scheduleAlarm: (atMs: number) => Promise<void>;
  storage: DurableObjectStorage;
  notifyWorldClosed: (token: string, switching: boolean) => void;
}

export interface RoomFeatureHandler {
  readonly name: string;
  readonly types: readonly ClientMessage["type"][];
  onStart?: (ctx: RoomContext) => Promise<void> | void;
  onWelcome?: (ctx: RoomContext, conn: RoomConnection, welcome: WelcomeDraft) => void;
  onClose?: (ctx: RoomContext, conn: RoomConnection, code: number) => void;
  onAlarm?: (ctx: RoomContext, now: number) => Promise<void> | void;
  handle: (ctx: RoomContext, sender: RoomConnection, msg: ClientMessage) => Promise<void> | void;
}
```

Each handler owns its own private per-room state (e.g., `servings.ts` owns `settings`, `barista`, `prep`, `carried`, `departed`; `candles.ts` owns `candles`, `lighterReturn`; `chat.ts` owns `recentChat`, `lastChatAt`) instantiated per `CozyRoomServer` instance via a factory `createServingsHandler()`. `CozyRoomServer` simply instantiates the static handler list in its constructor, builds a `Map<ClientMessage["type"], RoomFeatureHandler>` once (rejecting duplicate top-level `type` keys), and delegates `onStart`, `onMessage`, `onClose`, and `onAlarm`.

For features that ride on `ns_event` (such as `emotes.ts` for `EMOTE_NAMESPACE`), `namespace.ts` remains the sole top-level handler for `ns_event` and `ns_state_set`—so it always enforces the shared event rate limit and payload bounds first—and delegates namespace-specific checks (like `EMOTE_COOLDOWN_MS`) to hooks registered via `registerNamespaceEventHook(namespace, hook)`. This preserves both the duplicate-type guard in `createDispatcher()` and the exact rate-limit + emote-cooldown ordering in `party/room.ts`.

**Cloudflare Worker & Durable Object compatibility**:
- `wrangler.toml` stays completely unchanged (`main = "party/room.ts"`, `CozyRoomServer` and `WorldServer` exported from `party/room.ts`, migrations `v1`/`v2` untouched).
- `WorldServer` can live in `party/world-server.ts` and be re-exported from `party/room.ts` (`export { WorldServer } from "./world-server"`).
- `scripts/check-worker-imports.mjs` already walks `readdirSync("party", { recursive: true })`, so all `party/handlers/**` and `party/protocol/**` files are automatically checked against `src/content/`.

---

### 2.4 Per-Feature Folders Mapped 1:1 to `tests/spec-map.json`

Use one map key per feature folder (split clock and menu into two keys with identical suites). Keep `protocol/world.ts` for shared envelopes on full fallback; extract follow payloads to `protocol/follow.ts`. In Phase 2 also isolate sticker and emote payloads in `protocol/{stickers,emotes}.ts`; in 3b delegate sticker validation from chat and DM to `handlers/stickers.ts` without introducing new wire messages. Give `features/stickers/` the Sticker and StickerPicker components and map it and its server files to `stickers`, `participants` and `hud`; chat keeps its own sticker integration coverage.

Aligning with [#131](https://github.com/eambutu/living-xmas-cozy-cafe/issues/131), every feature's client folder, server handler, and protocol slice maps cleanly to its Playwright specs, while the thin core shells remain on the fail-safe full-suite fallback list:

| Feature | Client folder (`src/core/features/...`) | Party files (`party/...`) | Mapped specs in `tests/spec-map.json` |
| --- | --- | --- | --- |
| **Chat** | `features/chat/` (`ChatProvider`, `SpatialChatBar`, `Mentions`) | `handlers/chat.ts`, `protocol/chat.ts`, `mentions.ts` | `stickers.spec.ts`, `hud.spec.ts`, `notifications.spec.ts` |
| **Emotes** | `features/emotes/` (`EmoteBar`, `avatars/emotes.ts`, `avatars/EmoteBurst.tsx`) | `handlers/emotes.ts`, `protocol/emotes.ts` | `emotes.spec.ts`, `soundscape.spec.ts` |
| **Follow** | `features/follow/` (`FollowProvider`, `FollowingPill`, `useFollowStep`) | `handlers/world/follow.ts`, `protocol/follow.ts` | `follow.spec.ts`, `participants.spec.ts` |
| **Directory & DMs** | `features/directory/` (`DirectoryProvider`, `useDirectory`, `Participants`, `GuestCard`) | `handlers/world/directory.ts`, `handlers/world/dm.ts`, `handlers/world/shoulder-tap.ts` | `participants.spec.ts`, `presence.spec.ts`, `stickers.spec.ts` |
| **Servings & Barista** | `features/servings/` (`ServingsProvider`, `useServings`, `servingTargets`, `coasterSlide`, `RecoveringServingBanner`) | `handlers/servings.ts`, `protocol/servings.ts`, `servings.ts`, `barista.ts` | `serving.spec.ts`, `stations.spec.ts`, `tavern-authority.spec.ts` |
| **Activities** | `features/activities/` (`ActivitiesProvider`, `avatars/activityPose.ts`) | `handlers/activities.ts`, `protocol/activities.ts` | `activities.spec.ts` |
| **Movement & Mobile** | `features/movement/` (`MovementProvider`, `floor.ts`, `useTapToWalk`, `WalkStick`, `PlayerActions`) | `handlers/movement.ts`, `protocol/movement.ts`, `movement.ts` | `floor.spec.ts`, `trot.spec.ts`, `mobile-controls.spec.ts`, `camera.spec.ts` |
| **Presence & Avatars** | `features/presence/` (`PresenceProvider`, `useLocalPlayer`, `useLookAround`, `reloadSnapshot`, `PlayerAvatar`, `avatars/`) | `handlers/presence.ts`, `protocol/presence.ts` | `presence.spec.ts`, `avatars.spec.ts`, `outfits.spec.ts`, `camera.spec.ts`, `rate-limits.spec.ts` |
| **Tavern Props (Hearth & Candles)** | `features/tavern-props/` (`TavernPropsProvider`, `candleTargets.ts`) | `handlers/hearth.ts`, `handlers/candles.ts`, `hearth.ts`, `candles.ts` | `candles.spec.ts`, `lighting.spec.ts`, `interactions.spec.ts` |
| **Notifications & Audio** | `features/notifications/` (`NotificationsProvider`, `usePings`, `useBrowserNotifications`, `useTavernAudio`, `soundEffects.ts`) | — | `notifications.spec.ts`, `chimes.spec.ts`, `soundscape.spec.ts` |
| **Vinyl Controls** | `features/vinyl/` (`VinylPlayer`, `NowPlaying`), `src/sdk/vinyl/**` | — | `vinyl.spec.ts`, `soundscape.spec.ts` |
| **World Clock & Room Menu** | `features/world-clock/` (`WorldTime`), `features/room-menu/` (`RoomMenu`) | — | `world-clock.spec.ts`, `hud.spec.ts`, `room-switch.spec.ts` |
| **Live Update** | `features/live-update/` (`useLiveVersion`, `LiveUpdateBanner`) | — | `live-update.spec.ts` |
| **Room State / Namespace** | — | `handlers/namespace.ts`, `protocol/namespace.ts` | `room-state.spec.ts`, `lighting.spec.ts`, `rate-limits.spec.ts` |

**Fail-safe full-suite fallback paths** (intentionally small, low-churn shells):
- `src/core/transport/**` (WebSocket lifecycle, heartbeat, reconnect, kill-switch)
- `src/core/hud/HudShell.tsx`, `src/core/hud/slots.ts`
- `src/core/WorldCanvas.tsx`, `src/core/LocalPlayerController.tsx`, `src/core/WorldTargets.tsx`, `src/core/interactions.ts`
- `party/room.ts`, `party/world-server.ts`, `party/dispatch.ts`, `party/storage.ts`, `party/protocol/common.ts`
- `src/sdk/index.ts`, `src/sdk/types.ts`, `src/sdk/menu.css`, `tests/world.ts`, `tests/fixtures/**`, `playwright.config.ts`, `scripts/run-smoke-shard.mjs`, `package.json`, `pnpm-lock.yaml`, `tests/spec-map.json`

---

## 3. Phased Migration Plan

Each phase is a sequence of independently revertible PRs (one scaffold, then one feature per PR using compatibility exports and the phase checks below) that keeps `main` green and preserves all `@sdk` and runtime contracts. Phases 1, 2, and 3 are independent of each other and can land in any order (though Phase 1 first gives the fastest relief on `HudOverlay.tsx`, the #1 churn file).

### Phase 0 — Prerequisites & Guardrails (already in flight)
- **Dependency**: Land [#129](https://github.com/eambutu/living-xmas-cozy-cafe/pull/129) (flaky test fixes) and [#131](https://github.com/eambutu/living-xmas-cozy-cafe/issues/131) (`tests/spec-map.json` + selective PR CI + full 8-shard merge train).
- **No extra PR required** for this design doc.

### Phase 1 — HUD Slot Registry (`HudOverlay.tsx` → `src/core/hud/` + feature HUD components)
- **Exact changes**:
  - Create `src/core/hud/HudShell.tsx`, `src/core/hud/slots.ts`, `src/core/hud/HudUiContext.tsx`, `src/core/hud/MenuSwitch.tsx`, `src/core/hud/PortalPrompt.tsx`, `src/core/hud/InteractableSheet.tsx`.
  - Extract inline sub-components out of `HudOverlay.tsx` into feature files:
    - `src/core/features/room-menu/RoomMenu.tsx`
    - `src/core/features/world-clock/WorldTime.tsx`
    - `src/core/features/vinyl/NowPlaying.tsx`
    - `src/core/features/follow/FollowingPill.tsx`
    - `src/core/features/servings/RecoveringServingBanner.tsx`
    - `src/core/features/live-update/LiveUpdateBanner.tsx`
    - `src/core/features/chat/SpatialChatBar.tsx`
  - Keep `src/core/HudOverlay.tsx` as a 2-line re-export to `HudShell`.
  - Update `tests/spec-map.json` with the new feature HUD paths.
- **Verification**: `pnpm verify && pnpm build`, plus `tests/hud.spec.ts`, `tests/mobile-controls.spec.ts`, `tests/vinyl.spec.ts`, `tests/follow.spec.ts`, `tests/stickers.spec.ts`, `tests/world-clock.spec.ts`, `tests/live-update.spec.ts` (and full 8-shard merge train).

### Phase 2 — `party/protocol/` Split (Pure Types, Zero Runtime Change)
- **Exact changes**:
  - Split `party/protocol.ts` into `party/protocol/{common,presence,movement,chat,servings,activities,hearth,candles,namespace,stickers,emotes,follow,world}.ts`.
  - Keep `party/protocol.ts` as a re-export barrel preserving every exported symbol and union type.
  - Update `tests/spec-map.json` to map each `party/protocol/<feature>.ts` to its feature specs (shared common and world envelopes stay in full fallback).
- **Verification**: `pnpm verify` (includes `tsc -p party/tsconfig.json --noEmit` and `pnpm test:worker-imports`), `pnpm build`, and `wrangler deploy --dry-run` (or local `pnpm dev:party` check).

### Phase 3 — `party/` Handler Registry (`party/room.ts` → `party/dispatch.ts` + `party/handlers/`)
Split into two stages to keep diffs easy to review:
- **Phase 3a (WorldServer + Dispatch Infrastructure)**:
  - Add `party/dispatch.ts` and `party/storage.ts`.
  - Move `WorldServer` to `party/world-server.ts` (re-exported from `party/room.ts`) and extract `party/handlers/world/{directory,dm,follow,shoulder-tap}.ts`.
  - Verify `tests/participants.spec.ts`, `tests/follow.spec.ts`, `tests/presence.spec.ts`, `tests/stickers.spec.ts`, `tests/rate-limits.spec.ts`.
- **Phase 3b (CozyRoomServer Handlers)**:
  - Extract `party/handlers/{presence,movement,chat,servings,activities,hearth,candles,emotes,namespace}.ts` from `CozyRoomServer.onMessage` / `onStart` / `onClose` / `onAlarm`.
  - Shrink `party/room.ts` to the thin Worker entrypoint + `CozyRoomServer` shell (~220 LOC).
  - Add unit tests for `createDispatcher()` (unknown message type rejection, duplicate type registration guard, frame size guard).
  - Update `tests/spec-map.json` with `party/handlers/**`.
- **Verification**: `pnpm verify`, `pnpm test:worker-imports`, `pnpm test:deploy-check`, `pnpm build`, and full 8-shard Playwright suite (notably `tavern-authority.spec.ts`, `serving.spec.ts`, `stations.spec.ts`, `candles.spec.ts`, `activities.spec.ts`, `room-state.spec.ts`, `rate-limits.spec.ts`).

### Phase 4 — `WorldProvider.tsx` Split (Transport + Feature Stores)
Split into two incremental PRs so `WorldCompatBridge` keeps everything working at every step:
- **Phase 4a (Transport Layer Extraction)**:
  - Extract `src/core/transport/RoomTransportContext.tsx` (socket lifecycle, heartbeat, reconnect, `serverNow`, `send`, `subscribeMessage`, `ns_event`/`ns_state`, kill-switch, room/interactable registry).
  - `WorldProvider.tsx` wraps `<RoomTransportProvider>` and consumes `useRoomTransport()` internally—zero changes to downstream components yet.
  - Verification: `pnpm verify && pnpm build` + full 8-shard suite.
- **Phase 4b (Feature Stores + Compat Bridge)**:
  - Extract feature providers into `src/core/features/{directory,presence,notifications,movement,follow,chat,servings,activities,tavern-props}/`.
  - Keep `WorldContext.ts` + `WorldCompatBridge` composing the legacy `WorldContextValue` so `@sdk` and any unmigrated component continue working without modification.
  - Migrate HUD slot components to call their own feature hooks (`useChat()`, `useFollow()`, `useNotifications()`, etc.).
  - Update `tests/spec-map.json` with `src/core/features/**`.
  - Verification: `pnpm verify && pnpm build` + full 8-shard suite.

### Phase 5 — `LocalPlayerController.tsx` & Directory Consolidation + Cleanup
- **Exact changes**:
  - Extract `src/core/features/movement/useTapToWalk.ts`, `WalkDestinationMarker.tsx`, `useKeyboardWalk.ts`, and `src/core/features/follow/useFollowStep.ts` from `LocalPlayerController.tsx`.
  - Move remaining feature files (`useLocalPlayer.ts`, `reloadSnapshot.ts`, `useLookAround.ts`, `Mentions.tsx`, `Sticker.tsx`, `StickerPicker.tsx`, `EmoteBar.tsx`, `Participants.tsx`, `GuestCard.tsx`, `useDirectory.ts`, `useServings.ts`, `servingTargets.ts`, `coasterSlide.ts`, `candleTargets.ts`, `usePings.ts`, `useBrowserNotifications.ts`, `useTavernAudio.ts`, `soundEffects.ts`, `useLiveVersion.ts`, `VinylPlayer.tsx`) into their `src/core/features/<feature>/` folders with clean imports.
  - Update `tests/spec-map.json` and document the new feature-folder convention in `AGENTS.md`.
- **Verification**: `pnpm verify && pnpm build` + full 8-shard suite.

---

## 4. Expected Impact

### Selective Test Hit-Rate & CI Runner Usage

`tests/spec-map.json` does not exist at `2c9cd45`. Instead of assuming every non-shell edit qualifies, model a conservative #131 rollout: retain the four content-only subsets and run all other commits in the 30-change sample in full unless every changed path is accounted for. This is a scenario, not observed CI telemetry. Include changed specs, union all matching rows with `smoke` and `floor`, and let any shared or unknown path override selection.

| Candidate | Assumptions after migration | Weighted seconds |
| --- | --- | ---: |
| #77 room title toggle | HUD edit moves entirely into `features/room-menu/`; changed HUD spec included in menu row | 48 core + 81 clock + 200 HUD + 117 room switch = 446 |
| #120 seated reconnect | Provider and room edits confined to activities; `useLocalPlayer` and `reloadSnapshot` move to presence; changed activities spec included | 48 core + 96 activities + 54 presence + 34 avatars + 29 outfits + 267 camera + 10 rate limits = 538 |

If both qualify, targeted runs (including content) rise from **4/30 to 6/30 (+6.7 percentage points)**. At `scripts/run-smoke-shard.mjs` weights (35 specs, 2,989 seconds full; 145 seconds content), PR browser work falls from `(26 × 2989 + 4 × 145) / 60` ≈ **1,305 runner-minutes** to `(24 × 2989 + 4 × 145 + 446 + 538) / 60` ≈ **1,222**, saving **83 runner-minutes (~6.4%)** before rounding. If either still touches a shell, retain its full cost. Shared SDK edits (#110 types, #75 menu CSS) and harness changes remain full. No pre-merge savings assumed.

Two balanced shards for these examples average 223–269 seconds each versus 374 seconds across eight full shards. A single shard could be slower than full CI. Compare actual p50/p95 time to last required result including setup, imbalance and queueing, runner-minutes, fallback reasons and train-only failures over 30 comparable PRs before and after rollout.

### Merge-Conflict Reduction

Target a **25% relative reduction** in feature PRs needing manual conflict resolution, not a forecast from co-edits. Record each PR once at first conflict (including GitHub `CONFLICTING` or reported local resolutions), tag paths, and divide by all feature PRs in equal pre/post windows. Compare the adjacent-pair proxy too. Follow and chat should stop competing for the same provider switch; two emote additions may still collide. Track registry and spec-map conflicts separately so moving contention does not count as success.

---

## 5. Risks & Mitigations

| Risk | Why it matters | Mitigation |
| --- | --- | --- |
| **Cloudflare Worker bundling & Durable Object identity** | `wrangler.toml` binds `CozyRoomServer` and `WorldServer` from `main = "party/room.ts"`. Renaming classes or changing exports breaks live Durable Objects. | Keep `wrangler.toml` unchanged and keep `export class CozyRoomServer` + `export { WorldServer }` + `export default` in `party/room.ts`. Verify with `tsc -p party/tsconfig.json --noEmit`, `pnpm test:worker-imports`, and `pnpm test:deploy-check`. |
| **Worker importing `src/content/`** | `party/` is bundled into the production Worker; auto-merged content PRs must never enter the Worker bundle. | `scripts/check-worker-imports.mjs` already scans `party/` recursively (`readdirSync(..., { recursive: true })`). Keep ESLint's `party/**/*.ts` `no-restricted-imports` rule active. |
| **Client bundle size & React re-render cascades** | Splitting `WorldProvider` into nested providers could add provider overhead or cause cross-feature re-renders if context values aren't memoized. | Compare production route JS and Wrangler dry-run compressed bytes against the parent; investigate any increase before landing. Keep static ES imports (tree-shakeable, zero new dependencies). Memoize each feature context value (`useMemo`) and keep high-frequency 60fps movement/head-look state in `useRef`s (same pattern as `localPlayer`, `walkInput`, `autoWalk` today). |
| **`LocalPlayerController` 60fps hot path** | `useFrame` runs every animation frame; allocating closures or triggering React state updates inside extracted hooks would drop FPS. | Extracted movement/follow hooks expose ref-backed step functions (`stepFollow(dt)`) invoked directly inside `useFrame`, with zero per-frame allocations or `setState` calls. |
| **Preserving `@sdk` and `src/content/` boundaries** | Community PRs only edit `src/content/**` and import exclusively from `@sdk`. ESLint blocks `src/content/` from importing `@/core/**` and blocks `src/core/` from importing `**/content/**`. | Keep all `@sdk` exports in `src/sdk/index.ts` stable; `src/sdk/index.ts` reads from `WorldCompatBridge` (or focused internal hooks) without changing any public `@sdk` signature. Keep `eslint.config.mjs` rules unchanged. |
| **`tests/spec-map.json` drift** | A newly added feature folder missing from `spec-map.json` could either silently skip tests or unexpectedly force full fallback. | Rely on #131's fail-safe rule: **unmapped paths default to full 8-shard fallback**. Add a fast check in `pnpm verify` asserting every `src/core/features/*` and `party/handlers/*` entry has a mapping in `tests/spec-map.json`. |
| **Rebasing currently open PRs** | 5 PRs in the initial snapshot edited the old monoliths. | Sequence Phase 1–5 after high-priority open PRs (`#129`, `#131`, and ready feature PRs) land on the merge train, or land Phase 1 (HUD) first while open `party/` PRs drain. |

---

## 6. Decision Checklist for Maintainer Approval

Phillip, please confirm before implementation begins. Merging this document alone does not authorize implementation:

- [ ] **Approve overall architecture**: HUD slot registry (`src/core/hud/`), `WorldProvider` split (`src/core/transport/` + `src/core/features/*` with `WorldCompatBridge`), and `party/` handler registry (`party/protocol/*` + `party/handlers/*`).
- [ ] **Approve folder layout**: `src/core/features/<feature>/` for client feature stores/UI and `party/handlers/<feature>.ts` + `party/protocol/<feature>.ts` for server feature handlers/types.
- [ ] **Approve sequencing**: Land Phases 1 → 2 → 3a → 3b → 4a → 4b → 5 as separate small PRs after [#129](https://github.com/eambutu/living-xmas-cozy-cafe/pull/129) and [#131](https://github.com/eambutu/living-xmas-cozy-cafe/issues/131) merge (or start Phase 1/2 immediately in parallel if preferred).
- [ ] **Confirm fallback policy**: Keep `src/sdk/index.ts` and the thin core shells (`HudShell.tsx`, `RoomTransportContext.tsx`, `party/room.ts`, `LocalPlayerController.tsx`, `WorldCanvas.tsx`) on the full 8-shard fallback list in `tests/spec-map.json`.
- [ ] **Confirm whether to enforce `spec-map.json` coverage in `pnpm verify`**: Fail fast if a new `src/core/features/*` or `party/handlers/*` file is unmapped (recommended, optional).
