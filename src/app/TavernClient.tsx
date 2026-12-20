"use client";

import dynamic from "next/dynamic";

// Community content must never evaluate in the server process that holds
// secrets, so the world tree (and the content registry it imports) loads
// only in the browser.
const TavernApp = dynamic(
  () => import("@/core/TavernApp").then((mod) => mod.TavernApp),
  {
    ssr: false,
    loading: () => <main className="h-dvh w-screen bg-stone-950" aria-busy="true" />,
  },
);

export function TavernClient() {
  return <TavernApp />;
}
