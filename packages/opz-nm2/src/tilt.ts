import type { FilterMap } from './mixer';

export type AxisCalibration = { min: number; center: number; max: number; reverse: boolean };
export type TiltCalibration = { X: AxisCalibration; Y: AxisCalibration };
type Send = (bytes: number[]) => boolean;
type Timer = ReturnType<typeof setTimeout>;
export type TiltClock = { set(callback: () => void, delay: number): Timer; clear(timer: Timer): void };
const clock: TiltClock = { set: (callback, delay) => setTimeout(callback, delay), clear: timer => clearTimeout(timer) };
const tracks = [1, 2, 3, 4, 5, 6, 7, 8, 13, 14, 15, 16];
const key = (channel: number, cc: number) => `${channel}:${cc}`;

export function defaultCalibration(): TiltCalibration {
  return { X: { min: 0, center: 50, max: 120, reverse: false }, Y: { min: 0, center: 50, max: 120, reverse: false } };
}
export function validCalibration(value: unknown): value is TiltCalibration {
  if (typeof value !== 'object' || value === null) return false;
  const all = value as Record<string, unknown>;
  return [all.X, all.Y].every(axis => {
    if (typeof axis !== 'object' || axis === null) return false;
    const item = axis as Record<string, unknown>;
    const { min, center, max, reverse } = item;
    return typeof min === 'number' && typeof center === 'number' && typeof max === 'number' &&
      [min, center, max].every(n => Number.isInteger(n) && n >= 0 && n <= 127) &&
      min < center && center < max && typeof reverse === 'boolean';
  });
}
export function normalizeTilt(value: number, axis: AxisCalibration): number {
  const bounded = Math.max(axis.min, Math.min(axis.max, value));
  const distance = bounded - axis.center;
  if (Math.abs(distance) <= 5) return 0;
  const range = distance < 0 ? axis.center - axis.min : axis.max - axis.center;
  return Math.sign(distance) * (Math.abs(distance) - 5) / (range - 5) * (axis.reverse ? -1 : 1);
}

export class Tilt {
  enabled = false;
  readonly velocity = { X: 0, Y: 0 };
  private readonly base = new Map<string, number>();
  private readonly offsets = new Map<string, number>();
  private readonly applied = new Map<string, { base: number; value: number; send: Send }>();
  private readonly warned = new Set<string>();
  private held: number[] = [];
  private timer: Timer | null = null;
  private readonly sender: () => Send | null;
  private readonly opzSender: () => Send | null;
  private readonly filters: () => FilterMap;
  private readonly notify: (message: string) => void;
  private readonly changed: () => void;
  private readonly timerClock: TiltClock;
  get hasPending() { return this.applied.size > 0; }

  constructor(sender: () => Send | null, opzSender: () => Send | null, filters: () => FilterMap, notify: (message: string) => void,
    changed: () => void, timerClock: TiltClock = clock) {
    this.sender = sender; this.opzSender = opzSender; this.filters = filters; this.notify = notify; this.changed = changed; this.timerClock = timerClock;
  }
  input(axis: 'X' | 'Y', value: number, calibration: TiltCalibration) {
    this.velocity[axis] = normalizeTilt(value, calibration[axis]);
    if (!this.velocity.X && !this.velocity.Y) this.stop(); else this.schedule();
  }
  context(buttons: number[], enabled: boolean) {
    this.held = buttons;
    this.enabled = enabled;
    if (!enabled) { this.velocity.X = 0; this.velocity.Y = 0; }
    if (!enabled || !buttons.length || (!this.velocity.X && !this.velocity.Y)) this.stop();
    else this.schedule();
  }
  observe(data: Uint8Array): boolean {
    const [status, cc, value] = data;
    if (data.length === 2 && status >= 0xc0 && status <= 0xcf && cc <= 127) {
      if (this.applied.size) this.notify('OP-Z pattern changed; tilt offsets were discarded without restoring the previous pattern.');
      this.base.clear(); this.offsets.clear(); this.applied.clear(); this.warned.clear();
      return false;
    }
    if (data.length !== 3 || status < 0xb0 || status > 0xbf || cc < 1 || cc > 16 || value > 127) return false;
    const channel = (status & 15) + 1;
    const id = key(channel, cc);
    this.base.set(id, value);
    this.warned.delete(id);
    const active = this.applied.get(id);
    if (active) active.base = value;
    if (this.offsets.has(id)) {
      this.sendValue(channel, cc, value, this.offsets.get(id) ?? 0, true);
      return true;
    }
    return false;
  }
  setBase(channel: number, cc: number, value: number): boolean {
    const id = key(channel, cc);
    const send = this.opzSender();
    if (!send) { this.warn(id, 'Select a connected OP-Z output before adjusting the parameter.'); return false; }
    if (!send([0xb0 + channel - 1, cc, value])) { this.warn(id, `Could not send parameter ${id} to OP-Z.`); return false; }
    this.base.set(id, value);
    this.warned.delete(id);
    return true;
  }
  adjustRelative(channel: number, cc: number, delta: number): boolean {
    const id = key(channel, cc);
    const send = this.opzSender();
    if (!send) { this.warn(id, 'Select a connected OP-Z output before adjusting the mixer.'); return false; }
    const step = Math.sign(delta);
    for (let remaining = Math.abs(delta); remaining > 0; remaining--) {
      if (!send([0xb0 + channel - 1, cc + 31, step > 0 ? 1 : 127])) {
        this.warn(id, `Could not send relative mixer parameter ${id}.`);
        return false;
      }
      const base = this.base.get(id);
      if (base === undefined) continue;
      const nextBase = Math.max(0, Math.min(127, base + step));
      this.base.set(id, nextBase);
      const active = this.applied.get(id);
      if (active) active.base = nextBase;
    }
    this.warned.delete(id);
    return true;
  }
  baseValue(channel: number, cc: number): number | undefined { return this.base.get(key(channel, cc)); }
  rememberBase(channel: number, cc: number, value: number) {
    if (cc >= 1 && cc <= 16) this.base.set(key(channel, cc), value);
  }
  output(channel: number, cc: number): number | null { return this.applied.get(key(channel, cc))?.value ?? null; }
  private sendValue(channel: number, cc: number, base: number, offset: number, force = false): boolean {
    const id = key(channel, cc);
    const bounded = Math.max(-base, Math.min(127 - base, offset));
    const value = Math.max(0, Math.min(127, Math.round(base + bounded)));
    const previous = this.applied.get(id);
    const send = previous?.send ?? this.sender();
    if (!send) { this.warn(id, 'Select a connected IAC output before using tilt.'); return false; }
    if ((force || !previous || previous.value !== value || previous.base !== base) && !send([0xb0 + channel - 1, cc, value])) {
      this.warn(id, `Could not send tilt parameter ${id} to IAC.`);
      return false;
    }
    this.warned.delete(id);
    this.base.set(id, base);
    if (bounded) this.offsets.set(id, bounded); else this.offsets.delete(id);
    if (value !== base) this.applied.set(id, { base, value, send }); else this.applied.delete(id);
    return true;
  }
  private warn(id: string, message: string) {
    if (!this.warned.has(id)) { this.warned.add(id); this.notify(message); }
  }
  private step() {
    for (const button of this.held) {
      const channel = tracks[button - 1];
      const filter = this.filters()[button - 1];
      const motions: [number | null, number][] = [
        [16, this.velocity.Y],
        [this.velocity.X < 0 ? filter.lpf : filter.hpf, this.velocity.X],
      ];
      for (const [cc, velocity] of motions) {
        if (!velocity) continue;
        if (cc === null) { this.warn(`${channel}:filter`, `Assign filter CCs for track ${channel} before using X tilt.`); continue; }
        const id = key(channel, cc);
        const base = this.base.get(id);
        if (base === undefined) { this.warn(id, `Observe OP-Z parameter ${id} before using tilt.`); continue; }
        this.sendValue(channel, cc, base, (this.offsets.get(id) ?? 0) + velocity * 3.2);
      }
    }
    this.changed();
  }
  private schedule() {
    if (this.timer !== null || !this.enabled || !this.held.length || (!this.velocity.X && !this.velocity.Y)) return;
    this.timer = this.timerClock.set(() => {
      this.timer = null;
      this.step();
      this.schedule();
    }, 50);
  }
  stop() { if (this.timer !== null) this.timerClock.clear(this.timer); this.timer = null; }
  reset(channel?: number): boolean {
    let success = true;
    for (const [id, active] of this.applied) {
      const [ch, cc] = id.split(':').map(Number);
      if (channel !== undefined && ch !== channel) continue;
      if (!active.send([0xb0 + ch - 1, cc, active.base])) {
        this.notify(`Could not restore tilt parameter ${id}. Check the IAC output and retry release.`);
        success = false;
      } else {
        this.applied.delete(id);
        this.offsets.delete(id);
      }
    }
    for (const id of this.offsets.keys()) {
      if (!this.applied.has(id) && (channel === undefined || Number(id.split(':')[0]) === channel)) this.offsets.delete(id);
    }
    return success;
  }
  invalidate() { this.base.clear(); this.warned.clear(); }
}
