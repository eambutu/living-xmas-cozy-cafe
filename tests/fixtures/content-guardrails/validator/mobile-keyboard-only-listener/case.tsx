import { useEffect } from "react";

export function KeyboardOnlyListener({ ring }: { ring: () => void }) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "f") ring();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [ring]);
  return null;
}
