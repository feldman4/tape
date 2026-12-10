export type Control = 'C1' | 'C2' | 'C3' | 'C4' | 'C5' | 'ALT' | number;
export type InputEvent =
  | { type: 'button'; control: Control; down: boolean }
  | { type: 'encoder'; encoder: 'L' | 'R'; value: number }
  | { type: 'tilt'; axis: 'X' | 'Y'; value: number };

export class EncoderDeltas {
  private last: Record<'L' | 'R', number | null> = { L: null, R: null };

  update(encoder: 'L' | 'R', value: number): number | null {
    const previous = this.last[encoder];
    this.last[encoder] = value;
    if (previous === null) return null;
    const difference = value - previous;
    return difference > 64 ? difference - 128 : difference < -64 ? difference + 128 : difference;
  }

  reset() { this.last = { L: null, R: null }; }
}

const controls: Control[] = [
  'C1', 1, 2, 3, 4, 'C4',
  'C2', 5, 6, 7, 8, 'C5',
  'C3', 9, 10, 11, 12, 'ALT',
];

// These are manufacturer defaults, not hardware-verified identities.
export function decode(data: Uint8Array): InputEvent | null {
  if (data.length !== 3) return null;
  const [status, a, b] = data;
  if (a > 127 || b > 127) return null;
  if ((status === 0x90 || status === 0x80) && a >= 60 && a <= 77) {
    return { type: 'button', control: controls[a - 60], down: status === 0x90 && b !== 0 };
  }
  if (status === 0xb0 && a === 1) return { type: 'encoder', encoder: 'L', value: b };
  if (status === 0xb1 && a === 2) return { type: 'encoder', encoder: 'R', value: b };
  if (status === 0xb2 && a === 74) return { type: 'tilt', axis: 'X', value: b };
  if (status === 0xb3 && a === 75) return { type: 'tilt', axis: 'Y', value: b };
  return null;
}

export { controls };
