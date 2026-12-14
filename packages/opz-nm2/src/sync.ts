import { OpzState } from './opz-state.ts';

type Timer = ReturnType<typeof setTimeout>;
export type SyncClock = {
  set(callback: () => void, delay: number): Timer;
  clear(timer: Timer): void;
  now(): number;
};
const clock: SyncClock = {
  set: (callback, delay) => setTimeout(callback, delay),
  clear: timer => clearTimeout(timer),
  now: () => performance.now(),
};
const values = () => Array.from({ length: 16 }, () => Array<number | null>(16).fill(null));
export const syncCompleteMessage = 'Sync commands sent.';

export class OpzSync {
  readonly state = new OpzState();
  readonly observed = this.state.observed;
  readonly lastSent = values();
  pattern: number | null = null;
  private timer: Timer | null = null;
  private timeout: Timer | null = null;
  private expected: number | null = null;
  private running = false;
  get isRunning() { return this.running; }
  get observedCount() { return this.state.observedCount; }
  private readonly send: (bytes: number[]) => boolean;
  private readonly notify: (message: string) => void;
  private readonly timerClock: SyncClock;

  constructor(
    send: (bytes: number[]) => boolean,
    notify: (message: string) => void,
    timerClock: SyncClock = clock,
  ) {
    this.send = send;
    this.notify = notify;
    this.timerClock = timerClock;
  }

  receive(data: Uint8Array) {
    const [status, a] = data;
    if (data.length === 2 && status >= 0xc0 && status <= 0xc9 && a <= 15) {
      const pattern = (status & 15) * 16 + a;
      if (this.running && pattern !== this.expected) {
        this.cancel('OP-Z sync cancelled: unexpected pattern change. Check the OP-Z pattern manually.');
      }
      this.pattern = pattern;
    }
    this.state.receive(data);
  }

  recordSent(channel: number, cc: number, value: number) {
    if (channel >= 1 && channel <= 16 && cc >= 1 && cc <= 16) {
      this.lastSent[channel - 1][cc - 1] = value;
      this.state.recordSent(channel, cc, value);
    }
  }

  start() {
    if (this.running) { this.notify('OP-Z sync is already in progress.'); return; }
    if (this.pattern === null || this.pattern === 159) {
      this.notify('Select a working OP-Z pattern and enable its program-change feedback before syncing.');
      return;
    }
    const previous = this.pattern;
    this.pattern = null;
    this.state.markStale();
    this.running = true;
    this.expected = 159;
    const deadline = this.timerClock.now() + 3000;
    const timedOut = () => {
      if (this.timerClock.now() < deadline) return false;
      this.invalidate();
      this.cancel('OP-Z sync timed out; parameter state is unknown. Check the OP-Z pattern manually.');
      return true;
    };
    if (!this.send([0xc9, 15])) {
      this.running = false;
      this.expected = null;
      this.notify('OP-Z sync failed: could not send the calibration pattern selection. Check the working pattern.');
      return;
    }
    if (!this.running) return;
    if (timedOut()) return;
    this.timeout = this.timerClock.set(() => {
      this.timeout = null;
      this.invalidate();
      this.cancel('OP-Z sync timed out; parameter state is unknown. Check the OP-Z pattern manually.');
    }, deadline - this.timerClock.now());
    this.notify('Sync started. Calibration pattern selection is not confirmed.');
    this.timer = this.timerClock.set(() => {
      this.timer = null;
      for (let channel = 0; channel < 16; channel++) {
        for (let cc = 1; cc <= 16; cc++) {
          if (timedOut()) return;
          if (!this.send([0xb0 + channel, cc, 1])) {
            this.invalidate();
            this.cancel('OP-Z sync failed during calibration; parameter state is unknown.');
            return;
          }
          if (!this.running) return;
          this.lastSent[channel][cc - 1] = 1;
        }
      }
      this.timer = this.timerClock.set(() => {
        this.timer = null;
        if (timedOut()) return;
        this.expected = previous;
        this.pattern = null;
        this.state.markStale();
        if (!this.send([0xc0 + Math.floor(previous / 16), previous % 16])) {
          this.cancel('OP-Z sync failed to return to the working pattern. Select it manually.');
          return;
        }
        if (!this.running) return;
        if (this.timeout !== null) this.timerClock.clear(this.timeout);
        this.timeout = null;
        this.running = false;
        this.expected = null;
        this.notify(syncCompleteMessage);
      }, 300);
    }, 300);
  }

  cancel(message = 'OP-Z sync cancelled. Check the OP-Z pattern manually.') {
    if (!this.running) return;
    if (this.timer !== null) this.timerClock.clear(this.timer);
    if (this.timeout !== null) this.timerClock.clear(this.timeout);
    this.timer = null;
    this.timeout = null;
    this.expected = null;
    this.running = false;
    this.pattern = null;
    this.notify(message);
  }

  disconnect() {
    this.cancel();
    this.pattern = null;
    this.invalidate();
  }

  private invalidate() {
    this.state.clear();
    for (const row of this.lastSent) row.fill(null);
  }

}

