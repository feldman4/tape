const TEMPO_SMOOTHING_WINDOW = 24;
const MIN_BPM_STABLE_CLOCKS = 48;
const CLOCK_STALE_FALLBACK_MS = 1000;
const CLOCK_STALE_MULTIPLIER = 4;

export class TempoDetector {
  private times: number[] = [];
  private clocksSinceStart = 0;

  clock(timeStamp: number): number | null {
    this.times.push(timeStamp);
    if (this.times.length > TEMPO_SMOOTHING_WINDOW + 1) this.times.shift();
    this.clocksSinceStart++;
    const interval = this.interval();
    return this.clocksSinceStart >= MIN_BPM_STABLE_CLOCKS && interval !== null
      ? Math.round(60000 / (interval * 24)) : null;
  }

  interval(): number | null {
    if (this.times.length < 2) return null;
    return (this.times[this.times.length - 1]! - this.times[0]!) / (this.times.length - 1);
  }

  expire(now: number): boolean {
    const last = this.times[this.times.length - 1];
    if (last === undefined) return false;
    const staleAfter = Math.max(CLOCK_STALE_FALLBACK_MS, (this.interval() ?? CLOCK_STALE_FALLBACK_MS) * CLOCK_STALE_MULTIPLIER);
    if (now - last <= staleAfter) return false;
    this.times = [];
    return true;
  }

  reset(): void {
    this.times = [];
    this.clocksSinceStart = 0;
  }
}
