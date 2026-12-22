export const VOICE_OUTPUT_DEVICE_STORAGE_KEY = "cozy-cafe:voice-output-device:v1";
const MAX_DEVICE_ID_LENGTH = 256;

export interface AudioOutputDevice {
  deviceId: string;
  label: string;
  hasLabel?: boolean;
}

type SinkCapableAudioContext = AudioContext & {
  setSinkId?: (sinkId: string) => Promise<void>;
};

type SinkCapableAudioElement = HTMLAudioElement & {
  setSinkId?: (sinkId: string) => Promise<void>;
};

export function sanitizeOutputDeviceId(raw: unknown): string {
  if (typeof raw !== "string") return "";
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > MAX_DEVICE_ID_LENGTH) return "";
  return trimmed;
}

export function loadPreferredOutputDeviceId(): string {
  if (typeof window === "undefined") return "";
  try {
    return sanitizeOutputDeviceId(window.localStorage.getItem(VOICE_OUTPUT_DEVICE_STORAGE_KEY));
  } catch {
    return "";
  }
}

export function savePreferredOutputDeviceId(deviceId: string): void {
  if (typeof window === "undefined") return;
  try {
    const clean = sanitizeOutputDeviceId(deviceId);
    if (!clean) {
      window.localStorage.removeItem(VOICE_OUTPUT_DEVICE_STORAGE_KEY);
    } else {
      window.localStorage.setItem(VOICE_OUTPUT_DEVICE_STORAGE_KEY, clean);
    }
  } catch {
    // Ignore storage quota / private browsing errors
  }
}

/**
 * Compute root-mean-square amplitude [0..1] from byte time-domain samples centered at 128.
 */
export function computeRms(samples: ArrayLike<number>): number {
  const len = samples.length;
  if (len === 0) return 0;
  let sumSq = 0;
  for (let i = 0; i < len; i++) {
    const norm = (samples[i] - 128) / 128;
    sumSq += norm * norm;
  }
  return Math.sqrt(sumSq / len);
}

/**
 * Normalize byte time-domain samples into a responsive meter level [0..1].
 */
export function computeAudioInputLevel(samples: ArrayLike<number>): number {
  const rms = computeRms(samples);
  if (rms <= 0.004) return 0;
  // Scale typical speech RMS (~0.02..0.25) smoothly into [0..1].
  return Math.max(0, Math.min(1, Math.pow(rms * 4.5, 0.75)));
}

export function isOutputDeviceSelectionSupported(): boolean {
  if (typeof window === "undefined") return false;
  const audioElProto = typeof HTMLAudioElement !== "undefined"
    ? (HTMLAudioElement.prototype as SinkCapableAudioElement)
    : null;
  if (audioElProto && typeof audioElProto.setSinkId === "function") return true;
  const ctxCtor = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  const ctxProto = ctxCtor ? (ctxCtor.prototype as SinkCapableAudioContext) : null;
  return Boolean(ctxProto && typeof ctxProto.setSinkId === "function");
}

export async function listAudioOutputDevices(): Promise<AudioOutputDevice[]> {
  if (typeof navigator === "undefined" || !navigator.mediaDevices?.enumerateDevices) {
    return [];
  }
  try {
    const devices = await navigator.mediaDevices.enumerateDevices();
    const outputs: AudioOutputDevice[] = [];
    const seen = new Set<string>();
    let unnamedIndex = 1;
    for (const device of devices) {
      if (device.kind !== "audiooutput") continue;
      const id = sanitizeOutputDeviceId(device.deviceId);
      if (seen.has(id)) continue;
      seen.add(id);
      const rawLabel = device.label?.trim();
      const label = rawLabel
        ? rawLabel
        : id === "" || id === "default"
          ? "System default speaker"
          : `Speaker ${unnamedIndex++}`;
      outputs.push({ deviceId: id, label, hasLabel: Boolean(rawLabel) });
    }
    return outputs;
  } catch {
    return [];
  }
}

export async function applyAudioContextSinkId(ctx: AudioContext, deviceId: string): Promise<boolean> {
  const sinkCtx = ctx as SinkCapableAudioContext;
  if (typeof sinkCtx.setSinkId !== "function") return false;
  try {
    await sinkCtx.setSinkId(sanitizeOutputDeviceId(deviceId));
    return true;
  } catch {
    return false;
  }
}

export async function applyAudioElementSinkId(el: HTMLAudioElement, deviceId: string): Promise<boolean> {
  const sinkEl = el as SinkCapableAudioElement;
  if (typeof sinkEl.setSinkId !== "function") return false;
  try {
    await sinkEl.setSinkId(sanitizeOutputDeviceId(deviceId));
    return true;
  } catch {
    return false;
  }
}

/**
 * Play a gentle two-note cozy chime to verify output speaker routing.
 * Returns `{ routed: false }` without playing if a non-default speaker was requested
 * but neither AudioContext.setSinkId nor HTMLAudioElement.setSinkId could select it.
 */
export async function playSpeakerTestTone(
  outputDeviceId = "",
  signal?: AbortSignal,
): Promise<{ routed: boolean; played: boolean }> {
  if (typeof window === "undefined" || signal?.aborted) return { routed: true, played: false };
  const Ctx = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!Ctx) return { routed: true, played: false };

  const ctx = new Ctx();
  let tempEl: HTMLAudioElement | null = null;
  try {
    if (ctx.state === "suspended") {
      await ctx.resume().catch(() => {});
    }
    if (signal?.aborted) return { routed: true, played: false };
    const cleanId = sanitizeOutputDeviceId(outputDeviceId);
    let destination: AudioNode = ctx.destination;

    if (cleanId) {
      const appliedOnCtx = await applyAudioContextSinkId(ctx, cleanId);
      if (signal?.aborted) return { routed: true, played: false };
      if (!appliedOnCtx) {
        let appliedOnEl = false;
        if (typeof document !== "undefined" && typeof ctx.createMediaStreamDestination === "function") {
          const streamDest = ctx.createMediaStreamDestination();
          const el = document.createElement("audio");
          el.srcObject = streamDest.stream;
          el.autoplay = true;
          el.setAttribute("playsinline", "");
          appliedOnEl = await applyAudioElementSinkId(el, cleanId);
          if (signal?.aborted) {
            el.srcObject = null;
            return { routed: true, played: false };
          }
          if (appliedOnEl) {
            try {
              await el.play();
            } catch {
              el.srcObject = null;
              return { routed: true, played: false };
            }
            tempEl = el;
            destination = streamDest;
          } else {
            el.srcObject = null;
          }
        }
        if (!appliedOnEl) {
          return { routed: false, played: false };
        }
      }
    }

    if (signal?.aborted) return { routed: true, played: false };
    const now = ctx.currentTime;
    const notes: readonly [number, number][] = [
      [523.25, 0],     // C5
      [659.25, 0.14],  // E5
    ];
    for (const [freq, offset] of notes) {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = "sine";
      osc.frequency.setValueAtTime(freq, now + offset);
      gain.gain.setValueAtTime(0.0001, now + offset);
      gain.gain.linearRampToValueAtTime(0.16, now + offset + 0.025);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + offset + 0.28);
      osc.connect(gain);
      gain.connect(destination);
      osc.start(now + offset);
      osc.stop(now + offset + 0.3);
    }

    await new Promise<void>((resolve) => {
      if (signal?.aborted) {
        resolve();
        return;
      }
      const onAbort = () => {
        window.clearTimeout(timer);
        resolve();
      };
      const timer = window.setTimeout(() => {
        signal?.removeEventListener("abort", onAbort);
        resolve();
      }, 480);
      signal?.addEventListener("abort", onAbort, { once: true });
    });
    return { routed: true, played: true };
  } finally {
    if (tempEl) {
      tempEl.pause();
      tempEl.srcObject = null;
    }
    await ctx.close().catch(() => {});
  }
}
