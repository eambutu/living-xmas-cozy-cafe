# DESIGN.md — House Style for Living Xmas Cozy Cafe

This document describes the **House Style** of **Living Xmas Cozy Cafe**: the proportions, materials, lighting, UI patterns, motion, and sound cues that make community-built rooms and interactables feel like one warm, cohesive winter world.

---

## 1. Philosophy — Guidance, Not Hard Rules

`DESIGN.md` is **soft guidance**, not a set of strict constraints.

* **Hard guardrails live in [`AGENTS.md`](./AGENTS.md)** (checked by ESLint, `pnpm test:content`, CI, and code review per [`REVIEW.md`](./REVIEW.md)): locked paths, no `@/core/*` imports (use `@sdk`, allowlisted packages, or relative `src/content/` helpers), security bans, slug rules, `< 3` dynamic `pointLight`s per room, and anti-griefing / cozy-spirit rules.
* **House Style lives here**: use these defaults so new props, rooms, and overlays blend naturally with the Hearth & Mug Tavern—and bend or break them deliberately when a room has its own identity (a glowing retro **Backroom Arcade**, a crisp **Snowy Town Square**, a quiet greenhouse, etc.).
* **Aim for warmth and readability** over realism. Every room should feel inviting within two seconds of stepping through its doorway.

---

## 2. 3D Modeling & World Craft

### Coordinate System, Camera & Scale

The world is **Y-up**, floor at **`y = 0`**, **`1 unit ≈ 1 meter`**, viewed from an elevated 3rd-person telephoto camera (`fov: 27`, offset around `[0, 8.4, 15.3]`). Design silhouettes to read clearly from slightly above and in front.

| Reference | Measurement | Source / Notes |
| --- | --- | --- |
| Guest collision radius | `0.45 m` | Keep main walkways `≥ 1.2–1.8 m` wide and keep `spawnPosition` clear |
| Guest head pivot / full height | `1.39 m` / `~1.9–2.2 m` | Ears, beanies, and hats top out near `2.2 m`; nameplate sits at `y = 2.68 m` |
| Sofa cushion seat height | `0.64 m` | `seats[].height` for plush lounge seating (`SEAT_REACH = 1.35 m`) |
| Coffee table top | `0.70–0.73 m` | Low enough to keep seated guests' faces visible |
| Bistro chair / bar & window stool | `0.80 m` | Standard upright seating height |
| Bistro tabletop | `1.00–1.05 m` | Pairs with `0.80 m` chairs |
| Window ledge / back shelving | `1.11–1.18 m` | Good height for potted plants, mugs, and books |
| Bar counter top | `1.22 m` | Pickup tray sits at `1.25–1.29 m` |
| Portal doorway (`PortalMarker`) | `2.04 m W × 2.86 m H` | Door leaf `1.76 m × 2.58 m`; room walls `~6–8 m`, beams `4.6–5.25 m`, pendants `3.4–3.7 m` |
| Tavern walkable floorplan | `13.6 m × 11.9 m` | `bounds: { minX: -6.8, maxX: 6.8, minZ: -5.8, maxZ: 6.12 }`, spawn `[0, 0, 0.65]` |

### New Room Default Checklist

* [ ] Keep `spawnPosition` inside `bounds` with a clear walking route. Give every solid furnishing a `colliders` entry. A `Footprint` uses `{ x, z, radius }` or `{ x, z, width, depth, rotationY? }` in meters and radians. Match the mesh exactly. The engine adds the guest radius. Existing rooms can keep `obstacles`, the original name for this field.
* [ ] Place one `Seat` per cushion, chair or stool. Use a unique ID, cushion-top height, `rotationY` facing the table and a `lookTarget` on its surface. Provide a clear approach within 1.35 m. Coordinates are local to the owning room or interactable.
* [ ] Pair a `PortalDefinition` targeting `"tavern"` with the Tavern door targeting your slug. Point local +Z inward, leave a clear mat 0.9 m inside each door and walk through both ways. The engine handles the approach and paired arrival. Direct visits use `spawnPosition`.
* [ ] Wrap each clickable prop at the room root in `RoomPropTarget`. Give it a unique ID, room position, short action label and local child meshes. `interactionRadius` sets the horizontal distance for nearby halos and E selection (default 1.55 m). Hover Q and direct clicks or taps also work beyond that radius. Tune the local `cue` anchor and radii to the model. Use `cue.vertical` for wall fixtures.
* [ ] Mount a `WallLightSwitch` within reach facing inward. Default lights dim automatically. `useRoomLighting()` exposes `on`, `toggle()` and `power.current` (0–1, 620 ms fade). The server accepts one toggle per room every 800 ms. Dim custom lights and haze in `useFrame`, leaving enough glow to navigate.
* [ ] Use `useCozySfx()` for local feedback and the [Kissaten menu template](#kissaten-menus) for interactable overlays.

For example, a room with a bell on a low plinth can start with this component and definition. Match the outbound door to the folder slug.

```tsx
import { defineRoom, RoomPropTarget, useCozySfx, WallLightSwitch } from "@sdk";

function ReadingRoom() {
  const { playSoftChime } = useCozySfx();
  return (
    <>
      <WallLightSwitch position={[1.6, 1.84, -5]} />
      <RoomPropTarget id="reading-bell" label="Ring bell" position={[-2, 0, -2]}
        cue={{ anchor: [0, 1.6, 0], radii: [0.58, 0.58] }} onInteract={playSoftChime}>
        <mesh position-y={0.5}><cylinderGeometry args={[0.4, 0.4, 1]} /></mesh>
        <mesh position-y={1}><sphereGeometry args={[0.2]} /><meshStandardMaterial color="#ddaa58" /></mesh>
      </RoomPropTarget>
    </>
  );
}

export default defineRoom({
  slug: "reading-room", title: "Reading Room", description: "A quiet nook.",
  bounds: { minX: -4, maxX: 4, minZ: -4, maxZ: 4 }, spawnPosition: [0, 0, 1],
  colliders: [{ x: -2, z: -2, radius: 0.4 }],
  portals: [{ id: "return", label: "Tavern", position: [0, 0, -5], targetRoomSlug: "tavern" }],
  Component: ReadingRoom,
});
```

### Geometry Style

* **Chunky, tactile primitives**: Think *Animal Crossing* meets a Japanese–Korean winter *kissaten*. Favor rounded cushions (`RoundedBoxGeometry`), tapered cylinders/pots, spheres, toruses, and simple `LatheGeometry` mugs over razor-sharp boxes or noisy micro-detail.
* **Readable silhouettes**: Give props clear visual hierarchy at `fov: 27`—thick table edges, plush armrests, cozy cup-and-saucer pairs, chunky books, and layered pine foliage.
* **Procedural & lightweight**: Build from Three.js / R3F primitives and small procedural `CanvasTexture`s (parquet, brick, rugs, chalkboards) instead of external CDNs or large binary meshes. Batch repeated small shapes with `InstancedMesh` (see `src/content/rooms/tavern/model.tsx`) and ground furniture with soft dark floor shadow planes (`#301311`, `depthWrite: false`).

### Materials, Color Palette & Lighting

Favor **warm matte surfaces** (`MeshLambertMaterial`, or `MeshStandardMaterial` with high roughness—e.g. `0.74` on waxed wood floors, `0.93` on plush characters). Avoid harsh plastic specular shine or stark `#000000` / `#ffffff`.

| Role | Hex Swatches | Typical Use |
| --- | --- | --- |
| Warm Woods | `#633826` Walnut · `#965334` Chestnut · `#cb8b51` Honey/Cedar | Paneling, beams, tabletops, stools, frames |
| Aged Metal | `#ddaa58` Brass · `#a27342` Bronze | Foot rails, pendant stems, picture trim, knobs |
| Cream & Plaster | `#fff9ed` Sunlit · `#fff3d7` Cream · `#f5c9b1` Evening · `#ca8366` Hearth | Walls, ceramics, menus, curtains |
| Botanical Greens | `#305944` Pine · `#618040` / `#81934d` Matcha-Moss · `#91a586` Sage | Foliage, upholstery, evergreen sprigs, wreaths |
| Cozy Accents | `#b13d35` / `#bf4240` Cranberry · `#cc623c` Terracotta | Pillows, holiday cushions, ornaments, terracotta pots |
| Warm Glow | `#ffdc91` Lantern · `#ffbb67` Warm Bulb · `#ff9d4e` Hearth | Pendants, fairy lights, pastry case, fireplace |

* **Chicago CT Day/Night Themes (`tavern/style.ts`)**: The Tavern automatically shifts on Chicago time (`America/Chicago`):
  * **Sunlit Botanical Cafe (`morning`, 07:00–17:00 CT)**: Bright cream plaster (`#fff9ed`), pale oak & sage cushions, soft sunlight shafts, gentler point lights (`intensity: 4–5`).
  * **Festive Hearth & Bakery (`holiday`, 17:00–07:00 CT)**: Terracotta walls (`#ca8366`), cranberry upholstery, falling snow outside, hearth & fairy-light glow (`intensity: 12`).
  * **Lantern Kissaten (`evening`, manual preset)**: Warm evening plaster (`#f5c9b1`), matcha-moss sofas, paper lanterns.
* **Light budget craft**: Stay under the hard `< 3` dynamic `pointLight`s per room limit by pairing warm ambient/hemisphere fill with unlit `MeshBasicMaterial` bulbs and additive radial gradient haze sprites (`AdditiveBlending`, `depthWrite: false`) for fairy lights, candles, and lanterns.

---

## 3. UI, HUD & 3D Labels

### Surface Policy (Pine Chrome, Parchment Content)

* **Floating controls use pine enamel.** Use `hudPill` and `hudPillAction` for Room, Profile and Participants. Stand up and the split R action share the same enamel: pine `#36624d` → `#193e34`, brass rim `#e5bd79`, cream lettering `#fff4d9`.
* **Reading and input use warm parchment.** Chat, slash commands, mentions, emote and sticker trays, world prompts and the R drop-up use `#fff6e4` with a brass or walnut edge and walnut or pine ink. The trigger stays pine when its list opens.
* **Full menus and interactable overlays must use `MenuSheet`.** Keep the pine masthead, parchment body and pine primary `MenuAction`. A themed display inside the sheet (arcade canvas or Devin Console terminal) may use a dark inset.
* **In-world labels are distinct.** Keep 3D nameplates warm espresso (`#432619`) and chat bubbles cream (`#fff7df`).

### Calm, Canvas-First HUD & Overlays

The 3D cafe is the hero; UI should stay quiet and out of the way.

* **Keep chrome minimal**: Core HUD anchors a single compact room pill top-left, profile picker top-right, and a fading spatial chat pill bottom-left. Secondary settings (room list, browser notifications, controls) live tucked inside the Menu popover—follow the same pattern in interactable overlays instead of cluttering the canvas.

### Winter Kissaten typography

The root layout preloads the Latin faces through `next/font/google`. Next serves the files locally. Fraunces uses `display: swap` so the chalkboard can repaint when the font arrives. DM Sans and IBM Plex Mono use `display: optional` to keep controls stable. Use the shared Tailwind utilities or their CSS variables so the HUD, world labels and menus share the same type.

* **Fraunces** (`font-serif`, `--font-serif`) sets the room name, masthead, menu items and Guestbook titles. Let optical sizing follow the text size. The masthead uses weight 680, softness 70, 1.1 line height and −0.02em tracking. For item names, use `<strong>` in a `menu-row` at 16–17px. Reserve `menu-aside` (14px medium italic) for a short invitation or record subtitle.
* **DM Sans** (`font-sans`, `--font-sans`) is the default for body copy, controls, chat and world labels. Use 14px body copy, 12px `menu-note` for tasting notes and instructions, and the spaced uppercase `menu-caption` for section labels. Keep the Guestbook’s handwritten entries in Caveat.
* **IBM Plex Mono** (`font-mono`, `--font-mono`) sets keyboard shortcuts, track numbers, served counts and code. Use `<kbd>` for individual keys and `tabular-nums` for changing counts embedded in other text.

### Kissaten menus

Use one printed sheet for a menu. Import `MenuSheet`, `MenuRule`, `MenuTabs` and `MenuAction` from `@sdk`. The HUD supplies placement and height. The sheet supplies the walnut binding, pine masthead, engraved house mark, close control, grain, brass rules and keyboard focus treatment.

```tsx
<MenuSheet title="House specials" eyebrow="Winter menu" onClose={onClose}>
  <MenuTabs label="Course">
    <button type="button" aria-pressed={!sweet} onClick={() => setSweet(false)}>Drinks</button>
    <button type="button" aria-pressed={sweet} onClick={() => setSweet(true)}>Pastries</button>
  </MenuTabs>
  <MenuRule>Today's selection</MenuRule>
  {specials.map(item => (
    <div key={item.id} className="menu-row">
      <div className="min-w-0 flex-1">
        <strong>{item.name}</strong>
        <p className="menu-note">{item.note}</p>
      </div>
      <MenuAction onClick={() => order(item)}>Order</MenuAction>
    </div>
  ))}
</MenuSheet>
```

* **Print hierarchy** — Set titles and item names in the house serif (`var(--display)`). Use walnut for text, pine for actions, cranberry for a selected track or section heading. Align counts and track numbers with tabular figures. Use one subject illustration, like the platter or a pastry, to tie the sheet to the object.
* **Rows and controls** — Group adjacent `menu-row` elements for fine dividers. Use `menu-key` for a secondary hardware key and `menu-note` for quiet instructions. Avoid nested rounded cards, dashed callouts and banks of identical pills. Keep the Guestbook’s bespoke binding.
* **Responsive forms** — Use `<form className="menu-bar">` with a labelled input and `<MenuAction type="submit">`. Size extra fields with `minmax(0, 1fr)` and a container query on the sheet. Keep the action at its natural width. The desktop panel can be only 320px wide. Wrap long names, keep controls around 40px tall and allow one vertical scroll surface. Check desktop, 390px, 320px and short landscape screens. Verify the whole control fits, including its focus outline.
* **Interaction** — Keep native button, select and input semantics. Give paired choices an accessible group label and `aria-pressed` states. Pass the overlay’s `onClose` to the sheet. The HUD handles Escape. For an anchored popover use `role="region"` and restore focus to the trigger on dismissal by keyboard.

### Kissaten game controls

Mobile & touch parity is a hard factory rule (enforced by `pnpm verify`): every new interactive feature must ship with a touch/mobile analog. For playable minigames or interactive overlays, use `useGameInput()` paired with `<TouchPad>` from `@sdk` instead of hand-rolling `window` key listeners or custom touch buttons.

```tsx
const input = useGameInput({
  scopeRef: canvasRef,
  directions: "four-way",
  actionKeys: { " ": "toggle" },
  onDirection: (dir) => game.turn?.(dir),
  onAction: () => togglePause(),
  onBlur: () => pause(),
});

// Inside requestAnimationFrame / useFrame:
const { x, y, actions } = input.current;

// Inside MenuSheet:
<TouchPad
  input={input}
  layout="four-way"
  focusTargetRef={canvasRef}
  actions={[{ id: "toggle", label: "Start", tone: "primary", mode: "tap" }]}
/>
```

* **Unified keyboard + touch** — `useGameInput()` tracks every keyboard key and touch `pointerId` independently so multi-touch holds (e.g. steering while pressing an action button) and thumb rollovers between opposing directions resolve with last-input-wins priority without triggering React re-renders inside game loops.
* **Pointer capture & ergonomics** — `<TouchPad>` wraps raised enamel direction keys in a recessed walnut bezel (`>= 46px` touch targets, `44px` on `< 320px` sheets), captures pointers so thumb drift never drops a hold, disables text selection/callouts (`touch-action: none`), and mirrors pressed state in cranberry across both touch and keyboard.
* **Action modes** — Use `mode: "hold"` (default) for momentary gameplay actions (jump, fire, boost) and `mode: "tap"` for discrete toggles (Start, Pause, Restart). Keep `tone: "primary"` (pine) for the main action and `tone: "secondary"` (enamel) for secondary buttons.

### 2-Tier 3D World Labels

World labels follow a strict visual hierarchy so real guests always stand out over props:

1. **Tier 1 — Real Players (Highest prominence)**: Warm espresso pill (`bg-[#432619]/95 border-[#ffdda2] text-[13px] font-bold text-[#fff5df]`, `zIndexRange={[8, 6]}`) anchored at `y = 2.68 m`, with cream spatial chat bubbles (`bg-[#fff7df]`) above.
2. **Tier 2 — World Objects & Portals** use the shared brass halos and anchored action prompts. The nearest actionable target gets a bright ring and E. Other nearby rings stay at 42% opacity. Hover promotes a second target to Q. Click or tap the model or prompt directly. `RoomPropTarget`, interactables, seats and portals all use this system automatically.

### Multiple actions on a prop

Pass `actions` instead of `onInteract` to show a compact menu above the nearest prop. The first row keeps E, hover Q and direct model clicks/taps. Give each extra row a distinct shortcut (J, K, L, U, I or O). All rows are tappable; extra actions are available only while the menu is visible and don't interrupt walking or following another guest. Return `false` for a rejected action, such as one on cooldown.

```tsx
<RoomPropTarget id="reading-bell" label="Reading bell" position={[-2, 0, -2]}
  actions={[
    { label: "Ring", onInteract: playSoftChime },
    { label: "Tap", shortcut: "J", onInteract: playWoodTap },
  ]}>
  <Bell />
</RoomPropTarget>
```

---

## 4. Motion & Microinteraction Sound

### Motion

* **Bouncy, friendly, non-jarring**: Characters use damped velocity, a two-hop trot with gentle squash-and-stretch, springy ears/tails via morph targets, soft heel puffs, and slow idle breathing/blinking (`CharacterModels.tsx`, `PlayerAvatar.tsx`). Ambient scenery uses slow rising steam and gentle candle/hearth flicker (`tavern/model.tsx`).
* **Frame-rate independent & allocation-free**: Use `THREE.MathUtils.damp` or `1 - Math.exp(-delta * k)` inside `useFrame`, and hoist `Vector3` / `Matrix4` refs outside the loop—never allocate new Three.js objects per tick.
* **Respect reduced motion**: Add `motion-reduce:transition-none` on animated UI pills/labels and avoid rapid flashing or strobing.

### Sound

* **Soft, procedural Web Audio**: Core notification chimes (`src/core/soundEffects.ts`) unlock only after a user gesture (`pointerdown` / `keydown` / `touchend`), synthesize gentle sine-wave notes with tiny gains (`0.003–0.017`), `8 ms` attack, exponential decay, and burst coalescing so overlapping events never blare.
* **Room effects** — Call `playSoftChime()`, `playCoinBeep()`, `playWoodTap()` or `playSwitchClick(on)` from `useCozySfx()` on guest input. The engine owns the audio context, gesture unlock, overlap limits and **Cafe sound** preference under Your character. `WallLightSwitch` already plays its own click.
* **Music** — Start silent until the guest explicitly opts in, default to a gentle volume, expose an obvious mute/stop control, and dispose of playback resources on unmount.
