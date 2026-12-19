"use client";

import React from "react";
import { WorldProvider } from "./WorldProvider";
import { WorldCanvas } from "./WorldCanvas";
import { HudOverlay } from "./HudOverlay";
import { CafeStyleContext, cafeStyles } from "@/content/rooms/tavern/style";

export function TavernApp() {
  const [style, setStyle] = React.useState(0);
  React.useEffect(() => {
    function readStyle() {
      const query = new URLSearchParams(window.location.search).get("style");
      setStyle(Math.max(0, cafeStyles.findIndex((_, i) => String(i) === query)));
    }
    readStyle();
    window.addEventListener("popstate", readStyle);
    return () => window.removeEventListener("popstate", readStyle);
  }, []);

  function selectStyle(index: number) {
    setStyle(index);
    const url = new URL(window.location.href);
    url.searchParams.set("style", String(index));
    window.history.replaceState(window.history.state, "", url);
  }

  return (
    <WorldProvider>
      <CafeStyleContext.Provider value={cafeStyles[style].id}>
        <main className="relative h-dvh w-screen overflow-hidden bg-stone-950">
          <WorldCanvas />
          <HudOverlay styleIndex={style} selectStyle={selectStyle} />
        </main>
      </CafeStyleContext.Provider>
    </WorldProvider>
  );
}
