import { useCallback, useEffect, useState } from "react";

const key = "cozy-cafe:tutorial:v1";
export const steps = ["move", "interact", "greet", "door", "idea"] as const;
type Step = typeof steps[number];
type Progress = Step | "done";

export function useTutorial() {
  const [step, setStep] = useState<Progress>("done");
  useEffect(() => {
    const sync = (event: StorageEvent) => {
      if (event.key === key && event.newValue === "done") setStep("done");
    };
    window.addEventListener("storage", sync);
    return () => window.removeEventListener("storage", sync);
  }, []);

  const save = useCallback((next: Progress) => {
    setStep(next);
    try {
      localStorage.setItem(key, next);
    } catch {
      // The tour still works for this visit without browser storage.
    }
  }, []);

  const resume = useCallback((firstVisit: boolean) => {
    let saved: string | null = null;
    try {
      saved = localStorage.getItem(key);
    } catch {
      // Same fallback as a missing profile.
    }
    const current = steps.find(value => value === saved);
    if (current) setStep(current);
    else if (firstVisit && saved !== "done") save("move");
  }, [save]);

  const complete = useCallback((action: Step) => {
    if (step !== action) return;
    try {
      if (localStorage.getItem(key) === "done") return setStep("done");
    } catch {
      // Continue in memory when browser storage is unavailable.
    }
    save(steps[steps.indexOf(action) + 1] ?? "done");
  }, [step, save]);

  return { step, complete, resume, replay: () => save("move"), skip: () => save("done") };
}
