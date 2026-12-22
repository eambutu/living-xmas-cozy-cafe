import { fireLevel, LANDING_MS, type Hearth } from "../../../../party/hearth";
import type { EmoteId } from "../../../../party/protocol";

export const GUEST_SOUND_RADIUS = 9;

type SimpleSound = "brass" | "coin" | "wood" | "switchOn" | "switchOff" | "console" | "hologram" | "vault";
export type CourtSound = "bump" | "set" | "spike" | "block" | "sand" | "rally";
export type CozySound = SimpleSound | { kind: CourtSound; pitch: number };
type GuestSound = EmoteId | "laptop" | "journal" | "book" | "steam" | "saucer" | "slide" | "sip" | "bite" | "cupboard" | "serve";
export type Sound = SimpleSound | CourtSound | GuestSound | "arrival" | "chat" | "door" | "brew" | "pickup" | "plate" | "sit" | "stand"
  | "blow" | "light" | "stoke" | "tap" | "mention" | "dm";

function isChime(kind?: Sound) {
  return kind === "arrival" || kind === "chat" || kind === "dm" || kind === "tap" || kind === "mention";
}

// Bake the embers and irregular bursts into one reusable loop, without
// per-crackle timers or nodes.
function fireplaceBuffer(audio: AudioContext) {
  const rate = 22050;
  const buffer = audio.createBuffer(1, rate * 18, rate);
  const data = buffer.getChannelData(0);
  let brown = 0;
  let pop = 0;
  let nextPop = 0;
  for (let i = 0; i < data.length; i++) {
    if (i >= nextPop) {
      pop = 0.12 + Math.random() * 0.22;
      nextPop = i + rate * (0.1 + Math.random() ** 2 * 1.6);
    }
    // Leaky integration rolls off the highs and prevents DC drift.
    const white = 2 * Math.random() - 1;
    brown = 0.973 * brown + 0.046 * white;
    const fade = Math.min(1, i / 512, (data.length - 1 - i) / 512);
    data[i] = fade * (brown + pop * white);
    pop *= 0.993;
  }
  return buffer;
}

function noiseBuffer(audio: AudioContext) {
  const buffer = audio.createBuffer(1, 24000 * 3, 24000);
  const data = buffer.getChannelData(0);
  for (let i = 0; i < data.length; i++) data[i] = 2 * Math.random() - 1;
  return buffer;
}

export function createSoundEffects() {
  let context: AudioContext | undefined;
  let noise: AudioBuffer | undefined;
  let embers: AudioBuffer | undefined;
  let hearth: Hearth | undefined;
  let fire: { gain: GainNode; source: AudioBufferSourceNode; stop: () => void } | undefined;
  let distance: number | null = null;
  let muted = true;
  type Cue = { kind: Sound; senderId?: string; busy: Map<Sound, number>; end: number };
  const active = new Map<() => void, Cue | undefined>();
  const busyUntil = new Map<Sound, number>();
  const guestUntil = new Map<Sound, number>();

  function startSource(
    source: AudioScheduledSourceNode, gain: GainNode, at: number, end?: number, cue?: Cue, filter?: BiquadFilterNode,
  ) {
    function release() {
      source.onended = null;
      source.disconnect();
      filter?.disconnect();
      gain.disconnect();
      active.delete(stop);
    }
    function stop() {
      source.stop();
      release();
    }
    source.onended = release;
    if (filter) source.connect(filter).connect(gain);
    else source.connect(gain);
    gain.connect(source.context.destination);
    try {
      source.start(at);
      active.set(stop, cue);
      if (end !== undefined) source.stop(end);
    } catch (error) {
      if (active.has(stop)) stop();
      else release();
      throw error;
    }
    return stop;
  }

  function stopAll(except?: Sound | "chimes") {
    const keep = (kind?: Sound) => except === "chimes" ? isChime(kind) : except && kind === except;
    fire?.stop();
    for (const [stop, cue] of active) {
      if (!keep(cue?.kind)) stop();
    }
    fire = undefined;
    for (const kind of busyUntil.keys()) {
      if (!keep(kind)) busyUntil.delete(kind);
    }
    guestUntil.clear();
  }

  function stopEmote(senderId: string) {
    for (const [stop, cue] of active) {
      if (cue?.senderId !== senderId) continue;
      stop();
      // Only release this guest's channel. Another guest can reuse the
      // same sound while the last source's ended event is still pending.
      if (cue.busy.get(cue.kind) === cue.end) cue.busy.delete(cue.kind);
    }
  }

  function audible(background = false) {
    return !muted && (background || !document.hidden) && context?.state === "running";
  }

  function syncFire() {
    if (!audible() || !context) {
      // A hidden tab still receives chimes. Scene updates must not cut
      // their tails short or reset burst coalescing between messages.
      stopAll(audible(true) ? "chimes" : undefined);
      return;
    }
    if (distance === null || !hearth) {
      fire?.stop();
      fire = undefined;
      return;
    }
    try {
      if (!fire) {
        embers ??= fireplaceBuffer(context);
        const source = context.createBufferSource();
        source.buffer = embers;
        source.loop = true;
        const gain = context.createGain();
        gain.gain.value = 0;
        const release = startSource(source, gain, context.currentTime);
        const timer = window.setInterval(syncFire, 300);
        fire = {
          gain, source,
          stop() {
            window.clearInterval(timer);
            release();
          },
        };
      }
      const level = fireLevel(hearth, Date.now());
      const volume = (0.017 + 0.053 * level) / (1 + (distance / 3) ** 2);
      fire.source.playbackRate.setTargetAtTime(0.72 + 0.28 * level, context.currentTime, 0.25);
      fire.gain.gain.setTargetAtTime(volume, context.currentTime, 0.12);
    } catch {
      // Audio can become unavailable during an interruption.
      fire?.stop();
      fire = undefined;
    }
  }

  function setScene(soundMuted: boolean, hearthDistance: number | null, snapshot: Hearth) {
    muted = soundMuted;
    distance = hearthDistance;
    hearth = snapshot;
    syncFire();
  }

  // Keep listening so a denied resume or interrupted context can recover on
  // the next gesture. Never queue interactions for later playback.
  function unlock(event: Event) {
    if (!event.isTrusted || document.hidden) return;
    try {
      if (!context) {
        context = new AudioContext();
        context.onstatechange = syncFire;
        syncFire();
      }
      if (context.state !== "running") void context.resume().catch(() => {});
    } catch {
      // Web Audio may be unavailable or blocked by the browser.
    }
  }

  const gestures = ["pointerdown", "keydown", "touchend"];
  for (const event of gestures) window.addEventListener(event, unlock, true);
  document.addEventListener("visibilitychange", syncFire);

  function playGuest(kind: GuestSound, meters: number, senderId?: string) {
    const radius = kind === "laptop" || kind === "journal" || kind === "book" ? 7 : GUEST_SOUND_RADIUS;
    if (!audible() || !context || !(meters < radius)) return;
    // Count whole gestures, including their scheduled tails. The local
    // guest always has a separate channel for immediate action feedback.
    for (const [sound, end] of guestUntil) {
      if (end <= context.currentTime) guestUntil.delete(sound);
    }
    if (guestUntil.size >= 3 || guestUntil.has(kind)) return;
    play(kind, 0, 0.32 * (1 - meters / radius) ** 2, senderId);
    // Keep a quiet gap between profile-driven cues, even if several
    // tickets or portion updates arrive in quick succession.
    if (kind === "steam") guestUntil.set(kind, context.currentTime + 3.2);
    if (kind === "sip" || kind === "bite") guestUntil.set(kind, context.currentTime + 1.25);
  }

  function play(sound: Sound | CozySound, elapsedMs = 0, volumeScale = 1, senderId?: string) {
    const kind = typeof sound === "string" ? sound : sound.kind;
    const pitch = typeof sound === "string" || !Number.isFinite(sound.pitch)
      ? 1 : Math.min(1.3, Math.max(0.8, sound.pitch));
    if (!audible(isChime(kind)) || !context) return;
    const audio = context;
    const start = audio.currentTime;
    const busy = volumeScale === 1 ? busyUntil : guestUntil;
    // Leave a quiet gap between repeated chimes while away. Returning to the
    // cafe immediately restores the usual overlap-only limit.
    const quietGap = document.hidden && isChime(kind) ? 3.5 : 0;
    const previousEnd = busy.get(kind);
    if (previousEnd !== undefined && start < previousEnd + quietGap) return;
    const cue = { kind, senderId, busy, end: start };

    function envelope(delay: number, duration: number, volume: number, attack: number) {
      const gain = audio.createGain();
      const at = start + delay;
      const end = at + duration;
      gain.gain.setValueAtTime(0, at);
      gain.gain.linearRampToValueAtTime(volume * volumeScale, at + attack);
      gain.gain.exponentialRampToValueAtTime(0.0001 * volumeScale, end);
      cue.end = Math.max(cue.end, end);
      busy.set(kind, cue.end);
      return { gain, at, end };
    }

    function note(frequency: number, delay: number, duration: number, volume: number, to = frequency) {
      const { gain, at, end } = envelope(delay, duration, volume, 0.008);
      const oscillator = audio.createOscillator();
      oscillator.frequency.value = frequency;
      if (to !== frequency) oscillator.frequency.exponentialRampToValueAtTime(to, end);
      startSource(oscillator, gain, at, end, cue);
    }

    function rustle(hz: number, delay: number, duration: number, volume: number, attack = 0.01) {
      noise ??= noiseBuffer(audio);
      const { gain, at, end } = envelope(delay, duration, volume, attack);
      const source = audio.createBufferSource();
      source.buffer = noise;
      const filter = audio.createBiquadFilter();
      filter.type = "bandpass";
      filter.frequency.value = hz;
      filter.Q.value = 0.85;
      startSource(source, gain, at, end, cue, filter);
    }

    function clink(volume: number) {
      note(1280, 0, 0.32, volume);
      note(2085, 0.012, 0.19, volume * 0.42);
      note(850, 0.048, 0.14, volume * 0.6);
    }

    try {
      switch (kind) {
        case "bump":
          note(260 * pitch, 0, 0.14, 0.015, 145 * pitch);
          rustle(870 * pitch, 0, 0.06, 0.023);
          break;
        case "set":
          note(392 * pitch, 0, 0.19, 0.011, 523 * pitch);
          note(784 * pitch, 0.04, 0.17, 0.005);
          break;
        case "spike":
          rustle(1860 * pitch, 0, 0.085, 0.036, 0.003);
          note(330 * pitch, 0, 0.13, 0.017, 94 * pitch);
          break;
        case "block":
          note(195 * pitch, 0, 0.11, 0.022, 78 * pitch);
          rustle(1320 * pitch, 0, 0.055, 0.032, 0.002);
          break;
        case "sand":
          rustle(480 * pitch, 0, 0.18, 0.034);
          note(142 * pitch, 0, 0.12, 0.01, 82 * pitch);
          break;
        case "rally":
          [523, 659, 784].forEach((hz, i) => note(hz * pitch, 0.08 * (i + 1), 0.32, 0.008));
          break;
        case "wave":
          note(784, 0, 0.24, 0.012, 880);
          note(1175, 0.13, 0.35, 0.009);
          note(1568, 0.19, 0.35, 0.004);
          break;
        case "cheer":
          clink(0.013);
          note(1760, 0.29, 0.46, 0.007);
          note(2349, 0.31, 0.24, 0.003);
          break;
        case "dance":
          // Two beats per sway, with a little woody mallet attack.
          [392, 494, 587, 784, 659, 587].forEach((hz, i) => {
            const beat = i * 3.4 / 12;
            note(hz, beat, 0.29, 0.015);
            note(hz * 3, beat, 0.066, 0.004);
          });
          break;
        case "spin":
          rustle(1300, 0, 0.69, 0.024, 0.24);
          note(523, 0.02, 0.56, 0.009, 1568);
          note(1047, 0.38, 0.35, 0.006);
          break;
        case "yawn":
          rustle(530, 0, 1.1, 0.028, 0.26);
          note(494, 0, 0.72, 0.009, 440);
          note(330, 0.37, 0.8, 0.008);
          break;
        case "heart":
          [330, 415, 494, 659, 988].forEach((hz, i) => note(hz, i * 0.092, 0.64, 0.009));
          break;
        case "party":
          note(196, 0, 0.25, 0.015, 392);
          rustle(1840, 0.26, 0.16, 0.044, 0.003);
          note(680, 0.26, 0.12, 0.016, 130);
          note(1318, 0.31, 0.34, 0.007);
          note(1760, 0.38, 0.3, 0.006);
          break;
        case "laugh":
          [440, 392, 349, 311].forEach((hz, i) => {
            const at = i * 0.18;
            rustle(960 - i * 65, at, 0.085, 0.017, 0.012);
            note(hz, at + 0.01, 0.15, 0.012 - i * 0.001, hz * 0.86);
          });
          break;
        case "clap":
          for (let i = 0; i < 5; i++) {
            const beat = 0.18 + i * 0.36;
            rustle(1260, beat, 0.12, 0.04, 0.003);
            rustle(2350, beat + 0.013, 0.087, 0.023, 0.003);
            note(312, beat, 0.065, 0.008, 187);
          }
          break;
        case "laptop": {
          const taps = 2 + Math.floor(Math.random() * 3);
          let delay = 0;
          for (let i = 0; i < taps; i++) {
            rustle(720 + Math.random() * 470, delay, 0.055, 0.036, 0.003);
            note(285 + Math.random() * 84, delay, 0.063, 0.008, 154);
            delay += 0.078 + Math.random() * 0.115;
          }
          break;
        }
        case "journal":
          for (let i = 0; i < 4; i++) {
            rustle(1540 + Math.random() * 900, i * 0.16, 0.12 + Math.random() * 0.1, 0.019, 0.04);
          }
          break;
        case "book":
          rustle(1170, 0, 0.46, 0.028, 0.15);
          rustle(2120, 0.23, 0.39, 0.021, 0.09);
          break;
        case "steam":
          note(143, 0, 1.49, 0.01, 112);
          rustle(2480, 0.12, 1.84, 0.036, 0.36);
          rustle(560, 0.47, 1.4, 0.027, 0.28);
          break;
        case "saucer":
          clink(0.009);
          note(310, 0, 0.11, 0.01, 190);
          break;
        case "hologram":
          note(164.81, 0, 1.1, 0.008, 220);
          note(659.25, 0.025, 0.5, 0.01);
          note(987.77, 0.12, 0.68, 0.007);
          break;
        case "console":
          rustle(2850, 0, 0.045, 0.027, 0.002);
          note(880, 0.012, 0.12, 0.009, 1174);
          break;
        case "vault":
          // Synth tail over the shared wall switch's mechanical click.
          note(310, 0.04, 0.14, 0.017, 140);
          note(440, 0.06, 0.55, 0.008, 660);
          break;
        case "coin":
          note(784, 0, 0.09, 0.014);
          note(1175, 0.065, 0.18, 0.012);
          break;
        case "wood":
          rustle(1140, 0, 0.056, 0.036, 0.002);
          note(336, 0, 0.092, 0.012, 164);
          break;
        case "switchOn":
        case "switchOff": {
          // Spring release, then the lever hits the stop and the brass rings.
          const pitch = kind === "switchOn" ? 1.12 : 0.89;
          rustle(3450, 0, 0.032, 0.042, 0.002);
          rustle(1550 * pitch, 0.043, 0.065, 0.082, 0.002);
          note(395 * pitch, 0.043, 0.087, 0.019, 185 * pitch);
          note(2310 * pitch, 0.046, 0.128, 0.007);
          break;
        }
        case "stoke": {
          if (distance === null) return;
          const near = 1 / (1 + (distance / 5) ** 2);
          const land = (LANDING_MS - elapsedMs) / 1000;
          // A delayed update can join the flare in progress. Skip past
          // impacts and pops, and play only the remaining wash of air.
          if (land > 0) rustle(680, 0, land, 0.036 * near, Math.min(0.17, land / 2));
          if (land >= 0) {
            note(156, land, 0.26, 0.044 * near, 74);
            rustle(360, land, 0.19, 0.11 * near);
          }
          if (land + 0.085 >= 0) note(244, land + 0.085, 0.16, 0.019 * near, 145);
          const whoosh = land + 0.07;
          const remaining = 1.65 + Math.min(0, whoosh);
          if (remaining > 0) {
            rustle(525, Math.max(0, whoosh), remaining, 0.084 * near * remaining / 1.65, remaining * 0.2);
          }
          for (const delay of [0.15, 0.22, 0.47, 0.84, 1.13]) {
            if (land + delay >= 0) rustle(1450 + 1400 * Math.random(), land + delay, 0.086, 0.029 * near, 0.003);
          }
          break;
        }
        case "arrival":
          // A gentle rising D5–A5–D6 door chime with a faint octave shimmer on the first strike.
          note(587, 0, 1.15, 0.016);
          note(1175, 0, 0.28, 0.004);
          note(880, 0.18, 1.32, 0.012);
          note(1175, 0.38, 1.42, 0.009);
          break;
        case "tap":
          note(440, 0, 0.18, 0.014, 392);
          note(554, 0.14, 0.34, 0.013, 494);
          break;
        case "mention":
          note(784, 0, 0.42, 0.012);
          note(1175, 0.12, 0.55, 0.009);
          break;
        // Same reply, independent cooldowns for room chat and private messages.
        case "dm":
        case "chat":
          note(659, 0, 0.23, 0.014);
          note(523, 0.08, 0.28, 0.011);
          break;
        case "door":
          rustle(1450, 0, 0.1, 0.045);
          note(415, 0.025, 0.12, 0.011, 260);
          note(184, 0.09, 0.53, 0.009, 310);
          rustle(430, 0.54, 0.19, 0.075);
          note(125, 0.55, 0.28, 0.022, 82);
          break;
        case "brew":
          // Burrs spin down, the portafilter locks and the pour rises in pitch.
          rustle(375, 0, 0.46, 0.086, 0.07);
          note(146, 0, 0.36, 0.012, 84);
          note(487, 0.31, 0.11, 0.014, 335);
          rustle(2350, 0.36, 2.35, 0.029, 0.42);
          for (let i = 0; i < 5; i++) {
            rustle(540 + 68 * i, 0.8 + i * 0.36, 0.6, 0.044, 0.14);
            note(366 + i * 24, 0.85 + i * 0.36, 0.12, 0.004, 520 + i * 28);
          }
          break;
        case "cupboard":
          note(325, 0, 0.13, 0.014, 182);
          note(1640, 0.035, 0.19, 0.005);
          rustle(2100, 0.32, 0.35, 0.028, 0.06);
          rustle(1360, 0.48, 0.31, 0.034, 0.05);
          break;
        case "slide":
          rustle(760, 0.14, 0.48, 0.032, 0.15);
          note(1170, 0.62, 0.16, 0.006, 1040);
          note(1780, 0.64, 0.1, 0.003);
          break;
        case "plate":
          note(540, 0, 0.13, 0.009, 410);
          note(940, 0.022, 0.18, 0.004);
          break;
        case "serve":
          clink(0.011);
          break;
        case "pickup":
          clink(0.007);
          break;
        case "blow":
          rustle(660, 0, 0.58, 0.075, 0.09);
          rustle(1430, 0.04, 0.34, 0.034, 0.06);
          rustle(4250, 0.21, 0.23, 0.014);
          break;
        case "brass":
          note(920, 0, 0.38, 0.011);
          note(2310, 0, 0.19, 0.005);
          note(1410, 0.04, 0.28, 0.006);
          break;
        case "light":
          rustle(3950, 0, 0.06, 0.043, 0.002);
          note(1700, 0.025, 0.065, 0.01, 900);
          rustle(870, 0.05, 0.32, 0.056, 0.04);
          rustle(310, 0.08, 0.63, 0.09, 0.09);
          break;
        case "sit":
          rustle(420, 0, 0.43, 0.065, 0.08);
          note(168, 0.04, 0.33, 0.015, 94);
          break;
        case "stand":
          rustle(780, 0, 0.24, 0.029, 0.04);
          note(160, 0, 0.22, 0.007, 215);
          break;
        case "sip":
          clink(0.006);
          rustle(820, 0.21, 0.61, 0.046, 0.17);
          note(345, 0.49, 0.2, 0.006, 195);
          break;
        case "bite":
          rustle(1800, 0.19, 0.14, 0.045);
          rustle(3200, 0.24, 0.12, 0.024);
          rustle(950, 0.31, 0.2, 0.038);
          break;
      }
    } catch {
      // An interrupted context must never block the corresponding action.
    }
  }

  function dispose() {
    for (const event of gestures) window.removeEventListener(event, unlock, true);
    document.removeEventListener("visibilitychange", syncFire);
    stopAll();
    if (context) {
      context.onstatechange = null;
      void context.close().catch(() => {});
      context = undefined;
    }
  }

  return { play, playGuest, setScene, stopEmote, stopAll, dispose };
}
