import type { OpzState } from './opz-state';

export type FxPad = { channel: number; cc: number | null; value: number };
export type FxKits = FxPad[][];
type Send = (bytes: number[]) => boolean;

export function emptyFxKits(): FxKits {
  return Array.from({ length: 12 }, () => Array.from({ length: 12 }, () => ({ channel: 1, cc: null, value: 64 })));
}

export function validFxKits(value: unknown): value is FxKits {
  const integer = (n: unknown, min: number, max: number) =>
    typeof n === 'number' && Number.isInteger(n) && n >= min && n <= max;
  return Array.isArray(value) && value.length === 12 && value.every(kit =>
    Array.isArray(kit) && kit.length === 12 && kit.every((pad: unknown) => {
      if (typeof pad !== 'object' || pad === null) return false;
      const item = pad as Record<string, unknown>;
      return integer(item.channel, 1, 16) && (item.cc === null || integer(item.cc, 1, 127)) &&
        integer(item.value, 0, 127);
    }));
}

export class Fx {
  kit = 0;
  private readonly temporary = new Map<number, { channel: number; cc: number; base: number; value: number; send: Send }>();
  private readonly notify: (message: string) => void;
  get hasPending() { return this.temporary.size > 0; }

  private readonly state: OpzState;
  constructor(notify: (message: string) => void, state: OpzState) { this.notify = notify; this.state = state; }
  current(button: number, pad: FxPad, encoder: 'L' | 'R'): number | undefined {
    if (pad.cc === null) return undefined;
    const active = this.temporary.get(button);
    if (active && active.channel === pad.channel && active.cc === pad.cc) return encoder === 'L' ? active.base : active.value;
    return this.state.estimatedValue(pad.channel, pad.cc) ?? (encoder === 'L' ? pad.value : undefined);
  }

  observe(data: Uint8Array) {
    const [status, a] = data;
    if (data.length === 2 && status >= 0xc0 && status <= 0xcf && a <= 127) {
      if (this.temporary.size) {
        this.temporary.clear();
        this.notify('OP-Z pattern changed; temporary FX were discarded without restoring the previous pattern.');
      }
    }
  }

  adjust(button: number, pad: FxPad, encoder: 'L' | 'R', value: number, send: Send | null): boolean {
    if (pad.cc === null) { this.notify(`FX kit ${this.kit + 1}, button ${button} has no CC assigned.`); return false; }
    if (!send) { this.notify('Select a connected OP-Z output before adjusting FX.'); return false; }
    const cc = pad.cc;
    const active = this.temporary.get(button);
    if (active && (active.channel !== pad.channel || active.cc !== cc)) {
      this.notify('Release the previous temporary FX value before changing its assignment.');
      return false;
    }
    if ([...this.temporary.entries()].some(([other, entry]) =>
      other !== button && entry.channel === pad.channel && entry.cc === cc)) {
      this.notify('That FX parameter is already temporarily controlled by another button.');
      return false;
    }
    if (encoder === 'L' && active) {
      active.base = value;
      return true;
    }
    const base = active?.base ?? this.state.estimatedValue(pad.channel, cc);
    if (encoder === 'R' && base === undefined) {
      this.notify('Move the OP-Z parameter or use L first so its restoration value is known.');
      return false;
    }
    if (!send([0xb0 + pad.channel - 1, cc, value])) {
      this.notify('Could not send FX value.');
      return false;
    }
    this.state.recordSent(pad.channel, cc, value);
    if (encoder === 'R' && active) active.value = value;
    else if (encoder === 'R' && base !== undefined) this.temporary.set(button, { channel: pad.channel, cc, base, value, send });
    return true;
  }

  release(button: number): boolean {
    const active = this.temporary.get(button);
    if (!active) return true;
    if (!active.send([0xb0 + active.channel - 1, active.cc, active.base])) {
      this.notify('Could not restore a temporary FX value. Check the OP-Z and use Release notes, FX, scenes and tilt.');
      return false;
    }
    this.state.recordSent(active.channel, active.cc, active.base);
    this.temporary.delete(button);
    return true;
  }

  releaseAll(): boolean {
    let success = true;
    for (const button of this.temporary.keys()) if (!this.release(button)) success = false;
    return success;
  }

}
