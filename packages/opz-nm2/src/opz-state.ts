const values = () => Array.from({ length: 16 }, () => Array<number | null>(127).fill(null));

export class OpzState {
  readonly observed = values();
  private readonly known = values();
  private readonly fresh = Array.from({ length: 16 }, () => Array<boolean>(127).fill(false));
  private readonly confirmed = Array.from({ length: 16 }, () => Array<boolean>(127).fill(false));
  private readonly available = Array.from({ length: 16 }, () => Array<boolean>(127).fill(false));

  receive(data: Uint8Array) {
    const [status, cc, value] = data;
    if (data.length === 2 && status >= 0xc0 && status <= 0xcf && cc <= 127) {
      this.markStale();
    } else if (data.length === 3 && status >= 0xb0 && status <= 0xbf &&
        cc >= 1 && cc <= 127 && value <= 127) {
      const channel = status & 15;
      this.observed[channel][cc - 1] = value;
      this.known[channel][cc - 1] = value;
      this.fresh[channel][cc - 1] = true;
      this.confirmed[channel][cc - 1] = true;
      this.available[channel][cc - 1] = true;
    }
  }

  value(channel: number, cc: number): number | undefined {
    return this.observed[channel - 1]?.[cc - 1] == null ? undefined : this.known[channel - 1]?.[cc - 1] ?? undefined;
  }

  estimatedValue(channel: number, cc: number): number | undefined {
    return this.available[channel - 1]?.[cc - 1] ? this.known[channel - 1]?.[cc - 1] ?? undefined : undefined;
  }
  isFresh(channel: number, cc: number): boolean {
    return this.fresh[channel - 1]?.[cc - 1] ?? false;
  }

  isLearnable(channel: number, cc: number): boolean {
    return this.isFresh(channel, cc) && (this.confirmed[channel - 1]?.[cc - 1] ?? false);
  }

  isUnconfirmed(channel: number, cc: number): boolean {
    return (this.available[channel - 1]?.[cc - 1] ?? false) &&
      !(this.confirmed[channel - 1]?.[cc - 1] ?? false);
  }

  recordSent(channel: number, cc: number, value: number) {
    if (channel < 1 || channel > 16 || cc < 1 || cc > 127) return;
    this.known[channel - 1][cc - 1] = value;
    this.confirmed[channel - 1][cc - 1] = false;
    this.available[channel - 1][cc - 1] = true;
  }

  learnableValues(): Map<string, number> {
    const result = new Map<string, number>();
    for (let channel = 1; channel <= 16; channel++) {
      for (let cc = 1; cc <= 16; cc++) {
        const value = this.observed[channel - 1][cc - 1];
        if (value !== null && this.isLearnable(channel, cc)) result.set(`${channel}:${cc}`, value);
      }
    }
    return result;
  }

  get observedCount() {
    return this.fresh.reduce((count, row) => count + row.slice(0, 16).filter(Boolean).length, 0);
  }

  markStale() {
    for (const row of this.fresh) row.fill(false);
    for (const row of this.confirmed) row.fill(false);
    for (const row of this.available) row.fill(false);
    for (const row of this.observed) row.fill(null, 16);
    for (const row of this.known) row.fill(null, 16);
  }

  clear() {
    for (const row of this.observed) row.fill(null);
    for (const row of this.known) row.fill(null);
    this.markStale();
  }
}
