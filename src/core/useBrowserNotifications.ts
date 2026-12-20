import { useCallback, useEffect, useRef, useState } from "react";

const preferenceKey = "cozy-cafe:notifications";
type Permission = NotificationPermission | "unsupported";
type Group = "room" | "mention" | "tap" | "dm";
export type Notify = (group: Group, title: string) => void;

function permission(): Permission {
  return typeof window.Notification === "function" && typeof Notification.requestPermission === "function"
    ? Notification.permission : "unsupported";
}

export function useBrowserNotifications() {
  const [access, setAccess] = useState<Permission>("default");
  const [pending, setPending] = useState(false);
  const [enabled, setEnabled] = useState(false);
  // Socket listeners live across preference changes, including an immediate opt-out.
  const optedIn = useRef(false);
  const alerts = useRef(new Map<Group, { time: number; notification: Notification }>());

  const dismiss = useCallback(() => {
    for (const { notification } of alerts.current.values()) notification.close();
    alerts.current.clear();
  }, []);

  const apply = useCallback((on: boolean) => {
    optedIn.current = on;
    setEnabled(on);
    if (!on) dismiss();
  }, [dismiss]);

  const save = useCallback((on: boolean) => {
    apply(on);
    try {
      localStorage.setItem(preferenceKey, String(on));
    } catch {
      // The switch still works for this visit.
    }
  }, [apply]);

  useEffect(() => {
    function refresh() {
      const next = permission();
      setAccess(previous => previous === "unsupported" ? previous : next);
    }
    function sync(event: StorageEvent) {
      if (event.key === preferenceKey || event.key === null) apply(event.newValue === "true");
    }
    try {
      apply(localStorage.getItem(preferenceKey) === "true");
    } catch {
      // Keep the in-memory preference when storage is unavailable.
    }
    refresh();
    window.addEventListener("storage", sync);
    window.addEventListener("focus", refresh);
    return () => {
      window.removeEventListener("storage", sync);
      window.removeEventListener("focus", refresh);
      dismiss();
    };
  }, [apply, dismiss]);

  const checked = enabled && access === "granted";
  async function toggle() {
    let result = permission();
    if (result === "default") {
      setPending(true);
      try {
        result = await Notification.requestPermission();
      } catch {
        result = "unsupported";
      } finally {
        setPending(false);
      }
    }
    setAccess(result);
    save(!checked && result === "granted");
  }

  const notify = useCallback<Notify>((group, title) => {
    if (!optedIn.current || !document.hidden || permission() !== "granted") return;
    const time = performance.now();
    const previous = alerts.current.get(group);
    if (previous && time - previous.time < 4000) return;
    try {
      // The cafe handles sound separately, including mute and audio unlock.
      // Tags are origin-wide. Group only within this page's visit so that
      // clicking an alert still focuses the tab that received it.
      const tag = `cozy-cafe:${performance.timeOrigin}:${group}`;
      const notification = new Notification(title, { tag, silent: true });
      alerts.current.set(group, { time, notification });
      notification.onclick = () => {
        window.focus();
        notification.close();
      };
    } catch {
      // Some mobile browsers expose the API but require a service worker.
      setAccess("unsupported");
      save(false);
    }
  }, [save]);

  const blocked = access === "denied" || access === "unsupported";
  const note = access === "unsupported" ? "Not supported" :
    access === "denied" ? "Blocked in browser settings" :
    pending ? "Waiting for permission…" : "Arrivals and messages while away";
  return {
    notify,
    notifications: { checked, disabled: pending || blocked, note, toggle },
  };
}
