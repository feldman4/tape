type Point = { time: number; position: number };
type Recording = { duration: number; points: Point[] };
export type AutomationHistory = { recordings: [Recording | null, Recording | null]; current: 0 | 1 };
type Timer = ReturnType<typeof setTimeout>;
export type AutomationClock = { now(): number; set(callback: () => void, delay: number): Timer; clear(timer: Timer): void };

const clock: AutomationClock = {
  now: () => performance.now(),
  set: (callback, delay) => setTimeout(callback, delay),
  clear: timer => clearTimeout(timer),
};
const tapDuration = 300;

export function emptyAutomation(): AutomationHistory { return { recordings: [null, null], current: 0 }; }

export function validAutomation(value: unknown): value is AutomationHistory {
  if (typeof value !== 'object' || value === null || !('current' in value) ||
      (value.current !== 0 && value.current !== 1) || !('recordings' in value) ||
      !Array.isArray(value.recordings) || value.recordings.length !== 2) return false;
  return value.recordings.every((recording: unknown) => {
    if (recording === null) return true;
    if (typeof recording !== 'object' || !('duration' in recording) ||
        typeof recording.duration !== 'number' || !Number.isFinite(recording.duration) || recording.duration <= 0 ||
        !('points' in recording) || !Array.isArray(recording.points) || !recording.points.length) return false;
    const duration = recording.duration;
    let previous = -1;
    return recording.points.every((point: unknown, index: number) => {
      if (typeof point !== 'object' || point === null || !('time' in point) ||
          typeof point.time !== 'number' || !Number.isFinite(point.time) ||
          point.time <= previous || point.time >= duration ||
          (index === 0 && point.time !== 0) || !('position' in point) ||
          typeof point.position !== 'number' || !Number.isInteger(point.position) ||
          point.position < 0 || point.position > 127) return false;
      previous = point.time;
      return true;
    });
  });
}

export class Automation {
  private draft: { start: number; points: Point[]; wasPlaying: boolean; moved: boolean } | null = null;
  private timer: Timer | null = null;
  private started = 0;
  private lastPoint = -1;
  private lastCycle = -1;
  readonly history: AutomationHistory;
  private readonly apply: (position: number) => void;
  private readonly save: (history: AutomationHistory) => void;
  private readonly notify: (message: string) => void;
  private readonly changed: () => void;
  private readonly timerClock: AutomationClock;
  playing = false;
  get recording() { return this.draft !== null; }
  get hasRecording() { return this.history.recordings[this.history.current] !== null; }

  constructor(
    history: AutomationHistory,
    apply: (position: number) => void,
    save: (history: AutomationHistory) => void,
    notify: (message: string) => void,
    changed: () => void,
    timerClock: AutomationClock = clock,
  ) {
    this.history = history; this.apply = apply; this.save = save;
    this.notify = notify; this.changed = changed; this.timerClock = timerClock;
  }

  begin(position: number) {
    if (this.draft) return;
    const wasPlaying = this.playing;
    this.stop();
    this.draft = { start: this.timerClock.now(), points: [{ time: 0, position }], wasPlaying, moved: false };
    this.changed();
  }

  move(position: number) {
    if (this.playing) {
      this.stop();
      this.notify('Crossfader automation stopped by manual movement.');
      this.changed();
    }
    if (!this.draft) return;
    const points = this.draft.points;
    const time = Math.max(0, this.timerClock.now() - this.draft.start);
    if (points.at(-1)?.position === position) return;
    this.draft.moved = true;
    if (time <= points[points.length - 1].time) points[points.length - 1].position = position;
    else points.push({ time, position });
  }

  end() {
    const draft = this.draft;
    if (!draft) return;
    this.draft = null;
    const elapsed = Math.max(0, this.timerClock.now() - draft.start);
    if (elapsed < tapDuration && !draft.moved) {
      this.history.current = this.history.current === 0 ? 1 : 0;
      this.save(this.history);
      this.notify(this.hasRecording ? 'Automation history selected.' : 'No automation at this history position.');
      if (draft.wasPlaying && this.hasRecording) this.start();
    } else {
      const duration = Math.max(elapsed, draft.points[draft.points.length - 1].time + 1);
      this.history.recordings = [this.history.recordings[this.history.current], { duration, points: draft.points }];
      this.history.current = 1;
      this.save(this.history);
      this.notify('Crossfader automation recorded.');
    }
    this.changed();
  }

  toggle() {
    if (this.draft) { this.notify('Release record before toggling automation.'); return; }
    if (this.playing) {
      this.stop();
      this.notify('Crossfader automation stopped.');
    } else if (!this.hasRecording) {
      this.notify('No crossfader automation recorded.');
    } else {
      this.start();
      this.notify('Crossfader automation playing.');
    }
    this.changed();
  }

  private start() {
    this.playing = true;
    this.started = this.timerClock.now();
    this.lastPoint = -1;
    this.lastCycle = -1;
    this.tick();
  }

  private tick() {
    const recording = this.history.recordings[this.history.current];
    if (!this.playing || !recording) return;
    const elapsed = Math.max(0, this.timerClock.now() - this.started);
    const cycle = Math.floor(elapsed / recording.duration);
    const time = elapsed % recording.duration;
    let index = 0;
    while (index + 1 < recording.points.length && recording.points[index + 1].time <= time) index++;
    if (cycle !== this.lastCycle || index !== this.lastPoint) {
      this.lastCycle = cycle;
      this.lastPoint = index;
      this.apply(recording.points[index].position);
    }
    if (recording.points.length === 1) return;
    const next = recording.points[index + 1]?.time ?? recording.duration;
    this.timer = this.timerClock.set(() => { this.timer = null; this.tick(); }, Math.max(1, next - time));
  }

  stop() {
    if (this.timer !== null) this.timerClock.clear(this.timer);
    this.timer = null;
    this.playing = false;
  }

  cancel() { this.draft = null; this.stop(); this.changed(); }
}
