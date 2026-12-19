// One context per visit. Keep listening for gestures so a suspended tab or
// an initially denied resume can recover without queuing old notifications.
export function createChimes() {
  let context: AudioContext | undefined;
  // Coalesce bursts while the same chime is playing. A bell and a chat
  // pop can still sound together, with at most five oscillators in total.
  const busyUntil = { arrival: 0, chat: 0 };

  function unlock() {
    try {
      context ??= new AudioContext();
      if (context.state === "suspended") void context.resume().catch(() => {});
    } catch {
      // Web Audio may be unavailable or blocked by the browser.
    }
  }

  window.addEventListener("pointerdown", unlock, true);
  window.addEventListener("keydown", unlock, true);
  window.addEventListener("touchend", unlock, true);

  function play(kind: "arrival" | "chat") {
    if (context?.state !== "running") return;
    const audio = context;
    const start = audio.currentTime;
    if (start < busyUntil[kind]) return;

    function note(frequency: number, delay: number, duration: number, volume: number) {
      const oscillator = audio.createOscillator();
      const gain = audio.createGain();
      const at = start + delay;
      oscillator.frequency.value = frequency;
      gain.gain.setValueAtTime(0, at);
      gain.gain.linearRampToValueAtTime(volume, at + 0.008);
      gain.gain.exponentialRampToValueAtTime(0.0001, at + duration);
      oscillator.connect(gain).connect(audio.destination);
      oscillator.start(at);
      oscillator.stop(at + duration);
      busyUntil[kind] = Math.max(busyUntil[kind], at + duration);
    }

    try {
      if (kind === "arrival") {
        note(659, 0, 0.56, 0.017);
        note(988, 0.1, 0.72, 0.012);
        note(1318, 0, 0.12, 0.004);
      } else {
        note(523, 0, 0.26, 0.013);
        note(1570, 0, 0.07, 0.003);
      }
    } catch {
      // A context can be interrupted while scheduling a note.
    }
  }

  function dispose() {
    window.removeEventListener("pointerdown", unlock, true);
    window.removeEventListener("keydown", unlock, true);
    window.removeEventListener("touchend", unlock, true);
    void context?.close().catch(() => {});
  }

  return { play, dispose };
}
