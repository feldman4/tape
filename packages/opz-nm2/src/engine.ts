import type { Control, InputEvent } from './input';

export type Mode = 'C1' | 'C2' | 'C3' | 'C4' | 'C5';
const modes: Mode[] = ['C1', 'C2', 'C3', 'C4', 'C5'];
const sceneButtons = [2, 3, 5, 6, 7, 8, 9, 10, 11, 12];
const guitarCCs = [1, 2, 3, 4, 9, 10, 11, 12, 13, 14, 15, 16];

export class Engine {
  mode: Mode = 'C1';
  held: Control[] = [];
  channel: 14 | 15 | 16 = 14;
  assignments: Record<'L' | 'R', number | null> = { L: null, R: null };
  guitar: Record<'L' | 'R', number | null> = { L: null, R: null };
  syncRequested = false;
  sceneCleared: number | null = null;
  message = 'Connect NM2 and OP-Z MIDI ports to begin.';

  clearHeld() { this.held = []; }

  input(event: InputEvent) {
    if (event.type === 'button') {
      const { control, down } = event;
      if (!down) {
        this.held = this.held.filter(item => item !== control);
        return;
      }
      if (this.held.includes(control)) return;
      const before = this.held;
      this.held = [...before, control];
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
      if (before.includes('ALT')) {
        if (control === 1 || control === 4) {
          this.assignments[control === 1 ? 'L' : 'R'] = null;
        } else {
          const scene = sceneButtons.indexOf(control) + 1;
          if (scene) this.sceneCleared = scene;
        }
      } else {
        const scene = sceneButtons.indexOf(control) + 1;
        if (scene && before.includes(1) !== before.includes(4)) {
          this.assignments[before.includes(1) ? 'L' : 'R'] = scene;
        }
      }
    } else if (event.type === 'encoder' && this.mode === 'C5') {
      const button = [...this.held].reverse().find(item => typeof item === 'number');
      if (typeof button === 'number') this.guitar[event.encoder] = guitarCCs[button - 1];
    }
  }
}
