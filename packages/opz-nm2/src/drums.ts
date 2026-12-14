export type DrumPad = { note: number | null; channel: number; velocity: number; duration: number };
export type Kits = DrumPad[][];
type Send = (bytes: number[]) => boolean;
export type DrumTarget = { name: string; send: Send | null };

export const minDrumDuration = 2;
export const maxDrumDuration = 1000;

export function adjustDuration(duration: number, delta: number): number {
  let value = Math.max(minDrumDuration, Math.min(maxDrumDuration, duration));
  const direction = Math.sign(delta);
  for (let remaining = Math.abs(delta); remaining > 0; remaining--) {
    const step = Math.max(1, Math.round(Math.sqrt(value) / 2));
    value = Math.max(minDrumDuration, Math.min(maxDrumDuration, value + direction * step));
  }
  return value;
}

export function emptyKits(): Kits {
  return Array.from({ length: 12 }, () => Array.from({ length: 12 }, () =>
    ({ note: null, channel: 1, velocity: 100, duration: 250 })));
}

// Preserve durations saved by earlier versions until the user changes them.
export function validKits(value: unknown): value is Kits {
  const integer = (n: unknown, min: number, max: number) =>
    typeof n === 'number' && Number.isInteger(n) && n >= min && n <= max;
  return Array.isArray(value) && value.length === 12 && value.every(kit =>
    Array.isArray(kit) && kit.length === 12 && kit.every((pad: unknown) => {
      if (typeof pad !== 'object' || pad === null) return false;
      const item = pad as Record<string, unknown>;
      return (item.note === null || integer(item.note, 0, 127)) &&
        integer(item.channel, 1, 16) && integer(item.velocity, 1, 127) &&
        integer(item.duration, 1, 10000);
    }));
}

export class Drums {
  kit = 0;
  private readonly playing = new Map<number, { channel: number; note: number; targets: DrumTarget[]; timer: ReturnType<typeof setTimeout> | null }>();

  constructor(private readonly notify: (message: string) => void, private readonly noteKind = 'drum') {}

  isPlaying(button: number) { return this.playing.has(button); }

  trigger(button: number, pad: DrumPad, targets: DrumTarget[], hold = false): boolean {
    if (this.playing.has(button)) { this.notify(`Release the previous ${this.noteKind} note before retriggering it.`); return false; }
    if (pad.note === null) { this.notify(`Kit ${this.kit + 1}, button ${button} has no note assigned.`); return false; }
    if ([...this.playing.values()].some(active => active.channel === pad.channel && active.note === pad.note)) {
      this.notify(`That ${this.noteKind} note is already held by another button.`);
      return false;
    }
    const sent: DrumTarget[] = [];
    const failed: string[] = [];
    for (const target of targets) {
      if (target.send?.([0x90 + pad.channel - 1, pad.note, pad.velocity])) sent.push(target);
      else failed.push(target.name);
    }
    if (failed.length) this.notify(`Could not send ${this.noteKind} note-on to ${failed.join(' and ')}. Check the output selection.`);
    if (!sent.length) return false;
    const active = { channel: pad.channel, note: pad.note, targets: sent, timer: null as ReturnType<typeof setTimeout> | null };
    this.playing.set(button, active);
    if (!hold) active.timer = setTimeout(() => this.release(button), pad.duration);
    return true;
  }

  release(button: number): boolean {
    const active = this.playing.get(button);
    if (!active) return true;
    if (active.timer !== null) clearTimeout(active.timer);
    active.timer = null;
    active.targets = active.targets.filter(target => !target.send?.([0x80 + active.channel - 1, active.note, 0]));
    if (active.targets.length) {
      this.notify(`Could not release a ${this.noteKind} note on ${active.targets.map(target => target.name).join(' and ')}. Reconnect its output and use Release notes.`);
      return false;
    }
    this.playing.delete(button);
    return true;
  }

  releaseAll() {
    for (const button of this.playing.keys()) this.release(button);
  }
}
