// One context per visit. Keep listening for gestures so a suspended tab or
// an initially denied resume can recover without queuing old notifications.
export function createChimes() {
  let context: AudioContext | undefined;
  let output: WaveShaperNode | undefined;

  function unlock() {
    try {
      if (!output) {
        context ??= new AudioContext();
        // Soft-limit the combined signal so simultaneous bells and chat pops
        // stay below 5% of full scale, with near-unity gain on quiet tails.
        const limit = 0.05;
        const curve = Float32Array.from({ length: 257 }, (_, i) =>
          limit * Math.tanh((i / 128 - 1) / limit),
        );
        const mixer = new WaveShaperNode(context, { curve });
        mixer.connect(context.destination);
        output = mixer;
      }
      if (context?.state === "suspended") void context.resume().catch(() => {});
    } catch {
      // Web Audio may be unavailable or blocked by the browser.
    }
  }

  window.addEventListener("pointerdown", unlock, true);
  window.addEventListener("keydown", unlock, true);
  window.addEventListener("touchend", unlock, true);

  function play(kind: "arrival" | "chat") {
    if (output?.context.state !== "running") return;
    const mixer = output;
    const audio = mixer.context;
    const start = audio.currentTime;

    function note(frequency: number, delay: number, duration: number, volume: number) {
      const oscillator = audio.createOscillator();
      const gain = audio.createGain();
      const at = start + delay;
      oscillator.frequency.value = frequency;
      gain.gain.setValueAtTime(0, at);
      gain.gain.linearRampToValueAtTime(volume, at + 0.008);
      gain.gain.exponentialRampToValueAtTime(0.0001, at + duration);
      oscillator.connect(gain).connect(mixer);
      oscillator.start(at);
      oscillator.stop(at + duration);
    }

    try {
      if (kind === "arrival") {
        note(659, 0, 0.56, 0.032);
        note(988, 0.1, 0.72, 0.023);
        note(1318, 0, 0.12, 0.008);
      } else {
        note(523, 0, 0.26, 0.025);
        note(1570, 0, 0.07, 0.006);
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
