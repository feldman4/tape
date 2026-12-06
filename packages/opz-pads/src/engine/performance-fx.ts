import type { ControllerState } from './controller.ts';
import { IRIG_MIDI } from '../irig/midi.ts';
import type { CustomSlot, FxOffset, FxPad, FxScene } from '../project/model.ts';
import type { Led, SceneEvent, SceneHandler, Send } from './scenes.ts';
import { fxClearEligible, fxLed, off } from '../irig/colors.ts';

const clamp = (value: number): number => Math.max(0, Math.min(127, Math.round(value)));
const key = (channel: number, cc: number): string => `${channel}:${cc}`;
const pickupTolerance = 3;

export class PerformanceFxHandler implements SceneHandler<FxScene> {
  private readonly held: number[] = [];
  private readonly playing = new Map<number, Extract<FxPad, { type: 'note' }>>();
  private readonly gestures = new Map<string, { direction: number; time: number }>();
  private readonly buttonPressedAt: [number | null, number | null] = [null, null];
  private readonly gestureUsed: [boolean, boolean] = [false, false];
  private readonly applied = new Set<string>();
  private readonly selectionPads = new Set<number>();
  private readonly positions = new WeakMap<FxScene, number>();
  private lockedValues: (number | null)[][] | null = null;
  private virtualFader = 127;
  private physicalFader = 127;
  private pickedUp = true;
  private scene: FxScene | null = null;
  private controller: ControllerState | null = null;
  private readonly send: Send;
  private readonly save: () => void;
  private readonly slots: () => CustomSlot[];
  private readonly base: (channel: number, cc: number) => number | null;
  private readonly notify: (message: string) => void;
  private readonly apply: (channel: number, cc: number, value: { type: 'custom' | 'offset' | 'release'; value: number } | null) => void;

  constructor(
    send: Send,
    save: () => void,
    slots: () => CustomSlot[],
    apply: (channel: number, cc: number, value: { type: 'custom' | 'offset' | 'release'; value: number } | null) => void,
    base: (channel: number, cc: number) => number | null,
    notify: (message: string) => void,
  ) {
    this.send = send;
    this.save = save;
    this.slots = slots;
    this.apply = apply;
    this.base = base;
    this.notify = notify;
  }

  activate(scene: FxScene, controller: ControllerState): void {
    this.scene = scene;
    this.controller = controller;
    this.physicalFader = controller.fader;
    this.virtualFader = this.positions.get(scene) ?? controller.fader;
    this.positions.set(scene, this.virtualFader);
    this.pickedUp = Math.abs(this.physicalFader - this.virtualFader) <= pickupTolerance;
    this.recalculate();
  }

  isActive(scene: unknown): boolean { return this.scene === scene; }

  leds(scene: FxScene, controller: ControllerState): Led[] {
    return scene.pads.map((pad, index) => {
      if (controller.buttons.every(Boolean)) {
        if (!pad) return off;
        if (scene.a === index || scene.b === index) return [scene.b === index ? 127 : 0, scene.a === index ? 127 : 0];
        return fxClearEligible;
      }
      const side = controller.buttons[0] ? 'a' : controller.buttons[1] ? 'b' : null;
      if (side) {
        if (pad && pad.type !== 'scene') return off;
        if (scene[side] !== index && (!pad || !pad.offsets.length)) return off;
        const brightness = scene[side] === index ? 127 : 20;
        return side === 'a' ? [0, brightness] : [brightness, 0];
      }
      if (!pad) return off;
      let depth = controller.held[index] && !this.selectionPads.has(index) ? controller.pressure[index] / 127 : 0;
      if (pad.type === 'scene') {
        if (scene.a === index) depth = Math.max(depth, 1 - this.virtualFader / 127);
        if (scene.b === index) depth = Math.max(depth, this.virtualFader / 127);
      }
      return fxLed(pad.type, depth);
    });
  }

  handle(scene: FxScene, controller: ControllerState, event: SceneEvent): void {
    if (!this.scene) this.activate(scene, controller);
    this.scene = scene;
    this.controller = controller;
    if (event.type === 'pad') {
      if (event.on) {
        this.held.push(event.index);
        this.gestures.clear();
        if (controller.buttons.every(Boolean)) {
          this.selectionPads.add(event.index);
          if (scene.pads[event.index]) {
            this.stopNote(event.index);
            scene.pads[event.index] = null;
            if (scene.a === event.index) scene.a = null;
            if (scene.b === event.index) scene.b = null;
            this.save();
          }
          this.recalculate();
          return;
        }
        const side = controller.buttons[0] ? 'a' : controller.buttons[1] ? 'b' : null;
        if (side) {
          this.selectionPads.add(event.index);
          this.select(scene, side, event.index);
          this.recalculate();
          return;
        }
        const pad = scene.pads[event.index];
        if (pad?.type === 'note') {
          this.sendNote(pad, true, event.velocity);
          this.playing.set(event.index, { ...pad });
        }
      } else {
        this.releaseCustomPad(scene, event.index);
        const index = this.held.indexOf(event.index);
        if (index >= 0) this.held.splice(index, 1);
        this.selectionPads.delete(event.index);
        this.stopNote(event.index);
        this.gestures.clear();
      }
      this.recalculate();
    } else if (event.type === 'button') {
      this.gestures.clear();
      this.buttonPressedAt[event.index] = event.pressed ? event.time : null;
      this.gestureUsed[event.index] = false;
      if (controller.buttons.every(Boolean)) {
        this.lockedValues = null;
      } else if (controller.buttons.some(Boolean)) {
        this.lockedValues = Array.from({ length: 16 }, (_, channel) =>
          Array.from({ length: 16 }, (_, cc) => this.base(channel, cc + 1)));
        if (event.pressed && controller.buttons[event.index]) {
          const index = this.held.at(-1);
          if (index !== undefined) this.select(scene, event.index === 0 ? 'a' : 'b', index);
        }
      } else this.lockedValues = null;
      this.recalculate();
    } else if (event.type === 'pressure') {
      this.recalculate();
    } else if (event.type === 'control') {
      this.control(scene, controller, event);
    } else if (event.type === 'midi') {
      this.midi(scene, event);
    }
  }

  private control(scene: FxScene, controller: ControllerState, event: Extract<SceneEvent, { type: 'control' }>): void {
    const index = this.held.at(-1);
    if (event.control === IRIG_MIDI.cc.data && event.delta && index !== undefined && !this.selectionPads.has(index)) {
      if (controller.push) {
        this.stopNote(index);
        const pad = scene.pads[index];
        const slot = pad?.type === 'custom' ? (pad.slot + event.delta % 16 + 16) % 16 : (event.delta > 0 ? 0 : 15);
        scene.pads[index] = { type: 'custom', slot };
        if (scene.a === index) scene.a = null;
        if (scene.b === index) scene.b = null;
      } else return;
      this.save();
      this.recalculate();
    } else if (event.control === IRIG_MIDI.cc.fader) {
      if (!this.pickedUp && (Math.abs(event.value - this.virtualFader) <= pickupTolerance ||
          (this.physicalFader - this.virtualFader) * (event.value - this.virtualFader) <= 0)) this.pickedUp = true;
      this.physicalFader = event.value;
      if (this.pickedUp) {
        this.virtualFader = event.value;
        this.positions.set(scene, event.value);
        this.recalculate();
      }
    }
  }

  private select(scene: FxScene, side: 'a' | 'b', index: number): void {
    const pad = scene.pads[index];
    if (pad && pad.type !== 'scene') return;
    if (!pad) scene.pads[index] = { type: 'scene', offsets: [] };
    scene[side] = scene[side] === index ? null : index;
    this.save();
  }

  buttonLeds(): [Led, Led] {
    if (!this.pickedUp) {
      return this.physicalFader > this.virtualFader ? [fxClearEligible, off] : [off, fxClearEligible];
    }
    const depth = this.virtualFader / 127;
    return [this.scene?.a != null ? fxLed('note', 1 - depth) : off,
      this.scene?.b != null ? fxLed('custom', depth) : off];
  }

  get fader(): number { return this.virtualFader; }

  editControl(event: Extract<Extract<SceneEvent, { type: 'midi' }>['event'], { type: 'control' }>, time: number): number | null {
    if (event.controller < 1 || event.controller > 16) return null;
    const id = key(event.channel, event.controller);
    if (!this.scene || !this.controller || !this.lockedValues || this.held.length || this.controller.buttons.every(Boolean) ||
        !this.controller.buttons.some(Boolean)) return null;
    const side = this.controller.buttons[0] ? 'a' : this.controller.buttons[1] ? 'b' : null;
    const index = side ? this.scene[side] : null;
    const pad = index === null ? null : this.scene.pads[index];
    if (pad?.type !== 'scene') return null;
    const existing = pad.offsets.findIndex((offset) => offset.channel === event.channel && offset.cc === event.controller);
    const row = this.lockedValues[event.channel];
    const baseline = row[event.controller - 1];
    if (baseline === null) {
      row[event.controller - 1] = event.value;
      return existing >= 0 ? event.value : null;
    }
    if (event.value === baseline) return existing >= 0 ? baseline : null;
    if (existing >= 0 && !this.send('opz', [0xb0 + event.channel, event.controller, baseline])) {
      this.notify('Could not restore the OP-Z parameter; the offset was not changed.');
      this.lockedValues = null;
      return null;
    }
    const previous = this.gestures.get(id);
    const direction = Math.sign(event.value - baseline);
    const button = this.controller.buttons[0] ? 0 : 1;
    const pressedAt = this.buttonPressedAt[button];
    const inWindow = !this.gestureUsed[button] && pressedAt !== null && time >= pressedAt && time - pressedAt <= 1000;
    const reversal = inWindow && previous && direction !== previous.direction && time >= previous.time;
    if (reversal && previous.direction > 0 && existing >= 0) {
      pad.offsets.splice(existing, 1);
      this.gestures.delete(id);
      this.gestureUsed[button] = true;
      this.save();
      this.recalculate();
    } else if (reversal && previous.direction < 0 && existing < 0) {
      pad.offsets.push({ channel: event.channel, cc: event.controller, offset: 0 });
      row[event.controller - 1] = event.value;
      this.gestures.delete(id);
      this.gestureUsed[button] = true;
      this.save();
    } else {
      if (inWindow) this.gestures.set(id, { direction, time });
      else this.gestures.delete(id);
      if (existing >= 0) {
        const offset = pad.offsets[existing];
        offset.offset = Math.max(-127, Math.min(127, offset.offset + event.value - baseline));
        this.save();
        this.recalculate();
      }
    }
    return existing >= 0 ? baseline : null;
  }

  private midi(scene: FxScene, { event, transport }: Extract<SceneEvent, { type: 'midi' }>): void {
    const index = this.held.at(-1);
    if (index === undefined || this.selectionPads.has(index) || this.controller?.buttons.some(Boolean)) return;
    if (event.type === 'note' && event.on && transport === 'stopped') {
      this.stopNote(index);
      scene.pads[index] = { type: 'note', channel: event.channel, note: event.note };
      if (scene.a === index) scene.a = null;
      if (scene.b === index) scene.b = null;
      this.save();
      this.recalculate();
    }
  }

  private stopNote(index: number): void {
    const pad = this.playing.get(index);
    if (!pad) return;
    this.sendNote(pad, false, 0);
    this.playing.delete(index);
  }

  private releaseCustomPad(scene: FxScene, index: number): void {
    const pad = scene.pads[index];
    if (pad?.type !== 'custom' || this.selectionPads.has(index)) return;
    const slot = this.slots()[pad.slot];
    this.apply(slot.channel, slot.cc, { type: 'release', value: slot.min });
    this.applied.add(key(slot.channel, slot.cc));
  }

  private sendNote(pad: Extract<FxPad, { type: 'note' }>, on: boolean, velocity: number): void {
    const bytes = [(on ? 0x90 : 0x80) + pad.channel, pad.note, velocity];
    this.send('opz', bytes);
    if (pad.channel !== 12) this.send('iac', bytes);
  }

  private blend(scene: FxScene, controller: ControllerState): { active: number | undefined; pressure: number; a: number; b: number } {
    const active = [...this.held].reverse().find((index) => !this.selectionPads.has(index) && scene.pads[index]?.type === 'scene');
    const pressure = active === undefined ? 0 : controller.pressure[active] / 127;
    return { active, pressure, a: (1 - this.virtualFader / 127) * (1 - pressure), b: this.virtualFader / 127 * (1 - pressure) };
  }

  depths(scene: FxScene, controller: ControllerState): number[] {
    const depths = Array<number>(16).fill(0);
    const { active, pressure, a, b } = this.blend(scene, controller);
    if (scene.a !== null) depths[scene.a] += a;
    if (scene.b !== null) depths[scene.b] += b;
    if (active !== undefined) depths[active] += pressure;
    scene.pads.forEach((pad, index) => {
      if (pad?.type === 'custom' && controller.held[index] && !this.selectionPads.has(index)) depths[index] = controller.pressure[index] / 127;
      else depths[index] = Math.min(1, depths[index]);
    });
    return depths;
  }

  private offsets(): Map<string, number> {
    const result = new Map<string, number>();
    if (!this.scene || !this.controller) return result;
    const { scene, controller } = this;
    const add = (offsets: FxOffset[], weight: number) => {
      for (const offset of offsets) {
        const id = key(offset.channel, offset.cc);
        result.set(id, (result.get(id) ?? 0) + offset.offset * weight);
      }
    };
    const { active, pressure, a: aDepth, b: bDepth } = this.blend(scene, controller);
    const a = scene.a === null ? null : scene.pads[scene.a];
    const b = scene.b === null ? null : scene.pads[scene.b];
    if (a?.type === 'scene') add(a.offsets, aDepth);
    if (b?.type === 'scene') add(b.offsets, bDepth);
    const pad = active === undefined ? null : scene.pads[active];
    if (pad?.type === 'scene') add(pad.offsets, pressure);
    return result;
  }

  value(channel: number, cc: number, base: number): number {
    const offset = this.offsets().get(key(channel, cc)) ?? 0;
    const custom = this.customValues().get(key(channel, cc));
    return custom ?? clamp(base + offset);
  }

  private customValues(): Map<string, number> {
    const result = new Map<string, number>();
    if (!this.scene || !this.controller) return result;
    for (const index of this.held) {
      if (this.selectionPads.has(index)) continue;
      const pad = this.scene.pads[index];
      if (pad?.type !== 'custom') continue;
      const slot = this.slots()[pad.slot];
      result.set(key(slot.channel, slot.cc), clamp(slot.min + (slot.max - slot.min) * this.controller.pressure[index] / 127));
    }
    return result;
  }

  recalculate(): void {
    const offsets = this.offsets();
    const custom = this.customValues();
    const current = new Set([...offsets.keys(), ...custom.keys()]);
    for (const id of new Set([...this.applied, ...current])) {
      const [channel, cc] = id.split(':').map(Number);
      const customValue = custom.get(id);
      const offset = offsets.get(id);
      this.apply(channel, cc, customValue !== undefined ? { type: 'custom', value: customValue } :
        offset !== undefined ? { type: 'offset', value: offset } : null);
    }
    this.applied.clear();
    for (const id of current) this.applied.add(id);
  }

  release(preserveCrossfade = false): void {
    for (const index of this.playing.keys()) this.stopNote(index);
    if (this.scene) for (const index of this.held) this.releaseCustomPad(this.scene, index);
    this.held.length = 0;
    this.gestures.clear();
    this.buttonPressedAt.fill(null);
    this.gestureUsed.fill(false);
    this.selectionPads.clear();
    this.lockedValues = null;
    if (!preserveCrossfade) {
      this.scene = null;
      this.controller = null;
    }
    this.recalculate();
  }
}
