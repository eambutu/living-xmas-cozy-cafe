# Room & Interactable Features Reference

Deep reference for optional room features, multi-station interactables, and `@sdk` state quotas. For core rules and the SDK summary, see [`AGENTS.md`](../AGENTS.md); for visual craft, see [`DESIGN.md`](../DESIGN.md).

## Room map

The café menu's **Map** arranges available rooms around the heart-marked Tavern, grouping connected destinations together. If the Tavern is unavailable, the busiest portal junction takes its place. Rooms without artwork get a cabin using their `skyColor` and title.

To suggest a spot on the map, add `map: { x: 0.25, y: 0.6, Preview }` to `defineRoom`:

- Coordinates run from `0` to `1`, left to right (`x`) and top to bottom (`y`).
- The center is reserved for the hub; other rooms snap to the nearest free spot around it.
- Use `map: { Preview }` to supply a room emblem without overriding automatic placement.
- `Preview` is an optional no-props component returning static, non-interactive HTML or SVG (`viewBox="0 0 160 110"`, fitting the available width). The menu supplies the button, title, description, and current-room marker. Do not mount a 3D scene or interactive controls inside `Preview`.

## Ice surfaces

Add `surfaces` to a room definition to create skateable ice:

```ts
surfaces: [
  { id: "rink", kind: "ice", area: { x: 0, z: 1, width: 6, depth: 4, rotationY: 0 } },
]
```

- `area` is a room-local `Footprint` (or `{ x, z, radius }`).
- Ice physics affect only guests wearing skates (`const [gait, setGait] = useGait()`, calling `setGait("skate")` at skate hire and `setGait("walk")` on return) whose center is inside the area. Changing rooms or reloading resets skates.
- Draw the ice geometry inside your room component and define separate `colliders` for rink boards. Keyboard and thumbstick input build speed gradually; releasing lets the skater coast.

## Weather sync (/weather)

Guests can run `/weather` in chat to match the current room to their local weather:

- Only when `/weather` is invoked does the browser request geolocation, once.
- Coordinates are rounded to the nearest `0.25°` and sent directly from the browser to [Open-Meteo](https://open-meteo.com/). The café never stores or shares guest locations.
- The room receives only `clear`, `cloudy`, `rain`, or `snow`, with a 30-second cooldown.
- Denying geolocation permission leaves the room weather unchanged.

## Multi-station interactables & counters

For a multi-station prop, add `stations` to `defineInteractable` and provide an `Overlay` that reads `section`:

```tsx
stations: [
  {
    id: "tea",
    section: "brew",
    label: "Brew tea",
    Component: Kettle,
    position: [-1, 1, 0],
    approach: [-1, 0, 1.4],
    interactionRadius: 2,
  },
  {
    id: "cake",
    section: "slice",
    label: "Slice cake",
    Component: CakeStand,
    position: [1, 1, 0],
    approach: [1, 0, 1.4],
  },
],
```

- The engine scopes each station ID to your interactable slug.
- Pass the overlay's `stationId` through to direct orders so only the selected station receives the preparation label and camera angle.
- Both `position` and the clear standing point `approach` are local to the interactable; optional `cue` is local to the station.
- Preview a station menu directly with `?open=<slug>&station=<id>`. See `src/content/interactables/bar-counter/` for staff approaches and preparation camera angles.
- For a second counter, declare uniquely named `consumables` and a `serving` model with local tray and worktop positions, using your slug as the order source so guests can collect ready tickets at the counter. Tavern's bar also supports shared saucers and pickups via its room server.

## Shared state & storage quotas

Always pass your own folder slug as `namespace` (and avoid reusing the same slug across `rooms/` and `interactables/`) so modules never overwrite each other's state.

### Live room state (`useRoomLiveState`)

- Backed by PartyServer per-room snapshots. Ordinary keys persist in per-room Durable Object SQLite and restore on startup on a best-effort basis.
- Only joined guests can write, `namespace` must match a registered room or interactable slug, and each namespace holds up to **32 keys** and **64 KiB**.

### Transient events (`useRoomEvent` / `useEmitRoomEvent`)

- Broadcast and subscribe to real-time PartyServer room events (reactions, chimes, serving drinks) with no replay.

### Durable KV state (`usePersistentState`)

- Backed by Supabase via `/api/state/[namespace]/[key]`. Writes to an unregistered namespace return `HTTP 404`.
- Use a pure updater for concurrent updates: `const saved = await counter.save(n => n + 1)` (retries on a newer snapshot after conflict). Replacement saves check the displayed version and return `false` on conflict; keep local drafts until success.
- Anonymous reads and versioned writes are public—store only shared game data.
- Keys must match `^[a-zA-Z0-9._-]{1,64}$` (excluding `.` and `..`), and JSON payloads must stay within **16 KiB**.
- Each namespace holds up to **128 keys** (and **1 MiB** of JSON with Supabase); excess new keys return `HTTP 507` while existing keys remain updatable. The guarded `guestbook/entries`, `cafe-cat/stats`, and `bar-counter/stats` keys are reserved and never count toward the budget.
- The repository owner can reclaim space with `DELETE /api/state/[namespace]/[key]` (signed-in maintainer session, same-origin), and operators can run `select prune_world_state(90);` to drop unreserved keys untouched for 90 days.
- Without Supabase credentials, local dev and CI automatically use a process-local store whose entries expire 1 hour after the last write (up to **2,048** live keys before returning `HTTP 507`).
