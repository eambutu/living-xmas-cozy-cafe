"use client";

import React from "react";
import { WorldProvider } from "./WorldProvider";
import { WorldCanvas } from "./WorldCanvas";
import { HudOverlay } from "./HudOverlay";
import { VinylPlayer } from "./VinylPlayer";
import { CafeStyleContext, cafeStyles, scheduledStyle } from "@/sdk/style";
import { parseWorldTime } from "@/sdk/worldClock";

export function TavernApp() {
  const [override, setOverride] = React.useState<number | null>(null);
  const [time, setTime] = React.useState<number | null>(null);
  const [automatic, setAutomatic] = React.useState(1);

  React.useEffect(() => {
    function readAmbience() {
      const query = new URLSearchParams(window.location.search);
      const index = cafeStyles.findIndex((_, i) => String(i) === query.get("style"));
      setOverride(index < 0 ? null : index);
      setTime(parseWorldTime(query.get("time")));
    }
    let timer: number;
    function syncClock() {
      window.clearTimeout(timer);
      const now = new Date();
      setAutomatic(scheduledStyle(now));
      timer = window.setTimeout(syncClock, 60_000 - (now.getTime() % 60_000));
    }
    readAmbience();
    syncClock();
    window.addEventListener("popstate", readAmbience);
    document.addEventListener("visibilitychange", syncClock);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener("popstate", readAmbience);
      document.removeEventListener("visibilitychange", syncClock);
    };
  }, []);

  function select(key: "style" | "time", value: number | null) {
    if (key === "style") setOverride(value);
    else setTime(value);
    const url = new URL(window.location.href);
    if (value === null) url.searchParams.delete(key);
    else url.searchParams.set(key, String(value));
    window.history.replaceState(window.history.state, "", url);
  }

  const style = cafeStyles[override ?? automatic];
  return (
    <WorldProvider fireplace={style.id === "holiday"}>
      <CafeStyleContext.Provider value={style.id}>
        <main data-cafe-style={style.id} className="relative h-dvh w-screen overflow-hidden bg-stone-950">
          <VinylPlayer>
            <WorldCanvas time={time} />
            <HudOverlay override={override} time={time} select={select} />
          </VinylPlayer>
        </main>
      </CafeStyleContext.Provider>
    </WorldProvider>
  );
}
