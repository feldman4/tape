import type { OpzState } from './opz-state';

export type Offset = { channel: number; cc: number; offset: number };
export type SceneProject = { scenes: Offset[][]; assignments: Record<'L' | 'R', number | null>; position: number };
type Send = (bytes: number[]) => boolean;
type PatternCapture = {
  baseline: string;
  start: number;
  returned: number | null;
  baselineValues: Map<string, number>;
  sceneValues: Map<string, number>;
};
const captureClearWindow = 2000;

export function emptyScenes(): SceneProject {
  return { scenes: Array.from({ length: 8 }, () => []), assignments: { L: null, R: null }, position: 64 };
}
export function renumberScenes(project: SceneProject): SceneProject {
  const renumber = (scene: number | null) => scene === null || scene <= 2 ? null : scene - 2;
  return {
    scenes: project.scenes.slice(2),
    assignments: { L: renumber(project.assignments.L), R: renumber(project.assignments.R) },
    position: project.position,
  };
}
export function removeExtraScenes(project: SceneProject): SceneProject {
  const retain = (scene: number | null) => scene !== null && scene <= 8 ? scene : null;
  return {
    scenes: project.scenes.slice(0, 8),
    assignments: { L: retain(project.assignments.L), R: retain(project.assignments.R) },
    position: project.position,
  };
}
export function validScenes(value: unknown, count = 8): value is SceneProject {
  const integer = (n: unknown, min: number, max: number) => typeof n === 'number' && Number.isInteger(n) && n >= min && n <= max;
  if (typeof value !== 'object' || value === null) return false;
  const item = value as Record<string, unknown>;
  if (!integer(item.position, 0, 127) || !Array.isArray(item.scenes) || item.scenes.length !== count ||
      typeof item.assignments !== 'object' || item.assignments === null) return false;
  const assignments = item.assignments as Record<string, unknown>;
  if (![assignments.L, assignments.R].every(n => n === null || integer(n, 1, count))) return false;
  return item.scenes.every((scene: unknown) => {
    if (!Array.isArray(scene)) return false;
    const keys = new Set<string>();
    return scene.every((entry: unknown) => {
      if (typeof entry !== 'object' || entry === null) return false;
      const offset = entry as Record<string, unknown>;
      if (!integer(offset.channel, 1, 16) || !integer(offset.cc, 1, 16) || !integer(offset.offset, -127, 127)) return false;
      const key = `${offset.channel}:${offset.cc}`;
      if (keys.has(key)) return false;
      keys.add(key);
      return true;
    });
  });
}

export class Scenes {
  project: SceneProject;
  enabled = false;
  private readonly applied = new Map<string, { base: number; value: number; send: Send }>();
  private edit: { side: 'L' | 'R'; time: number; used: boolean; locked: Map<string, number>; directions: Map<string, number> } | null = null;
  private readonly sender: () => Send | null;
  private readonly opzSender: () => Send | null;
  private readonly notify: (message: string) => void;
  private readonly changed: () => void;
  private readonly state: OpzState;
  private readonly tiltValue: (channel: number, cc: number) => number | null;
  private pattern: string | null = null;
  private patternHistory: { label: string; time: number }[] = [];
  private capture: PatternCapture | null = null;
  private previewScene: number | null = null;
  get hasPending() { return this.applied.size > 0; }
  get previewedScene() { return this.previewScene; }

  constructor(project: SceneProject, sender: () => Send | null, opzSender: () => Send | null, notify: (message: string) => void,
    changed: () => void, state: OpzState, tiltValue: (channel: number, cc: number) => number | null = () => null) {
    this.project = project;
    this.sender = sender;
    this.opzSender = opzSender;
    this.notify = notify;
    this.changed = changed;
    this.state = state;
    this.tiltValue = tiltValue;
  }
  private key(channel: number, cc: number) { return `${channel}:${cc}`; }
  baseValue(channel: number, cc: number): number | undefined { return this.state.value(channel, cc); }
  isFresh(channel: number, cc: number): boolean { return this.state.isLearnable(channel, cc); }
  recentPatterns(time: number): string | null {
    const latest = this.patternHistory.at(-1);
    return latest && time >= latest.time && time - latest.time <= captureClearWindow ?
      this.patternHistory.map(item => item.label).join('-') : null;
  }
  assign(side: 'L' | 'R', scene: number | null) {
    this.project.assignments[side] = scene;
    this.changed();
    this.apply();
  }
  clear(scene: number, time: number) {
    const capture = this.capture;
    if (capture && capture.returned !== null && time >= capture.returned && time - capture.returned <= captureClearWindow) {
      this.finishCapture(scene, capture);
      return;
    }
    this.capture = null;
    this.project.scenes[scene - 1] = [];
    this.changed();
    this.apply();
  }
  move(position: number) {
    this.project.position = position;
    this.changed();
    this.apply();
  }
  preview(scene: number | null) {
    if (this.previewScene === scene) return;
    this.previewScene = scene;
    this.apply();
  }
  begin(side: 'L' | 'R', time: number) {
    this.edit = { side, time, used: false, locked: this.state.learnableValues(), directions: new Map() };
  }
  end() { this.edit = null; }
  leave() { this.end(); this.capture = null; this.preview(null); }

  observe(data: Uint8Array, time: number, editing: boolean, capturePatterns = false) {
    const [status, a, b] = data;
    if (data.length === 2 && status >= 0xc0 && status <= 0xcf && a <= 127) {
      this.patternHistory.push({ label: `${(status & 15) + 1}.${a + 1}`, time });
      if (this.patternHistory.length > 3) this.patternHistory.shift();
      this.observePattern(`${status}:${a}`, time, capturePatterns);
      if (this.applied.size) {
        this.applied.clear();
        this.notify('OP-Z pattern changed; scene offsets were discarded without restoring the previous pattern.');
      }
      this.end();
      return;
    }
    if (data.length !== 3 || status < 0xb0 || status > 0xbf || a < 1 || a > 16 || b > 127) return;
    const channel = (status & 15) + 1;
    const key = this.key(channel, a);
    const edit = editing ? this.edit : null;
    const sceneNumber = edit ? this.project.assignments[edit.side] : null;
    const scene = sceneNumber === null ? null : this.project.scenes[sceneNumber - 1];
    if (!edit || !scene) {
      this.apply(key);
      return;
    }
    const existing = scene.findIndex(offset => offset.channel === channel && offset.cc === a);
    const baseline = edit.locked.get(key);
    if (baseline === undefined) { edit.locked.set(key, b); return; }
    if (b === baseline) return;
    if (existing >= 0) {
      const send = this.opzSender();
      if (!send || !send([0xb0 + channel - 1, a, baseline])) {
        this.notify('Could not restore the OP-Z parameter; the scene offset was not changed.');
        this.end();
        return;
      }
      this.state.recordSent(channel, a, baseline);
    }
    const direction = Math.sign(b - baseline);
    const previous = edit.directions.get(key);
    const inWindow = !edit.used && time >= edit.time && time - edit.time <= 1000;
    if (inWindow && previous === 1 && direction === -1 && existing >= 0) {
      scene.splice(existing, 1);
      edit.used = true;
      this.changed();
      this.apply(key);
    } else if (inWindow && previous === -1 && direction === 1 && existing < 0) {
      scene.push({ channel, cc: a, offset: 0 });
      edit.locked.set(key, b);
      edit.used = true;
      this.changed();
    } else {
      if (inWindow) edit.directions.set(key, direction);
      if (existing >= 0) {
        scene[existing].offset = Math.max(-127, Math.min(127, scene[existing].offset + b - baseline));
        this.changed();
        this.apply(key);
      }
    }
  }

  private observePattern(pattern: string, time: number, enabled: boolean) {
    const previous = this.pattern;
    this.pattern = pattern;
    if (!enabled || previous === null || previous === pattern) {
      this.capture = null;
      return;
    }
    const capture = this.capture;
    if (capture && capture.returned === null && time >= capture.start &&
        pattern === capture.baseline) {
      capture.sceneValues = this.state.learnableValues();
      capture.returned = time;
    } else {
      this.capture = {
        baseline: previous, start: time, returned: null,
        baselineValues: this.state.learnableValues(), sceneValues: new Map(),
      };
    }
  }

  private finishCapture(scene: number, capture: PatternCapture) {
    const offsets: Offset[] = [];
    let matched = 0;
    let missing = 0;
    for (const key of capture.baselineValues.keys()) {
      const [channel, cc] = key.split(':').map(Number);
      if (this.state.isUnconfirmed(channel, cc)) capture.baselineValues.delete(key);
    }
    for (const [key, value] of this.state.learnableValues()) capture.baselineValues.set(key, value);
    for (const [key, sceneValue] of capture.sceneValues) {
      const baseline = capture.baselineValues.get(key);
      if (baseline === undefined) {
        missing++;
      } else {
        matched++;
        if (sceneValue !== baseline) {
          const [channel, cc] = key.split(':').map(Number);
          offsets.push({ channel, cc, offset: sceneValue - baseline });
        }
      }
    }
    this.capture = null;
    if (!matched) {
      this.notify('Could not capture pattern scene: no matching parameter feedback was received for both patterns.');
      return;
    }
    this.project.scenes[scene - 1] = offsets;
    this.changed();
    this.apply();
    this.notify(`Captured scene ${scene} from pattern differences.${missing ? ` ${missing} unmatched parameter(s) were skipped.` : ''}`);
  }

  private sceneWeights(): [number | null, number][] {
    return this.previewScene === null ?
      [[this.project.assignments.L, 1 - this.project.position / 127], [this.project.assignments.R, this.project.position / 127]] :
      [[this.previewScene, 1]];
  }
  apply(skipKey?: string) {
    if (!this.enabled) return;
    const totals = new Map<string, number>();
    const add = (scene: number | null, weight: number) => {
      if (scene === null) return;
      for (const offset of this.project.scenes[scene - 1]) {
        const key = this.key(offset.channel, offset.cc);
        totals.set(key, (totals.get(key) ?? 0) + offset.offset * weight);
      }
    };
    for (const [scene, weight] of this.sceneWeights()) add(scene, weight);
    for (const key of new Set([...this.applied.keys(), ...totals.keys()])) {
      if (key === skipKey) continue;
      const previous = this.applied.get(key);
      const [channel, cc] = key.split(':').map(Number);
      const base = this.tiltValue(channel, cc) ?? this.state.value(channel, cc) ?? previous?.base;
      if (base === undefined) { this.notify(`Scene parameter ${key} has no observed base value.`); continue; }
      const target = Math.max(0, Math.min(127, Math.round(base + (totals.get(key) ?? 0))));
      if (!previous && target === base) continue;
      if (previous?.value === target && previous.base === base) continue;
      const send = previous?.send ?? this.sender();
      if (!send || !send([0xb0 + channel - 1, cc, target])) {
        if (previous) previous.base = base;
        this.notify(`Could not send scene parameter ${key}.`);
        continue;
      }
      if (totals.has(key) && target !== base) this.applied.set(key, { base, value: target, send });
      else this.applied.delete(key);
    }
  }
  forward(data: Uint8Array): boolean {
    const [status, cc] = data;
    if (!this.enabled || data.length !== 3 || status < 0xb0 || status > 0xbf || cc < 1 || cc > 16 || data[2] > 127) return false;
    const channel = (status & 15) + 1;
    const key = this.key(channel, cc);
    const base = this.state.value(channel, cc);
    if (base === undefined) return false;
    const previous = this.applied.get(key);
    const target = this.target(channel, cc, base);
    if (!previous && target === base && base === data[2]) return false;
    this.sendValue(channel, cc, base, target);
    return true;
  }
  sendTilt(data: number[]): boolean {
    const [status, cc, base] = data;
    if (!this.enabled) {
      const send = this.sender();
      return !!send && send(data);
    }
    const channel = (status & 15) + 1;
    return this.sendValue(channel, cc, base, this.target(channel, cc, base));
  }
  private target(channel: number, cc: number, base: number): number {
    const offsetFor = (scene: number | null) => scene === null ? 0 :
      this.project.scenes[scene - 1].find(item => item.channel === channel && item.cc === cc)?.offset ?? 0;
    const offset = this.sceneWeights().reduce((total, [scene, weight]) => total + offsetFor(scene) * weight, 0);
    return Math.max(0, Math.min(127, Math.round(base + offset)));
  }
  private sendValue(channel: number, cc: number, base: number, target: number): boolean {
    const key = this.key(channel, cc);
    const previous = this.applied.get(key);
    const send = previous?.send ?? this.sender();
    if (!send || !send([0xb0 + channel - 1, cc, target])) {
      if (previous) previous.base = base;
      this.notify(`Could not send scene parameter ${key} to IAC.`);
      return false;
    } else if (target !== base) this.applied.set(key, { base, value: target, send });
    else this.applied.delete(key);
    return true;
  }
  release(): boolean {
    this.end();
    this.capture = null;
    this.previewScene = null;
    let success = true;
    for (const [key, active] of this.applied) {
      const [channel, cc] = key.split(':').map(Number);
      if (!active.send([0xb0 + channel - 1, cc, active.base])) {
        this.notify(`Could not restore scene parameter ${key}. Check the IAC output and retry release.`);
        success = false;
      } else this.applied.delete(key);
    }
    return success;
  }
  invalidate() { this.pattern = null; this.patternHistory = []; this.capture = null; this.previewScene = null; }
}

