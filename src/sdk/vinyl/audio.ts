"use client";

import type { musicBoxIds } from "../../../party/protocol";

export type TrackId = typeof musicBoxIds[number];

export type VoiceTimbre = "music-box" | "lofi-rhodes" | "celesta" | "cozy-chords";

export interface TrackNote {
  /** Beat offset from the start of the loop (0-based). */
  beat: number;
  /** MIDI note number (e.g. 60 = C4). */
  midi: number;
  /** Duration in beats. */
  duration: number;
  /** Relative note velocity (0..1). */
  velocity: number;
  /** Optional softer accompaniment flag. */
  isChord?: boolean;
}

export interface TrackDefinition {
  id: TrackId;
  title: string;
  subtitle: string;
  timbre: VoiceTimbre;
  bpm: number;
  loopBeats: number;
  labelColor: string;
  accentColor: string;
  sleeveColor: string;
  description: string;
  notes: TrackNote[];
}

function midiToFreq(midi: number): number {
  return 440 * Math.pow(2, (midi - 69) / 12);
}

function buildChord(
  beat: number,
  midis: number[],
  duration: number,
  velocity: number,
): TrackNote[] {
  return midis.map((midi) => ({
    beat,
    midi,
    duration,
    velocity,
    isChord: true,
  }));
}

export const TRACKS: readonly TrackDefinition[] = [
  {
    id: "silent-night",
    title: "Silent Night",
    subtitle: "Music Box",
    timbre: "music-box",
    bpm: 78,
    loopBeats: 36,
    labelColor: "#b13d35",
    accentColor: "#fff3d7",
    sleeveColor: "#7e2b27",
    description: "Delicate crystalline music-box bells in gentle 3/4 time.",
    notes: [
      // Bar 1-2: C major (G4. A4 G4 | E4...)
      ...buildChord(0, [48, 55, 60], 3, 0.24),
      { beat: 0, midi: 67, duration: 1.5, velocity: 0.72 },
      { beat: 1.5, midi: 69, duration: 0.5, velocity: 0.62 },
      { beat: 2, midi: 67, duration: 1, velocity: 0.66 },
      ...buildChord(3, [48, 55, 60], 3, 0.22),
      { beat: 3, midi: 64, duration: 2.8, velocity: 0.68 },

      // Bar 3-4: C major (G4. A4 G4 | E4...)
      ...buildChord(6, [48, 55, 60], 3, 0.24),
      { beat: 6, midi: 67, duration: 1.5, velocity: 0.72 },
      { beat: 7.5, midi: 69, duration: 0.5, velocity: 0.62 },
      { beat: 8, midi: 67, duration: 1, velocity: 0.66 },
      ...buildChord(9, [48, 55, 60], 3, 0.22),
      { beat: 9, midi: 64, duration: 2.8, velocity: 0.68 },

      // Bar 5-6: G7 -> C (D5 D5 | B4...)
      ...buildChord(12, [43, 53, 59], 3, 0.24),
      { beat: 12, midi: 74, duration: 2, velocity: 0.74 },
      { beat: 14, midi: 74, duration: 1, velocity: 0.66 },
      ...buildChord(15, [43, 55, 59], 3, 0.22),
      { beat: 15, midi: 71, duration: 2.8, velocity: 0.68 },

      // Bar 7-8: C major (C5 C5 | G4...)
      ...buildChord(18, [48, 55, 60], 3, 0.24),
      { beat: 18, midi: 72, duration: 2, velocity: 0.74 },
      { beat: 20, midi: 72, duration: 1, velocity: 0.66 },
      ...buildChord(21, [48, 52, 55], 3, 0.22),
      { beat: 21, midi: 67, duration: 2.8, velocity: 0.66 },

      // Bar 9-10: F major (A4 A4 | C5. B4 A4)
      ...buildChord(24, [41, 53, 57], 3, 0.24),
      { beat: 24, midi: 69, duration: 2, velocity: 0.72 },
      { beat: 26, midi: 69, duration: 1, velocity: 0.66 },
      ...buildChord(27, [41, 53, 57], 3, 0.22),
      { beat: 27, midi: 72, duration: 1.5, velocity: 0.72 },
      { beat: 28.5, midi: 71, duration: 0.5, velocity: 0.64 },
      { beat: 29, midi: 69, duration: 1, velocity: 0.66 },

      // Bar 11-12: C -> G7 -> C resolution (G4. A4 G4 | E4...)
      ...buildChord(30, [48, 55, 60], 3, 0.24),
      { beat: 30, midi: 67, duration: 1.5, velocity: 0.7 },
      { beat: 31.5, midi: 69, duration: 0.5, velocity: 0.62 },
      { beat: 32, midi: 67, duration: 1, velocity: 0.64 },
      ...buildChord(33, [48, 52, 55, 60], 3, 0.24),
      { beat: 33, midi: 64, duration: 2.8, velocity: 0.64 },
    ],
  },
  {
    id: "jingle-bells",
    title: "Jingle Bells",
    subtitle: "Lofi Rhodes",
    timbre: "lofi-rhodes",
    bpm: 94,
    loopBeats: 32,
    labelColor: "#345042",
    accentColor: "#ddaa58",
    sleeveColor: "#253e32",
    description: "Mellow electric-piano Rhodes chords with a relaxed winter swing.",
    notes: [
      // Bar 1-2: Cmaj7 (E4 E4 E4 - | E4 E4 E4 -)
      ...buildChord(0, [48, 55, 59, 64], 4, 0.3),
      { beat: 0, midi: 64, duration: 0.9, velocity: 0.68 },
      { beat: 1, midi: 64, duration: 0.9, velocity: 0.64 },
      { beat: 2, midi: 64, duration: 1.8, velocity: 0.7 },
      ...buildChord(4, [48, 55, 59, 64], 4, 0.28),
      { beat: 4, midi: 64, duration: 0.9, velocity: 0.68 },
      { beat: 5, midi: 64, duration: 0.9, velocity: 0.64 },
      { beat: 6, midi: 64, duration: 1.8, velocity: 0.7 },

      // Bar 3-4: Cmaj7 -> Am7 (E4 G4 C4. D4 | E4...)
      ...buildChord(8, [48, 55, 59, 62], 4, 0.3),
      { beat: 8, midi: 64, duration: 0.9, velocity: 0.68 },
      { beat: 9, midi: 67, duration: 0.9, velocity: 0.72 },
      { beat: 10, midi: 60, duration: 1.4, velocity: 0.66 },
      { beat: 11.5, midi: 62, duration: 0.5, velocity: 0.62 },
      ...buildChord(12, [45, 52, 55, 60], 4, 0.28),
      { beat: 12, midi: 64, duration: 3.5, velocity: 0.7 },

      // Bar 5-6: Fmaj7 -> Cmaj7 (F4 F4 F4. F4 | F4 E4 E4 E4)
      ...buildChord(16, [41, 53, 57, 60], 4, 0.3),
      { beat: 16, midi: 65, duration: 0.9, velocity: 0.7 },
      { beat: 17, midi: 65, duration: 0.9, velocity: 0.66 },
      { beat: 18, midi: 65, duration: 1.4, velocity: 0.7 },
      { beat: 19.5, midi: 65, duration: 0.5, velocity: 0.62 },
      ...buildChord(20, [48, 52, 55, 59], 4, 0.28),
      { beat: 20, midi: 65, duration: 0.9, velocity: 0.66 },
      { beat: 21, midi: 64, duration: 0.9, velocity: 0.68 },
      { beat: 22, midi: 64, duration: 0.9, velocity: 0.64 },
      { beat: 23, midi: 64, duration: 0.9, velocity: 0.62 },

      // Bar 7-8: Dm7 -> G9 (E4 D4 D4 E4 | D4 - G4 -)
      ...buildChord(24, [50, 57, 60, 64], 4, 0.3),
      { beat: 24, midi: 64, duration: 0.9, velocity: 0.68 },
      { beat: 25, midi: 62, duration: 0.9, velocity: 0.66 },
      { beat: 26, midi: 62, duration: 0.9, velocity: 0.64 },
      { beat: 27, midi: 64, duration: 0.9, velocity: 0.68 },
      ...buildChord(28, [43, 53, 57, 59], 4, 0.3),
      { beat: 28, midi: 62, duration: 1.8, velocity: 0.66 },
      { beat: 30, midi: 67, duration: 1.8, velocity: 0.7 },
    ],
  },
  {
    id: "we-wish-you",
    title: "We Wish You a Merry Christmas",
    subtitle: "Celesta",
    timbre: "celesta",
    bpm: 108,
    loopBeats: 24,
    labelColor: "#c98c3a",
    accentColor: "#fff5d6",
    sleeveColor: "#8a5c22",
    description: "Sparkling warm celesta chimes in a cheerful holiday waltz.",
    notes: [
      // Pickup + Bar 1-2: C -> F (G4 | C5 C5 D5 C5 B4 | A4 A4 A4)
      { beat: 0, midi: 67, duration: 0.9, velocity: 0.62 },
      ...buildChord(1, [48, 55, 60], 3, 0.24),
      { beat: 1, midi: 72, duration: 0.9, velocity: 0.72 },
      { beat: 2, midi: 72, duration: 0.45, velocity: 0.66 },
      { beat: 2.5, midi: 74, duration: 0.45, velocity: 0.68 },
      { beat: 3, midi: 72, duration: 0.45, velocity: 0.66 },
      { beat: 3.5, midi: 71, duration: 0.45, velocity: 0.64 },
      ...buildChord(4, [41, 53, 57], 3, 0.24),
      { beat: 4, midi: 69, duration: 0.9, velocity: 0.68 },
      { beat: 5, midi: 69, duration: 0.9, velocity: 0.64 },
      { beat: 6, midi: 69, duration: 0.9, velocity: 0.66 },

      // Bar 3-4: D7 -> G (D5 D5 E5 D5 C5 | B4 G4 G4)
      ...buildChord(7, [50, 57, 62], 3, 0.24),
      { beat: 7, midi: 74, duration: 0.9, velocity: 0.74 },
      { beat: 8, midi: 74, duration: 0.45, velocity: 0.68 },
      { beat: 8.5, midi: 76, duration: 0.45, velocity: 0.72 },
      { beat: 9, midi: 74, duration: 0.45, velocity: 0.68 },
      { beat: 9.5, midi: 72, duration: 0.45, velocity: 0.66 },
      ...buildChord(10, [43, 55, 59], 3, 0.24),
      { beat: 10, midi: 71, duration: 0.9, velocity: 0.68 },
      { beat: 11, midi: 67, duration: 0.9, velocity: 0.64 },
      { beat: 12, midi: 67, duration: 0.9, velocity: 0.66 },

      // Bar 5-6: E7 -> Am (E5 E5 F5 E5 D5 | C5 A4 G4 G4)
      ...buildChord(13, [48, 55, 64], 3, 0.24),
      { beat: 13, midi: 76, duration: 0.9, velocity: 0.76 },
      { beat: 14, midi: 76, duration: 0.45, velocity: 0.7 },
      { beat: 14.5, midi: 77, duration: 0.45, velocity: 0.72 },
      { beat: 15, midi: 76, duration: 0.45, velocity: 0.7 },
      { beat: 15.5, midi: 74, duration: 0.45, velocity: 0.68 },
      ...buildChord(16, [45, 52, 57], 3, 0.24),
      { beat: 16, midi: 72, duration: 0.9, velocity: 0.7 },
      { beat: 17, midi: 69, duration: 0.9, velocity: 0.66 },
      { beat: 18, midi: 67, duration: 0.45, velocity: 0.62 },
      { beat: 18.5, midi: 67, duration: 0.45, velocity: 0.62 },

      // Bar 7-8: F -> G7 -> C (A4 D5 B4 | C5...)
      ...buildChord(19, [41, 53, 57], 1.5, 0.24),
      { beat: 19, midi: 69, duration: 0.9, velocity: 0.68 },
      ...buildChord(20.5, [43, 53, 59], 1.5, 0.24),
      { beat: 20, midi: 74, duration: 0.9, velocity: 0.72 },
      { beat: 21, midi: 71, duration: 0.9, velocity: 0.68 },
      ...buildChord(22, [48, 52, 55, 60], 2, 0.26),
      { beat: 22, midi: 72, duration: 1.9, velocity: 0.72 },
    ],
  },
  {
    id: "winter-hearth-waltz",
    title: "Winter Hearth Waltz",
    subtitle: "Cozy Chords",
    timbre: "cozy-chords",
    bpm: 84,
    loopBeats: 24,
    labelColor: "#324752",
    accentColor: "#edd09a",
    sleeveColor: "#24353e",
    description: "Warm Tokyo-cafe jazz-waltz voicings for slow snowy evenings.",
    notes: [
      // Bar 1: Fmaj7
      ...buildChord(0, [41, 53, 57, 60, 64], 3, 0.28),
      { beat: 0, midi: 69, duration: 1.8, velocity: 0.64 },
      { beat: 2, midi: 67, duration: 0.9, velocity: 0.58 },

      // Bar 2: Em7
      ...buildChord(3, [40, 52, 55, 59, 62], 3, 0.26),
      { beat: 3, midi: 64, duration: 2.6, velocity: 0.62 },

      // Bar 3: Dm7
      ...buildChord(6, [50, 57, 60, 64], 3, 0.28),
      { beat: 6, midi: 65, duration: 1.4, velocity: 0.64 },
      { beat: 7.5, midi: 64, duration: 0.5, velocity: 0.56 },
      { beat: 8, midi: 62, duration: 0.9, velocity: 0.58 },

      // Bar 4: Cmaj7
      ...buildChord(9, [48, 55, 59, 64], 3, 0.28),
      { beat: 9, midi: 60, duration: 2.6, velocity: 0.62 },

      // Bar 5: Bbmaj7
      ...buildChord(12, [46, 53, 57, 62], 3, 0.28),
      { beat: 12, midi: 65, duration: 1.8, velocity: 0.64 },
      { beat: 14, midi: 69, duration: 0.9, velocity: 0.62 },

      // Bar 6: Am7
      ...buildChord(15, [45, 52, 55, 60], 3, 0.26),
      { beat: 15, midi: 67, duration: 1.8, velocity: 0.62 },
      { beat: 17, midi: 64, duration: 0.9, velocity: 0.58 },

      // Bar 7: Gm7 -> C9
      ...buildChord(18, [43, 53, 58, 62], 1.5, 0.26),
      { beat: 18, midi: 62, duration: 1.4, velocity: 0.6 },
      ...buildChord(19.5, [48, 55, 58, 62, 64], 1.5, 0.26),
      { beat: 19.5, midi: 64, duration: 1.4, velocity: 0.62 },

      // Bar 8: Fmaj7 resolve
      ...buildChord(21, [41, 53, 57, 60, 64], 3, 0.28),
      { beat: 21, midi: 65, duration: 2.7, velocity: 0.64 },
    ],
  },
];

export function getTrackById(id: string): TrackDefinition {
  return TRACKS.find((track) => track.id === id) ?? TRACKS[0];
}

export function needsBeatSync(track: TrackDefinition, local: number, shared: number, scheduled: number) {
  // The lookahead can already be in the next loop. A stalled tab can also miss a whole loop.
  const delta = local - shared;
  const drift = delta - Math.round(delta / track.loopBeats) * track.loopBeats;
  const secondsPerBeat = 60 / track.bpm;
  return Math.abs(drift) * secondsPerBeat > 0.12 || (local - scheduled) * secondsPerBeat > 1;
}

/**
 * Self-contained procedural Web Audio synthesizer for warm, gentle winter music.
 * Never auto-plays: callers must invoke start() only after an explicit user click.
 */
export class CozyVinylAudioEngine {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private filterNode: BiquadFilterNode | null = null;
  private timer: ReturnType<typeof setInterval> | null = null;
  private activeOscillators = new Set<OscillatorNode>();
  private currentTrack: TrackDefinition = TRACKS[0];
  private volume = 0;
  private isRunning = false;
  private loopStartTime = 0;
  private lastScheduledBeat = -0.001;

  /** Scale user slider (0..1) to a gentle, cozy ceiling so audio is never jarring. */
  private computeGain(): number {
    return this.volume * 0.24;
  }

  private ensureContext(): AudioContext | null {
    if (typeof window === "undefined") return null;
    if (this.ctx && this.ctx.state !== "closed") {
      return this.ctx;
    }
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext })
        .webkitAudioContext;
    if (!AudioCtx) return null;

    const ctx = new AudioCtx();
    const filter = ctx.createBiquadFilter();
    filter.type = "lowpass";
    filter.frequency.value = 2100;
    filter.Q.value = 0.7;

    const master = ctx.createGain();
    master.gain.value = this.computeGain();

    filter.connect(master);
    master.connect(ctx.destination);

    this.ctx = ctx;
    this.filterNode = filter;
    this.masterGain = master;
    return ctx;
  }

  public setVolume(nextVolume: number): void {
    this.volume = Math.max(0, Math.min(1, nextVolume));
    if (this.ctx && this.masterGain && this.ctx.state !== "closed") {
      const now = this.ctx.currentTime;
      this.masterGain.gain.cancelScheduledValues(now);
      this.masterGain.gain.setTargetAtTime(this.computeGain(), now, 0.04);
    }
  }

  public start(track: TrackDefinition, sharedBeat?: () => number): void {
    const ctx = this.ensureContext();
    if (!ctx) return;

    const trackChanged = this.currentTrack.id !== track.id;
    this.currentTrack = track;
    const align = () => {
      const beat = sharedBeat?.() ?? 0;
      this.loopStartTime = ctx.currentTime + (sharedBeat ? 0 : 0.06) - beat * 60 / track.bpm;
      // A late listener joins the next note, not a burst of all the missed notes.
      this.lastScheduledBeat = Math.max(beat, 0) - 0.001;
    };

    if (this.filterNode) {
      const cutoff =
        track.timbre === "music-box"
          ? 2600
          : track.timbre === "celesta"
            ? 2400
            : track.timbre === "lofi-rhodes"
              ? 1650
              : 1500;
      this.filterNode.frequency.setTargetAtTime(cutoff, ctx.currentTime, 0.05);
    }

    if (ctx.state === "suspended") {
      void ctx.resume().then(() => {
        if (this.isRunning && this.currentTrack === track && this.ctx === ctx && ctx.state === "running") {
          align();
          this.scheduleAhead();
        }
      }).catch(() => {
        // Permission can be denied, or the room left while resume is pending.
        if (this.ctx === ctx) this.dispose();
      });
    }

    if (this.isRunning && !trackChanged && !sharedBeat) {
      return;
    }

    this.stopActiveNodes();
    if (this.timer !== null) {
      clearInterval(this.timer);
      this.timer = null;
    }

    this.isRunning = true;
    align();

    this.scheduleAhead();
    this.timer = setInterval(() => {
      if (sharedBeat && ctx.state === "running") {
        const local = (ctx.currentTime - this.loopStartTime) * track.bpm / 60;
        if (needsBeatSync(track, local, sharedBeat(), this.lastScheduledBeat)) {
          this.stopActiveNodes();
          align();
        }
      }
      this.scheduleAhead();
    }, 100);
  }

  public stop(): void {
    this.isRunning = false;
    if (this.timer !== null) {
      clearInterval(this.timer);
      this.timer = null;
    }
    this.stopActiveNodes();
  }

  public dispose(): void {
    this.stop();
    if (this.ctx && this.ctx.state !== "closed") {
      void this.ctx.close();
    }
    this.ctx = null;
    this.filterNode = null;
    this.masterGain = null;
  }

  private stopActiveNodes(): void {
    if (!this.ctx || this.ctx.state === "closed") {
      this.activeOscillators.clear();
      return;
    }
    const now = this.ctx.currentTime;
    for (const osc of this.activeOscillators) {
      try {
        osc.stop(now + 0.02);
        osc.disconnect();
      } catch {
        // Ignore already-stopped oscillators
      }
    }
    this.activeOscillators.clear();
  }

  private scheduleAhead(): void {
    if (!this.isRunning || !this.ctx || !this.filterNode) return;
    if (this.ctx.state !== "running") return;

    const track = this.currentTrack;
    const secondsPerBeat = 60 / track.bpm;
    const lookaheadSeconds = 0.25;
    const now = this.ctx.currentTime;
    const windowEndBeat = (now + lookaheadSeconds - this.loopStartTime) / secondsPerBeat;

    // Advance loop base if we've wrapped around
    if (windowEndBeat >= track.loopBeats && this.lastScheduledBeat >= track.loopBeats - 0.001) {
      const completedLoops = Math.floor(
        (now - this.loopStartTime) / (track.loopBeats * secondsPerBeat),
      );
      const advance = Math.max(1, completedLoops);
      this.loopStartTime += advance * track.loopBeats * secondsPerBeat;
      this.lastScheduledBeat = -0.001;
    }

    const currentWindowEnd =
      (now + lookaheadSeconds - this.loopStartTime) / secondsPerBeat;

    for (const note of track.notes) {
      if (note.beat > this.lastScheduledBeat && note.beat <= currentWindowEnd) {
        const startTime = Math.max(0, this.loopStartTime + note.beat * secondsPerBeat);
        const durationSec = Math.max(0.08, note.duration * secondsPerBeat);
        this.triggerNote(note, startTime, durationSec, track.timbre);
      }
    }

    if (currentWindowEnd > this.lastScheduledBeat) {
      this.lastScheduledBeat = Math.min(currentWindowEnd, track.loopBeats);
    }
  }

  private triggerNote(
    note: TrackNote,
    startTime: number,
    durationSec: number,
    timbre: VoiceTimbre,
  ): void {
    if (!this.ctx || !this.filterNode) return;
    const ctx = this.ctx;
    const freq = midiToFreq(note.midi);

    const env = ctx.createGain();
    const peak = Math.max(0.001, note.velocity * (note.isChord ? 0.38 : 0.65));

    const attack =
      timbre === "music-box"
        ? 0.012
        : timbre === "celesta"
          ? 0.018
          : timbre === "lofi-rhodes"
            ? 0.025
            : 0.06;

    const release =
      timbre === "music-box"
        ? 0.42
        : timbre === "celesta"
          ? 0.35
          : timbre === "lofi-rhodes"
            ? 0.32
            : 0.55;

    const endTime = startTime + durationSec + release;

    env.gain.setValueAtTime(0.0001, startTime);
    env.gain.linearRampToValueAtTime(peak, startTime + attack);
    env.gain.exponentialRampToValueAtTime(
      Math.max(0.0001, peak * 0.42),
      startTime + Math.max(attack + 0.04, durationSec),
    );
    env.gain.exponentialRampToValueAtTime(0.0001, endTime);
    env.connect(this.filterNode);

    // Primary oscillator
    const osc1 = ctx.createOscillator();
    osc1.type = timbre === "cozy-chords" && note.isChord ? "triangle" : "sine";
    osc1.frequency.setValueAtTime(freq, startTime);
    osc1.connect(env);
    osc1.start(startTime);
    osc1.stop(endTime + 0.02);
    this.activeOscillators.add(osc1);
    osc1.onended = () => {
      this.activeOscillators.delete(osc1);
      osc1.disconnect();
      env.disconnect();
    };

    // Subtle harmonic overtone for warmth / bell shimmer
    const overtoneGain = ctx.createGain();
    const osc2 = ctx.createOscillator();
    if (timbre === "music-box" || timbre === "celesta") {
      osc2.type = "sine";
      osc2.frequency.setValueAtTime(freq * 2, startTime);
      overtoneGain.gain.setValueAtTime(0.0001, startTime);
      overtoneGain.gain.linearRampToValueAtTime(
        peak * (timbre === "music-box" ? 0.24 : 0.18),
        startTime + 0.01,
      );
      overtoneGain.gain.exponentialRampToValueAtTime(
        0.0001,
        startTime + Math.min(durationSec + 0.2, 0.55),
      );
    } else {
      // Gentle detuned triangle chorus for warm Rhodes / jazz-waltz body
      osc2.type = "triangle";
      osc2.frequency.setValueAtTime(freq, startTime);
      osc2.detune.setValueAtTime(note.isChord ? -4 : 3.5, startTime);
      overtoneGain.gain.setValueAtTime(0.0001, startTime);
      overtoneGain.gain.linearRampToValueAtTime(peak * 0.22, startTime + attack);
      overtoneGain.gain.exponentialRampToValueAtTime(0.0001, endTime);
    }

    osc2.connect(overtoneGain);
    overtoneGain.connect(this.filterNode);
    osc2.start(startTime);
    osc2.stop(endTime + 0.02);
    this.activeOscillators.add(osc2);
    osc2.onended = () => {
      this.activeOscillators.delete(osc2);
      osc2.disconnect();
      overtoneGain.disconnect();
    };
  }
}
