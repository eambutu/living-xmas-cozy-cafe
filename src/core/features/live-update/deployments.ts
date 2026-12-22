import { useSyncExternalStore } from "react";

// Share the existing version poll with the scene, independent of HUD dismissal.
let revision = 0;
const listeners = new Set<() => void>();

export function notifyDeployment() {
  revision++;
  listeners.forEach(notify => notify());
}

function subscribe(notify: () => void) {
  listeners.add(notify);
  return () => { listeners.delete(notify); };
}

export function useDeploymentRevision() {
  return useSyncExternalStore(subscribe, () => revision, () => 0);
}
