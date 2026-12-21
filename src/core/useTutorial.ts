import { useCallback, useEffect, useState } from "react";

const key = "cozy-cafe:tutorial:v1";
export const steps = ["move", "interact", "greet", "door", "idea"] as const;
type Step = typeof steps[number];
type Progress = Step | "done";

function readProgress(): Progress | undefined {
  try {
    const saved = localStorage.getItem(key);
    return saved === "done" ? saved : steps.find(value => value === saved);
  } catch {
    return undefined;
  }
}

export function useTutorial() {
  const [step, setStep] = useState<Progress>("done");
  useEffect(() => {
    const sync = (event: StorageEvent) => {
      if (event.key !== key) return;
      const saved = readProgress();
      if (saved) setStep(current => current === "done" ? current : saved);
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
    const saved = readProgress();
    if (saved) setStep(saved);
    else if (firstVisit) save("move");
  }, [save]);

  const complete = useCallback((action: Step) => {
    if (step !== action) return;
    const saved = readProgress();
    if (saved && saved !== step) return setStep(saved);
    save(steps[steps.indexOf(action) + 1] ?? "done");
  }, [step, save]);

  return { step, complete, resume, replay: () => save("move"), skip: () => save("done") };
}
