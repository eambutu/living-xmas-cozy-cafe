import { useLayoutEffect, useRef, useState } from "react";
import { guestName, MAX_NAME_LENGTH } from "../../party/protocol";
import { HouseMark } from "@/sdk/Menu";
import { useRoomTransport } from "./transport/RoomTransportContext";
import { usePresence } from "./features/presence/PresenceProvider";
import styles from "./WelcomeCard.module.css";

const flavors = ["Maple", "Cocoa", "Yuzu", "Ginger", "Honey", "Matcha"];
const friends = ["Fox", "Bear", "Bunny", "Otter", "Finch", "Cat"];

export function WelcomeCard() {
  const { activeRoom } = useRoomTransport();
  const { introduce } = usePresence();
  const tavern = activeRoom.slug === "tavern";
  const [name, setName] = useState("");
  const input = useRef<HTMLInputElement>(null);
  const trimmed = guestName(name);

  useLayoutEffect(() => {
    if (window.matchMedia("(pointer: fine)").matches) input.current?.focus();
  }, []);

  function suggest() {
    const flavor = flavors[Math.floor(Math.random() * flavors.length)];
    const choices = friends.filter(friend => `${flavor} ${friend}` !== trimmed);
    setName(`${flavor} ${choices[Math.floor(Math.random() * choices.length)]}`);
  }

  return (
    <div className={styles.backdrop}>
      <section role="dialog" aria-modal="true" aria-labelledby="welcome-title" className="menu-sheet w-full max-w-[400px] text-center">
        <header className={styles.header}>
          <HouseMark />
          <h1 id="welcome-title">
            <span className="menu-caption">Welcome to</span>
            {tavern ? "The Hearth & Mug" : activeRoom.title}
          </h1>
        </header>
        <form
          className={`menu-paper ${styles.form}`}
          onSubmit={event => {
            event.preventDefault();
            if (trimmed) introduce(trimmed);
          }}
        >
          <label htmlFor="guest-name">What should we call you?</label>
          <input
            ref={input}
            id="guest-name"
            autoComplete="nickname"
            placeholder="Your name"
            required
            maxLength={MAX_NAME_LENGTH}
            value={name}
            onChange={event => setName(event.target.value)}
          />
          <button type="button" className={styles.suggest} onClick={suggest}>
            <svg width="18" height="18" aria-hidden="true" viewBox="0 0 20 20" fill="currentColor">
              <g transform="rotate(-12 10 10)">
                <rect x="2.5" y="2.5" width="15" height="15" rx="3.5" stroke="currentColor" strokeWidth="1.6" fill="none" />
                <circle cx="6.5" cy="6.5" r="1.4" />
                <circle cx="10" cy="10" r="1.4" />
                <circle cx="13.5" cy="13.5" r="1.4" />
              </g>
            </svg>
            Random cozy name
          </button>
          <button className={styles.enter} disabled={!trimmed} type="submit">
            {tavern ? "Enter the Tavern" : "Enter the Room"}
          </button>
        </form>
      </section>
    </div>
  );
}
