export type Offset = { channel: number; cc: number; offset: number };
export type SceneProject = { scenes: Offset[][]; assignments: Record<'L' | 'R', number | null>; position: number };
type Send = (bytes: number[]) => boolean;

export function emptyScenes(): SceneProject {
  return { scenes: Array.from({ length: 10 }, () => []), assignments: { L: null, R: null }, position: 64 };
}
export function validScenes(value: unknown): value is SceneProject {
  const integer = (n: unknown, min: number, max: number) => typeof n === 'number' && Number.isInteger(n) && n >= min && n <= max;
  if (typeof value !== 'object' || value === null) return false;
  const item = value as Record<string, unknown>;
  if (!integer(item.position, 0, 127) || !Array.isArray(item.scenes) || item.scenes.length !== 10 ||
      typeof item.assignments !== 'object' || item.assignments === null) return false;
  const assignments = item.assignments as Record<string, unknown>;
  if (![assignments.L, assignments.R].every(n => n === null || integer(n, 1, 10))) return false;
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
  private readonly base = new Map<string, number>();
  private readonly applied = new Map<string, { base: number; value: number; send: Send }>();
  private edit: { side: 'L' | 'R'; time: number; used: boolean; locked: Map<string, number>; directions: Map<string, number> } | null = null;
  private readonly sender: () => Send | null;
  private readonly opzSender: () => Send | null;
  private readonly notify: (message: string) => void;
  private readonly changed: () => void;
  get hasPending() { return this.applied.size > 0; }

  constructor(project: SceneProject, sender: () => Send | null, opzSender: () => Send | null, notify: (message: string) => void, changed: () => void) {
    this.project = project;
    this.sender = sender;
    this.opzSender = opzSender;
    this.notify = notify;
    this.changed = changed;
  }
  private key(channel: number, cc: number) { return `${channel}:${cc}`; }

  assign(side: 'L' | 'R', scene: number | null) {
    this.project.assignments[side] = scene;
    this.changed();
    this.apply();
  }
  clear(scene: number) {
    this.project.scenes[scene - 1] = [];
    this.changed();
    this.apply();
  }
  move(position: number) {
    this.project.position = position;
    this.changed();
    this.apply();
  }
  begin(side: 'L' | 'R', time: number) {
    this.edit = { side, time, used: false, locked: new Map(this.base), directions: new Map() };
  }
  end() { this.edit = null; }

  observe(data: Uint8Array, time: number, editing: boolean) {
    const [status, a, b] = data;
    if (data.length === 2 && status >= 0xc0 && status <= 0xcf && a <= 127) {
      this.base.clear();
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
      this.base.set(key, b);
      this.apply(key);
      return;
    }
    const existing = scene.findIndex(offset => offset.channel === channel && offset.cc === a);
    const baseline = edit.locked.get(key);
    if (baseline === undefined) { edit.locked.set(key, b); this.base.set(key, b); return; }
    if (b === baseline) return;
    if (existing >= 0) {
      const send = this.opzSender();
      if (!send || !send([0xb0 + channel - 1, a, baseline])) {
        this.base.set(key, b);
        this.notify('Could not restore the OP-Z parameter; the scene offset was not changed.');
        this.end();
        return;
      }
      this.base.set(key, baseline);
    } else this.base.set(key, b);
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
    add(this.project.assignments.L, 1 - this.project.position / 127);
    add(this.project.assignments.R, this.project.position / 127);
    for (const key of new Set([...this.applied.keys(), ...totals.keys()])) {
      if (key === skipKey) continue;
      const previous = this.applied.get(key);
      const base = this.base.get(key) ?? previous?.base;
      if (base === undefined) { this.notify(`Scene parameter ${key} has no observed base value.`); continue; }
      const [channel, cc] = key.split(':').map(Number);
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
    const base = this.base.get(key);
    if (base === undefined) return false;
    const offsetFor = (scene: number | null) => scene === null ? 0 :
      this.project.scenes[scene - 1].find(item => item.channel === channel && item.cc === cc)?.offset ?? 0;
    const offset = offsetFor(this.project.assignments.L) * (1 - this.project.position / 127) +
      offsetFor(this.project.assignments.R) * (this.project.position / 127);
    const previous = this.applied.get(key);
    const target = Math.max(0, Math.min(127, Math.round(base + offset)));
    if (!previous && target === base && base === data[2]) return false;
    const send = previous?.send ?? this.sender();
    if (!send || !send([status, cc, target])) {
      if (previous) previous.base = base;
      this.notify(`Could not send scene parameter ${key} to IAC.`);
    } else if (target !== base) this.applied.set(key, { base, value: target, send });
    else this.applied.delete(key);
    return true;
  }
  release(): boolean {
    this.end();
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
  invalidate() { this.base.clear(); }
}
