import type { DrumPad, Drums } from './drums';

type Send = (bytes: number[]) => boolean;
type Timer = ReturnType<typeof setTimeout>;
export type RepeatClock = { set(callback: () => void, delay: number): Timer; clear(timer: Timer): void; now(): number };
const clock: RepeatClock = { set: (callback, delay) => setTimeout(callback, delay), clear: timer => clearTimeout(timer), now: () => performance.now() };
const rates = [
  { label: '1/4', clocks: 24 }, { label: '1/4T', clocks: 16 },
  { label: '1/8', clocks: 12 }, { label: '1/8T', clocks: 8 },
  { label: '1/16', clocks: 6 }, { label: '1/16T', clocks: 4 },
  { label: '1/32', clocks: 3 }, { label: '1/32T', clocks: 2 },
];

export class Repeat {
  groove = 0;
  private speedValue = 42;
  private grooveValue = 0;
  private readonly active = new Map<number, { latched: boolean; timer: Timer | null }>();
  private readonly drums: Drums;
  private readonly pad: (button: number) => DrumPad;
  private readonly sender: () => Send | null;
  private readonly timerClock: RepeatClock;
  private readonly changed: () => void;

  constructor(drums: Drums, pad: (button: number) => DrumPad, sender: () => Send | null,
    timerClock: RepeatClock = clock, changed: () => void = () => {}) {
    this.drums = drums;
    this.pad = pad;
    this.sender = sender;
    this.timerClock = timerClock;
    this.changed = changed;
  }

  private get rate() { return rates[Math.min(rates.length - 1, Math.floor(this.speedValue * rates.length / 128))]; }
  get subdivision() { return this.rate.label; }
  setSpeed(value: number) { this.speedValue = value; }
  setGroove(value: number) { this.grooveValue = value; this.groove = value / 127 * 0.45; }
  adjustSpeed(delta: number) { this.setSpeed(Math.max(0, Math.min(127, this.speedValue + delta))); }
  adjustGroove(delta: number) { this.setGroove(Math.max(0, Math.min(127, this.grooveValue + delta))); }
  get hasActive() { return this.active.size > 0; }
  isLatched(button: number) { return this.active.get(button)?.latched ?? false; }
  isActive(button: number) { return this.active.has(button); }

  start(button: number, latched: boolean) {
    if (!this.active.has(button)) {
      this.active.set(button, { latched, timer: null });
      this.changed();
    }
  }

  pulse(position: number, bpm: number, timeStamp: number) {
    const rate = this.rate;
    if (position % rate.clocks !== 0 || !Number.isFinite(bpm) || bpm <= 0) return;
    const swing = Math.floor(position / rate.clocks) % 2 ? 60000 / bpm * rate.clocks / 24 * this.groove : 0;
    for (const [button, state] of this.active) {
      if (state.timer !== null) this.timerClock.clear(state.timer);
      state.timer = null;
      const play = () => {
        state.timer = null;
        if (!this.drums.release(button) || !this.drums.trigger(button, this.pad(button), this.sender())) {
          this.active.delete(button);
          this.changed();
        }
      };
      const delay = Math.max(0, timeStamp + swing - this.timerClock.now());
      if (delay > 0) state.timer = this.timerClock.set(play, delay);
      else play();
    }
  }

  stop(button: number) {
    const state = this.active.get(button);
    if (!state) return;
    if (state.timer !== null) this.timerClock.clear(state.timer);
    this.active.delete(button);
    this.drums.release(button);
    this.changed();
  }

  stopMomentary() {
    for (const [button, state] of this.active) if (!state.latched) this.stop(button);
  }

  stopAll() { for (const button of this.active.keys()) this.stop(button); }
}
