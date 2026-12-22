"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { notifyDeployment } from "./deployments";

const POLL_INTERVAL_MS = 30_000;

export interface LiveUpdateNotice {
  version: string;
  commitMessage: string;
}

interface VersionPayload {
  version?: unknown;
  commitMessage?: unknown;
}

export function useLiveVersion(): {
  updateNotice: LiveUpdateNotice | null;
  dismissUpdate: () => void;
} {
  const initialVersionRef = useRef<string | null>(null);
  const lastVersionRef = useRef<string | null>(null);
  const dismissedVersionRef = useRef<string | null>(null);
  const lastCheckAtRef = useRef<number>(0);
  const [updateNotice, setUpdateNotice] = useState<LiveUpdateNotice | null>(
    null,
  );

  const dismissUpdate = useCallback(() => {
    setUpdateNotice((current) => {
      if (current) {
        dismissedVersionRef.current = current.version;
      }
      return null;
    });
  }, []);

  useEffect(() => {
    let active = true;
    let intervalId: number | null = null;
    let inflightController: AbortController | null = null;

    const checkVersion = async () => {
      inflightController?.abort();
      const controller = new AbortController();
      inflightController = controller;
      lastCheckAtRef.current = Date.now();

      try {
        const res = await fetch("/api/version", {
          cache: "no-store",
          signal: controller.signal,
        });
        if (!res.ok || !active) return;
        const data = (await res.json()) as VersionPayload;
        const version =
          typeof data.version === "string" ? data.version.trim() : "";
        const commitMessage =
          typeof data.commitMessage === "string"
            ? data.commitMessage.trim()
            : "";

        if (!version || !active || controller.signal.aborted) return;

        if (initialVersionRef.current === null) {
          initialVersionRef.current = version;
          lastVersionRef.current = version;
          return;
        }

        if (version === "dev") {
          return;
        }

        if (version !== lastVersionRef.current) {
          lastVersionRef.current = version;
          notifyDeployment();
        }

        if (version === initialVersionRef.current) {
          setUpdateNotice(null);
          return;
        }

        if (dismissedVersionRef.current === version) {
          return;
        }

        setUpdateNotice((prev) => {
          if (
            prev &&
            prev.version === version &&
            prev.commitMessage === commitMessage
          ) {
            return prev;
          }
          return { version, commitMessage };
        });
      } catch {
        // Ignore abort / offline / transient network errors
      }
    };

    const stopPolling = () => {
      if (intervalId !== null) {
        window.clearInterval(intervalId);
        intervalId = null;
      }
    };

    const startPolling = () => {
      stopPolling();
      if (document.visibilityState !== "visible") return;
      intervalId = window.setInterval(() => {
        if (document.visibilityState === "visible") {
          void checkVersion();
        }
      }, POLL_INTERVAL_MS);
    };

    const handleVisibilityChange = () => {
      if (document.visibilityState === "visible") {
        if (Date.now() - lastCheckAtRef.current >= POLL_INTERVAL_MS) {
          void checkVersion();
        }
        startPolling();
      } else {
        stopPolling();
      }
    };

    void checkVersion();
    startPolling();

    document.addEventListener("visibilitychange", handleVisibilityChange);
    return () => {
      active = false;
      stopPolling();
      inflightController?.abort();
      document.removeEventListener("visibilitychange", handleVisibilityChange);
    };
  }, []);

  return { updateNotice, dismissUpdate };
}
