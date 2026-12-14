import type { Control, InputEvent } from './input';

export type Mode = 'C1' | 'C2' | 'C3' | 'C4' | 'C5';
const modes: Mode[] = ['C1', 'C2', 'C3', 'C4', 'C5'];
export const sceneButtons = [5, 6, 7, 8, 9, 10, 11, 12];
const guitarCCs = [1, 2, 3, 4, 13, 14, 15, 16];

export class Engine {
  mode: Mode = 'C1';
  held: Control[] = [];
  channel: 14 | 15 | 16 = 14;
  assignments: Record<'L' | 'R', number | null> = { L: null, R: null };
  guitar: Record<'L' | 'R', number | null> = { L: null, R: null };
  syncRequested = false;
  sceneCleared: number | null = null;
  private previewButtons: number[] = [];
  message = 'Connect NM2 and OP-Z MIDI ports to begin.';
  get previewScene() {
    const button = this.previewButtons.at(-1);
    return button === undefined ? null : sceneButtons.indexOf(button) + 1;
  }

  clearHeld() { this.held = []; this.previewButtons = []; }

  input(event: InputEvent) {
    if (event.type === 'button') {
      const { control, down } = event;
      if (!down) {
        this.held = this.held.filter(item => item !== control);
        this.previewButtons = this.previewButtons.filter(item => item !== control);
        return;
      }
      if (this.held.includes(control)) return;
      const before = this.held;
      this.held = [...before, control];
      if (this.mode === 'C4' && (control === 'ALT' || control === 1 || control === 4 ||
          (typeof control === 'string' && modes.includes(control as Mode)))) this.previewButtons = [];
      if (typeof control === 'string' && modes.includes(control as Mode)) {
        const mode = control as Mode;
        if ((mode === 'C1' && before.includes('C4')) || (mode === 'C4' && before.includes('C1'))) {
          this.syncRequested = true;
          return;
        }
        if (mode === 'C5' && this.mode === 'C5') this.channel = this.channel === 14 ? 15 : this.channel === 15 ? 16 : 14;
        this.mode = mode;
        return;
      }
      if (this.mode !== 'C4' || typeof control !== 'number') return;
      if (control === 2 || control === 3 || before.includes(2) || before.includes(3)) return;
      if (before.includes('ALT')) {
        if (control === 1 || control === 4) {
          this.assignments[control === 1 ? 'L' : 'R'] = null;
        } else {
          const scene = sceneButtons.indexOf(control) + 1;
          if (scene) this.sceneCleared = scene;
        }
      } else if (control === 1 && before.includes(4)) {
        this.assignments.L = this.assignments.R;
      } else if (control === 4 && before.includes(1)) {
        this.assignments.R = this.assignments.L;
      } else {
        const scene = sceneButtons.indexOf(control) + 1;
        if (scene && before.includes(1) !== before.includes(4)) {
          this.assignments[before.includes(1) ? 'L' : 'R'] = scene;
        } else if (scene && !before.includes(1) && !before.includes(4) && !before.includes('C4')) {
          this.previewButtons.push(control);
        }
      }
    } else if (event.type === 'encoder' && this.mode === 'C5') {
      const button = [...this.held].reverse().find(item => typeof item === 'number' && item >= 5);
      if (typeof button === 'number') this.guitar[event.encoder] = guitarCCs[button - 5];
    }
  }
}
