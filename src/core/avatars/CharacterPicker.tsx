import { memo, useEffect, useRef, useState } from "react";
import { MAX_NAME_LENGTH } from "../../../party/protocol";
import { Canvas } from "@react-three/fiber";
import { MenuAction, MenuSheet } from "@/sdk/Menu";
import type { PlayerState } from "@/sdk/types";
import { MenuSwitch } from "../MenuSwitch";
import { useNotifications } from "../features/notifications/NotificationsProvider";
import { usePresence } from "../features/presence/PresenceProvider";
import { useRoomTransport } from "../transport/RoomTransportContext";
import { hudPill, hudPillAction } from "../hudStyles";
import { avatars, resolveAvatar, type AvatarId } from "./catalog";
import { CharacterModel } from "./CharacterModels";
import { EmoteMotion } from "./emotes";
import { accessories, hats, resolveOutfit, tops } from "./outfits";
import portraits from "./portraits.webp";

// The grid and header use a single 4 × 3 sprite sheet.
export function Portrait({ id, small = false }: { id: AvatarId; small?: boolean }) {
  const index = avatars.findIndex((avatar) => avatar.id === id);
  return (
    <span
      aria-hidden="true"
      className={small ? "size-9" : "size-[min(20cqi,58px)] [@media(max-height:700px)]:size-12"}
      style={{
        backgroundImage: `url(${portraits.src})`,
        backgroundSize: "400% 300%",
        backgroundPosition: `${((index % 4) / 3) * 100}% ${Math.floor(index / 4) * 50}%`,
      }}
    />
  );
}

const still = { phase: 0, typing: 0, walk: 0, skate: 0, push: 0, bank: 0, sit: 0, scootZ: 0, headYaw: 0, headPitch: 0, emote: new EmoteMotion() };
const slots = [
  { key: "hat", label: "Hat", options: hats },
  { key: "top", label: "Top", options: tops },
  { key: "accessory", label: "Accessory", options: accessories },
] as const;

// Only render the preview when the open picker changes appearance.
const OutfitPreview = memo(function OutfitPreview(props: Pick<PlayerState, "avatarId" | "outfit" | "color" | "hatColor">) {
  return (
    <div role="img" aria-label="Outfit preview" className="relative h-32 overflow-hidden rounded-t-full border border-[#988448] bg-linear-to-b from-[#9ab197] to-[#e9dec2] shadow-inner">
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

export function CharacterPicker({ compact }: { compact: boolean }) {
  const { selfPlayer, updateProfile, hideWisps, setHideWisps } = usePresence();
  const { send } = useRoomTransport();
  const { soundMuted, setSoundMuted } = useNotifications();
  const selected = resolveAvatar(selfPlayer.avatarId);
  const outfit = resolveOutfit(selected, selfPlayer.outfit);
  const [openedBy, setOpenedBy] = useState<"keyboard" | "pointer" | null>(null);
  const open = openedBy !== null;
  const [name, setName] = useState("");
  const panel = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!open) return;
    function dismiss(event: Event) {
      if (!panel.current?.contains(event.target as Node)) setOpenedBy(null);
    }
    function escape(event: KeyboardEvent) {
      if (event.key === "Escape") {
        event.stopPropagation();
        setOpenedBy(null);
        trigger.current?.focus();
      }
    }
    document.addEventListener("pointerdown", dismiss);
    document.addEventListener("focusin", dismiss);
    document.addEventListener("keydown", escape);
    return () => {
      document.removeEventListener("pointerdown", dismiss);
      document.removeEventListener("focusin", dismiss);
      document.removeEventListener("keydown", escape);
    };
  }, [open]);

  return (
    <div ref={panel} data-hud-controls className="shrink-0 text-sm">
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
        className={`${hudPill} ${hudPillAction} gap-1.5 pr-3.5 pl-1.5 font-semibold hover:brightness-110 ${compact ? "max-sm:pr-1.5 max-sm:[&>svg:last-child]:hidden" : "max-[360px]:pr-1.5 max-[360px]:[&>svg:last-child]:hidden"}`}
      >
        <Portrait id={selected} small />
        <span className={`hidden truncate ${compact ? "max-w-[min(14vw,11rem)] md:inline" : "max-w-44 sm:inline"}`}>{selfPlayer.name}</span>
        <svg aria-hidden="true" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
          <path d="M4 16 16 4a3 3 0 0 1 4 4L8 20l-5 1zM14 6l4 4" />
        </svg>
      </button>
      {open && (
        <MenuSheet
          title="Your character"
          eyebrow="Dressing room"
          role="region"
          className="absolute top-2 right-0 z-10 col-span-full row-start-2 row-end-4 max-h-[calc(100%-16px)] w-[min(380px,100%)] sm:max-w-[48vw]"
          onClose={() => {
            setOpenedBy(null);
            trigger.current?.focus();
          }}
        >
          <form
            className="menu-bar"
            onSubmit={(event) => {
              event.preventDefault();
              if (name.trim() && name.trim() !== selfPlayer.name) updateProfile({ name: name.trim() });
              setOpenedBy(null);
              if (event.currentTarget.querySelector(":focus-visible")) trigger.current?.focus();
            }}
          >
            <input
              autoFocus={openedBy === "keyboard"}
              value={name}
              onChange={(event) => setName(event.target.value)}
              maxLength={MAX_NAME_LENGTH}
              aria-label="Display name"
              className="text-base"
            />
            <MenuAction type="submit">Save</MenuAction>
          </form>
          <fieldset className="mt-3 grid min-w-0 grid-cols-[34%_minmax(0,1fr)] items-center gap-2">
            <legend className="sr-only">Outfit</legend>
            <OutfitPreview avatarId={selected} outfit={selfPlayer.outfit} color={selfPlayer.color} hatColor={selfPlayer.hatColor} />
            <div className="grid gap-1.5">
              {slots.map(({ key, label, options }) => (
                <label key={key} className="grid grid-cols-[auto_minmax(0,1fr)] items-center gap-1 text-xs font-semibold">
                  {label}
                  <select
                    value={outfit[key]}
                    onChange={(event) => updateProfile({ outfit: { [key]: event.target.value } })}
                    className="h-9 text-right font-normal"
                  >
                    {Object.entries(options).map(([id, name]) => <option key={id} value={id}>{name}</option>)}
                  </select>
                </label>
              ))}
            </div>
          </fieldset>
          <fieldset className="mt-3">
            <legend className="menu-caption w-full border-b-3 border-double border-[var(--brass)] pb-1.5 text-[var(--berry)]">Choose your character</legend>
            <div className="grid grid-cols-4">
              {avatars.map(({ id, name }) => (
                <button
                  key={id}
                  type="button"
                  aria-pressed={selected === id}
                  onClick={() => updateProfile({ avatarId: id })}
                  className="relative flex flex-col items-center border-b border-[var(--hairline)] py-1 hover:bg-[#e8c58b55] aria-pressed:bg-[#a93e231a] aria-pressed:ring-1 aria-pressed:ring-[var(--berry)] aria-pressed:ring-inset"
                >
                  <Portrait id={id} />
                  <span className="grid min-h-8 place-items-center px-0.5 text-xs leading-tight font-semibold text-balance">{name}</span>
                  {selected === id && (
                    <svg aria-hidden="true" className="absolute top-1 right-1 rounded-full bg-[var(--berry)] p-0.5 text-white" width="16" height="16" viewBox="0 0 16 16" fill="none">
                      <path d="m3 8 3 3 7-7" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
                    </svg>
                  )}
                </button>
              ))}
            </div>
          </fieldset>
          <MenuSwitch
            label="Cafe sound"
            note="Notification chimes, effects and vinyl"
            checked={!soundMuted}
            title={soundMuted ? "Unmute cafe sound" : "Mute cafe sound"}
            toggle={() => setSoundMuted(!soundMuted)}
          />
          <MenuSwitch
            label="Stinky wisps"
            note="Show little curls around guests on this screen"
            checked={!hideWisps}
            toggle={() => setHideWisps(!hideWisps)}
          />
          <div className="menu-bar">
            <span className="menu-note">A little soap clears your wisps for everyone.</span>
            <MenuAction
              className="min-h-11! shrink-0"
              disabled={selfPlayer.wispsAt === undefined}
              onClick={() => send({ type: "freshen_up" })}
            >
              Freshen up
            </MenuAction>
          </div>
        </MenuSheet>
      )}
    </div>
  );
}
