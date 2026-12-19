import { memo, useEffect, useRef, useState } from "react";
import { Canvas } from "@react-three/fiber";
import type { PlayerState } from "@/sdk/types";
import { useWorldContext } from "../WorldProvider";
import { avatars, resolveAvatar, type AvatarId } from "./catalog";
import { CharacterModel } from "./CharacterModels";
import { EmoteMotion } from "./emotes";
import { accessories, hats, resolveOutfit, tops } from "./outfits";
import portraits from "./portraits.webp";

// The grid and header use a single 4 × 3 sprite sheet.
function Portrait({ id, small = false }: { id: AvatarId; small?: boolean }) {
  const index = avatars.findIndex((avatar) => avatar.id === id);
  return (
    <span
      aria-hidden="true"
      className={small ? "size-9" : "size-[min(16vw,58px)] [@media(max-height:700px)]:size-12"}
      style={{
        backgroundImage: `url(${portraits.src})`,
        backgroundSize: "400% 300%",
        backgroundPosition: `${((index % 4) / 3) * 100}% ${Math.floor(index / 4) * 50}%`,
      }}
    />
  );
}

const still = { phase: 0, walk: 0, bank: 0, sit: 0, emote: new EmoteMotion() };
const slots = [
  { key: "hat", label: "Hat", options: hats },
  { key: "top", label: "Top", options: tops },
  { key: "accessory", label: "Accessory", options: accessories },
] as const;

// Only render the preview when the open picker changes appearance.
const OutfitPreview = memo(function OutfitPreview(props: Pick<PlayerState, "avatarId" | "outfit" | "color" | "hatColor">) {
  return (
    <div role="img" aria-label="Outfit preview" className="relative h-32 overflow-hidden rounded-2xl bg-[#e0e9d5]">
      <div className="absolute inset-x-1/4 bottom-1.5 h-2 rounded-[50%] bg-[#325545]/15" />
      <Canvas frameloop="demand" flat camera={{ position: [0, 0, 6.1], fov: 25 }}>
        <hemisphereLight intensity={1.9} groundColor="#ffe0c5" />
        <directionalLight position={[-3, 5, 4]} intensity={2.1} />
        <group rotation={[0.19, -0.12, 0]}>
          <group position={[0, -1.17, 0]}>
            <CharacterModel {...props} motion={still} heldItem={null} preview />
          </group>
        </group>
      </Canvas>
    </div>
  );
});

export function CharacterPicker() {
  const { selfPlayer, updateProfile } = useWorldContext();
  const selected = resolveAvatar(selfPlayer.avatarId);
  const outfit = resolveOutfit(selected, selfPlayer.outfit);
  const [openedBy, setOpenedBy] = useState<"keyboard" | "pointer" | null>(null);
  const open = openedBy !== null;
  const [name, setName] = useState("");
  const panel = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!open) return;
    function dismiss(event: PointerEvent) {
      if (!panel.current?.contains(event.target as Node)) setOpenedBy(null);
    }
    function escape(event: KeyboardEvent) {
      if (event.key === "Escape") {
        setOpenedBy(null);
        trigger.current?.focus();
      }
    }
    document.addEventListener("pointerdown", dismiss);
    document.addEventListener("keydown", escape);
    return () => {
      document.removeEventListener("pointerdown", dismiss);
      document.removeEventListener("keydown", escape);
    };
  }, [open]);

  return (
    // The picker spans the header and play area. The final HUD row stays
    // reserved for chat and actions even as their height changes.
    <div ref={panel} data-hud-controls className="absolute top-0 right-0 z-10 col-span-full row-start-1 row-end-4 flex max-h-full flex-col items-end pb-2 text-sm">
      <button
        ref={trigger}
        type="button"
        title="Click to rename"
        aria-label={`Rename ${selfPlayer.name} or change character`}
        aria-expanded={open}
        onClick={(event) => {
          setName(selfPlayer.name);
          setOpenedBy(open ? null : event.detail === 0 ? "keyboard" : "pointer");
        }}
        className="pointer-events-auto flex shrink-0 cursor-pointer items-center gap-1.5 rounded-full border border-white/60 bg-[#fff6e4]/95 py-1.5 pr-3.5 pl-1.5 font-semibold shadow-lg backdrop-blur hover:bg-[#ffefd0]"
      >
        <Portrait id={selected} small />
        <span className="hidden max-w-44 truncate sm:inline">{selfPlayer.name}</span>
        <svg aria-hidden="true" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
          <path d="M4 16 16 4a3 3 0 0 1 4 4L8 20l-5 1zM14 6l4 4" />
        </svg>
      </button>
      {open && (
        <div className="pointer-events-auto mt-2 w-[min(370px,calc(100vw-24px))] overflow-y-auto overscroll-contain rounded-3xl border border-white/70 bg-[#fff6e4]/98 p-3.5 shadow-xl backdrop-blur sm:max-w-[48vw] [@media(max-height:500px)]:p-2.5">
          <form
            className="flex gap-2"
            onSubmit={(event) => {
              event.preventDefault();
              if (name.trim() && name.trim() !== selfPlayer.name) updateProfile({ name: name.trim() });
              setOpenedBy(null);
              trigger.current?.focus();
            }}
          >
            <input
              autoFocus={openedBy === "keyboard"}
              value={name}
              onChange={(event) => setName(event.target.value)}
              maxLength={24}
              aria-label="Display name"
              className="min-w-0 flex-1 rounded-xl border border-[#cfb693] bg-white/60 px-3 py-2 text-base focus:outline-[#325545]"
            />
            <button type="submit" className="cursor-pointer rounded-xl bg-[#325545] px-4 font-semibold text-[#fff6e4] hover:bg-[#204434]">
              Save
            </button>
          </form>
          <fieldset className="mt-3 grid grid-cols-[36%_1fr] items-center gap-3 max-[360px]:grid-cols-[30%_1fr] max-[360px]:gap-2">
            <legend className="sr-only">Outfit</legend>
            <OutfitPreview avatarId={selected} outfit={selfPlayer.outfit} color={selfPlayer.color} hatColor={selfPlayer.hatColor} />
            <div className="grid gap-1.5">
              {slots.map(({ key, label, options }) => (
                <label key={key} className="grid grid-cols-[1fr_55%] items-center text-[13px] font-semibold">
                  {label}
                  <select
                    value={outfit[key]}
                    onChange={(event) => updateProfile({ outfit: { [key]: event.target.value } })}
                    className="h-9 min-w-0 cursor-pointer rounded-xl border border-[#cfb693] bg-white/60 px-1.5 font-medium focus:outline-[#325545]"
                  >
                    {Object.entries(options).map(([id, name]) => <option key={id} value={id}>{name}</option>)}
                  </select>
                </label>
              ))}
            </div>
          </fieldset>
          <fieldset className="mt-3">
            <legend className="mb-2 font-serif text-lg font-bold">Choose your character</legend>
            <div className="grid grid-cols-4 gap-1.5">
              {avatars.map(({ id, name }) => (
                <button
                  key={id}
                  type="button"
                  aria-pressed={selected === id}
                  onClick={() => updateProfile({ avatarId: id })}
                  className="relative flex cursor-pointer flex-col items-center rounded-2xl bg-[#eedcbe]/55 pt-0.5 pb-1.5 hover:bg-[#efd4ac] focus-visible:outline-2 focus-visible:outline-[#325545] aria-pressed:bg-[#d9e6cb] aria-pressed:ring-2 aria-pressed:ring-[#325545]"
                >
                  <Portrait id={id} />
                  <span className="grid h-7 place-items-center px-0.5 text-[11px] leading-tight font-semibold text-balance">{name}</span>
                  {selected === id && (
                    <svg aria-hidden="true" className="absolute top-1 right-1 rounded-full bg-[#325545] p-0.5 text-white" width="16" height="16" viewBox="0 0 16 16" fill="none">
                      <path d="m3 8 3 3 7-7" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
                    </svg>
                  )}
                </button>
              ))}
            </div>
          </fieldset>
        </div>
      )}
    </div>
  );
}
