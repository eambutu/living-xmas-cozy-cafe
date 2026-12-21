"use client";

import { createContext, useContext } from "react";
import type { WorldContextValue } from "./WorldCompatBridge";

export const WorldContext = createContext<WorldContextValue | null>(null);

export function useWorldContext(): WorldContextValue {
  const ctx = useContext(WorldContext);
  if (!ctx) {
    throw new Error("useWorldContext must be used inside <WorldProvider>");
  }
  return ctx;
}
