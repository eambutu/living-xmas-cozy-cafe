"use client";

import React from "react";
import { WorldProvider } from "./WorldProvider";
import { WorldCanvas } from "./WorldCanvas";
import { HudOverlay } from "./HudOverlay";
import { VinylPlayer } from "./VinylPlayer";
import { CafeStyleContext, cafeStyles, scheduledStyle } from "@/content/rooms/tavern/style";

export function TavernApp() {
  const [override, setOverride] = React.useState<number | null>(null);
  const [automatic, setAutomatic] = React.useState(1);

  React.useEffect(() => {
    function readStyle() {
      const query = new URLSearchParams(window.location.search).get("style");
      const index = cafeStyles.findIndex((_, i) => String(i) === query);
      setOverride(index < 0 ? null : index);
    }
    let timer: number;
    function syncClock() {
      window.clearTimeout(timer);
      const now = new Date();
      setAutomatic(scheduledStyle(now));
      timer = window.setTimeout(syncClock, 60_000 - (now.getTime() % 60_000));
    }
    readStyle();
    syncClock();
    window.addEventListener("popstate", readStyle);
    document.addEventListener("visibilitychange", syncClock);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener("popstate", readStyle);
      document.removeEventListener("visibilitychange", syncClock);
    };
  }, []);

  function selectStyle(index: number | null) {
    setOverride(index);
    const url = new URL(window.location.href);
    if (index === null) url.searchParams.delete("style");
    else url.searchParams.set("style", String(index));
    window.history.replaceState(window.history.state, "", url);
  }

  const style = cafeStyles[override ?? automatic];
  return (
    <WorldProvider fireplace={style.id === "holiday"}>
      <CafeStyleContext.Provider value={style.id}>
        <main data-cafe-style={style.id} className="relative h-dvh w-screen overflow-hidden bg-stone-950">
          <VinylPlayer>
            <WorldCanvas />
            <HudOverlay override={override} selectStyle={selectStyle} />
          </VinylPlayer>
        </main>
      </CafeStyleContext.Provider>
    </WorldProvider>
  );
}
