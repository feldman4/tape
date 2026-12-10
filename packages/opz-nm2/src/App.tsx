import { useCallback, useEffect, useRef, useState } from 'react';
import { Engine, type Mode } from './engine';
import { controls, decode, EncoderDeltas, type Control } from './input';
import { OpzSync } from './sync';
import { adjustDuration, Drums, emptyKits, maxDrumDuration, minDrumDuration, validKits, type DrumPad, type Kits } from './drums';
import { Repeat } from './repeat';
import { TempoDetector } from '../../opz-sampler/src/midi/tempo';
import { Fx, emptyFxKits, validFxKits, type FxKits, type FxPad } from './fx';
import { Scenes, emptyScenes, validScenes, type SceneProject } from './scenes';
import { emptyFilters, validFilters, type FilterMap } from './mixer';
import { Tilt, defaultCalibration } from './tilt';

const storageKey = 'opz-nm2:settings:v1';
const projectKey = 'opz-nm2:project:v1';
const fxKey = 'opz-nm2:fx:v1';
const sceneKey = 'opz-nm2:scenes:v1';
const mixerKey = 'opz-nm2:mixer:v1';
const calibration = defaultCalibration();
const clamp = (value: number, min: number, max: number) => Math.max(min, Math.min(max, value));
const noteNames = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
const noteName = (note: number) => `${noteNames[note % 12]}${Math.floor(note / 12) - 1}`;
const names: Record<Mode, string> = {
  C1: 'MIXER', C2: 'DRUM KIT', C3: 'PERFORMANCE FX', C4: 'CROSSFADE', C5: 'GUITAR',
};
const hints: Record<Mode, [string, string][]> = {
  C1: [['C1', 'MUTE GRP'], ['TRK', 'TRACKS'], ['ALT', 'RESET'], ['XY', 'TILT']],
  C2: [['BTN', 'NOTE'], ['C2 + BTN', 'KIT'], ['ALT + BTN', 'REPEAT'], ['BTN + ALT', 'LATCH'], ['HOLD BTN + L', 'VELOCITY'], ['HOLD BTN + R', 'DURATION'], ['ALT + L', 'SPEED'], ['ALT + R', 'GROOVE']],
  C3: [['HOLD BTN', 'FX'], ['C3 + BTN', 'KIT'], ['HOLD BTN + L', 'DEPTH · PERMANENT'], ['HOLD BTN + R', 'DEPTH · WHILE HELD']],
  C4: [['L + SCENE', 'ASSIGN L'], ['R + SCENE', 'ASSIGN R'], ['ALT + SCENE', 'CLEAR'], ['ALT + L/R', 'UNASSIGN']],
  C5: [['C5', 'CHANNEL 14 / 15 / 16'], ['HOLD BTN + L/R', 'ASSIGN CC']],
};

type SavedSettings = { inputId: string; feedbackId: string; outputId: string; iacId: string; theme: 'dark' | 'light'; mixerSpeed: number };
const emptySettings: SavedSettings = { inputId: '', feedbackId: '', outputId: '', iacId: '', theme: 'dark', mixerSpeed: 2 };
function readSettings(): { settings: SavedSettings; error: string } {
  try {
    const raw = localStorage.getItem(storageKey);
    if (!raw) return { settings: emptySettings, error: '' };
    const value: unknown = JSON.parse(raw);
    if (typeof value !== 'object' || value === null || !('version' in value) ||
      value.version !== 1 || !('inputId' in value) || typeof value.inputId !== 'string') {
      return { settings: emptySettings, error: 'Invalid saved NM2 settings; select ports again.' };
    }
    if (('feedbackId' in value && typeof value.feedbackId !== 'string') ||
        ('outputId' in value && typeof value.outputId !== 'string') ||
        ('iacId' in value && typeof value.iacId !== 'string') ||
        ('theme' in value && value.theme !== 'dark' && value.theme !== 'light') ||
        ('mixerSpeed' in value && (typeof value.mixerSpeed !== 'number' ||
          !Number.isInteger(value.mixerSpeed) || value.mixerSpeed < 1 || value.mixerSpeed > 8))) {
      return { settings: emptySettings, error: 'Invalid saved NM2 settings; select ports again.' };
    }
    return { settings: {
      inputId: value.inputId,
      feedbackId: 'feedbackId' in value ? value.feedbackId as string : '',
      outputId: 'outputId' in value ? value.outputId as string : '',
      iacId: 'iacId' in value ? value.iacId as string : '',
      theme: 'theme' in value && value.theme === 'light' ? 'light' : 'dark',
      mixerSpeed: 'mixerSpeed' in value && typeof value.mixerSpeed === 'number' ? value.mixerSpeed : 2,
    }, error: '' };
  } catch {
    return { settings: emptySettings, error: 'Could not read NM2 settings.' };
  }
}

function readKits(): { kits: Kits; error: string } {
  try {
    const raw = localStorage.getItem(projectKey);
    if (!raw) return { kits: emptyKits(), error: '' };
    const value: unknown = JSON.parse(raw);
    if (typeof value !== 'object' || value === null || !('version' in value) ||
        value.version !== 1 || !('kits' in value) || !validKits(value.kits)) {
      return { kits: emptyKits(), error: 'Invalid NM2 project; drum kits were not loaded or overwritten.' };
    }
    return { kits: value.kits, error: '' };
  } catch {
    return { kits: emptyKits(), error: 'Could not read the NM2 project.' };
  }
}

function readFxKits(): { kits: FxKits; error: string } {
  try {
    const raw = localStorage.getItem(fxKey);
    if (!raw) return { kits: emptyFxKits(), error: '' };
    const value: unknown = JSON.parse(raw);
    if (typeof value !== 'object' || value === null || !('version' in value) ||
      value.version !== 1 || !('kits' in value) || !validFxKits(value.kits)) {
      return { kits: emptyFxKits(), error: 'Invalid FX project; saved FX were not loaded or overwritten.' };
    }
    return { kits: value.kits, error: '' };
  } catch {
    return { kits: emptyFxKits(), error: 'Could not read the NM2 FX project.' };
  }
}

function readScenes(): { project: SceneProject; error: string } {
  try {
    const raw = localStorage.getItem(sceneKey);
    if (!raw) return { project: emptyScenes(), error: '' };
    const value: unknown = JSON.parse(raw);
    if (typeof value !== 'object' || value === null || !('version' in value) ||
      value.version !== 1 || !('project' in value) || !validScenes(value.project)) {
      return { project: emptyScenes(), error: 'Invalid scene project; saved scenes were not loaded or overwritten.' };
    }
    return { project: value.project, error: '' };
  } catch {
    return { project: emptyScenes(), error: 'Could not read the NM2 scene project.' };
  }
}

function readFilters(): { filters: FilterMap; error: string } {
  try {
    const raw = localStorage.getItem(mixerKey);
    if (!raw) return { filters: emptyFilters(), error: '' };
    const value: unknown = JSON.parse(raw);
    if (typeof value !== 'object' || value === null || !('version' in value) ||
      value.version !== 1 || !('filters' in value) || !validFilters(value.filters)) {
      return { filters: emptyFilters(), error: 'Invalid mixer settings; filter mappings were not loaded or overwritten.' };
    }
    return { filters: value.filters, error: '' };
  } catch {
    return { filters: emptyFilters(), error: 'Could not read the NM2 mixer settings.' };
  }
}

function Dial({ label, value }: { label: string; value: number | null }) {
  if (value === null) return <span aria-label={`${label} unknown`}>—</span>;
  return <span className="dial" role="img" aria-label={`${label} ${value}`}>
    <span style={{ transform: `rotate(${value / 127 * 270 - 135}deg)` }} />
  </span>;
}

function EncoderArrows({ side, direction }: { side: 'L' | 'R'; direction: number }) {
  const arrow = 'M33 6C47 6 57 17 58 31h5L53 44 43 31h6C48 22 42 15 33 15z';
  return <div className="knob">
    <svg className="encoder-arrows" viewBox="0 0 64 64" role="img"
      aria-label={`${side === 'L' ? 'Left' : 'Right'} encoder${direction > 0 ? ' clockwise' : direction < 0 ? ' counterclockwise' : ''}`}>
      <path d={arrow} fillOpacity={direction > 0 ? 1 : 0} />
      <path d={arrow} transform="translate(64 0) scale(-1 1)" fillOpacity={direction < 0 ? 1 : 0} />
    </svg>
  </div>;
}

function RepeatMarker() {
  return <svg className="repeat-marker" viewBox="0 0 24 24" role="img" aria-label="Note repeat active">
    <path d="M17 2l4 4-4 4M21 6H7a4 4 0 0 0-4 4v1M7 22l-4-4 4-4M3 18h14a4 4 0 0 0 4-4v-1" />
  </svg>;
}

export default function App() {
  const engine = useRef(new Engine()).current;
  const encoders = useRef(new EncoderDeltas()).current;
  const keyboardHeld = useRef(new Set<Control>()).current;
  const muteButtons = useRef(new Set<number>()).current;
  const kitButtons = useRef(new Set<number>()).current;
  const resetButtons = useRef(new Set<number>()).current;
  const initial = useRef(readSettings()).current;
  const initialProject = useRef(readKits()).current;
  const initialFx = useRef(readFxKits()).current;
  const initialScenes = useRef(readScenes()).current;
  const initialFilters = useRef(readFilters()).current;
  const [kits, setKits] = useState(initialProject.kits);
  const kitsRef = useRef(kits);
  const [fxKits, setFxKits] = useState(initialFx.kits);
  const fxKitsRef = useRef(fxKits);
  const [filters, setFilters] = useState(initialFilters.filters);
  const filtersRef = useRef(filters);
  const [revision, setRevision] = useState(0);
  const [settings, setSettings] = useState(false);
  const [preferences, setPreferences] = useState(initial.settings);
  const mixerSpeedRef = useRef(preferences.mixerSpeed);
  mixerSpeedRef.current = preferences.mixerSpeed;
  const [access, setAccess] = useState<MIDIAccess | null>(null);
  const [requestingMidi, setRequestingMidi] = useState(false);
  const [ports, setPorts] = useState<MIDIInput[]>([]);
  const [outputs, setOutputs] = useState<MIDIOutput[]>([]);
  const nm2Match = ports.find(port => /^nm2 1\.3$/i.test(port.name ?? '')) ??
    ports.find(port => /\bnm2(?:\s|$)/i.test(port.name ?? ''));
  const inputId = preferences.inputId || (nm2Match?.id !== preferences.feedbackId ? nm2Match?.id : '') || '';
  const feedbackId = preferences.feedbackId || ports.find(port => port.id !== inputId && /\bop-z\b/i.test(port.name ?? ''))?.id || '';
  const outputId = preferences.outputId || outputs.find(port => /\bop-z\b/i.test(port.name ?? ''))?.id || '';
  const iacId = preferences.iacId || outputs.find(port => /\biac driver bus 1\b/i.test(port.name ?? ''))?.id || '';
  const selected = { ...preferences, inputId, feedbackId, outputId, iacId };
  const nm2Input = ports.find(port => port.id === inputId);
  const feedbackInput = ports.find(port => port.id === feedbackId && port.id !== inputId);
  const opzOutput = outputs.find(port => port.id === outputId);
  const iacOutput = outputs.find(port => port.id === iacId);
  const [notice, setNotice] = useState(engine.message);
  const [storageError, setStorageError] = useState(initial.error);
  const [projectError, setProjectError] = useState(initialProject.error);
  const projectErrorRef = useRef(projectError);
  const [fxError, setFxError] = useState(initialFx.error);
  const fxErrorRef = useRef(fxError);
  const [sceneError, setSceneError] = useState(initialScenes.error);
  const sceneErrorRef = useRef(sceneError);
  const [mixerError, setMixerError] = useState(initialFilters.error);
  const mixerErrorRef = useRef(mixerError);
  const transport = useRef<'unknown' | 'running' | 'stopped'>('unknown');
  const tempo = useRef(new TempoDetector()).current;
  const bpm = useRef<number | null>(null);
  const clockPosition = useRef<number | null>(null);
  const lastDrumAudition = useRef<number | null>(null);
  const [encoderDirections, setEncoderDirections] = useState({ L: 0, R: 0 });
  const encoderTimers = useRef<Record<'L' | 'R', ReturnType<typeof setTimeout> | null>>({ L: null, R: null });
  const showEncoderDirection = useCallback((encoder: 'L' | 'R', delta: number) => {
    const timer = encoderTimers.current[encoder];
    if (timer !== null) clearTimeout(timer);
    setEncoderDirections(current => ({ ...current, [encoder]: Math.sign(delta) }));
    encoderTimers.current[encoder] = setTimeout(() => {
      encoderTimers.current[encoder] = null;
      setEncoderDirections(current => ({ ...current, [encoder]: 0 }));
    }, 300);
  }, []);
  const refresh = useCallback(() => setRevision(value => value + 1), []);
  const outputRef = useRef<MIDIOutput | null>(null);
  const midiRequest = useRef<Promise<MIDIAccess> | null>(null);
  outputRef.current = opzOutput ?? null;
  const syncRef = useRef<OpzSync | null>(null);
  if (!syncRef.current) {
    syncRef.current = new OpzSync(bytes => {
      const output = outputRef.current;
      if (!output || output.state !== 'connected') return false;
      try { output.send(bytes); return true; } catch { return false; }
    }, message => { setNotice(message); refresh(); });
  }
  const sync = syncRef.current;
  const drumsRef = useRef<Drums | null>(null);
  if (!drumsRef.current) drumsRef.current = new Drums(message => { setNotice(message); refresh(); });
  const drums = drumsRef.current;
  const drumSender = useRef<() => ((bytes: number[]) => boolean) | null>(() => null);
  drumSender.current = () => {
    const outputId = selected.outputId;
    const midiAccess = access;
    if (!outputRef.current || !midiAccess) return null;
    const automatic = !preferences.outputId;
    const outputName = outputRef.current.name;
    return bytes => {
      let output = midiAccess.outputs.get(outputId);
      if ((!output || output.state !== 'connected') && automatic && outputName) {
        const matches = Array.from(midiAccess.outputs.values()).filter(port =>
          port.state === 'connected' && port.name === outputName);
        if (matches.length === 1) output = matches[0];
      }
      if (!output || output.state !== 'connected') return false;
      try { output.send(bytes); return true; } catch { return false; }
    };
  };
  const iacSender = useRef<() => ((bytes: number[]) => boolean) | null>(() => null);
  const iacWarning = useRef(false);
  iacSender.current = () => {
      const output = iacOutput;
      const midiAccess = access;
      if (!output || !midiAccess || output.id === selected.outputId) return null;
      const automatic = !preferences.iacId;
      return bytes => {
        let destination = midiAccess.outputs.get(output.id);
        if ((!destination || destination.state !== 'connected') && automatic && output.name) {
          const matches = Array.from(midiAccess.outputs.values()).filter(port =>
            port.state === 'connected' && port.name === output.name && port.id !== outputRef.current?.id);
          if (matches.length === 1) destination = matches[0];
        }
        if (!destination || destination.state !== 'connected' || destination.id === outputRef.current?.id) return false;
        try { destination.send(bytes); return true; } catch { return false; }
      };
  };
  const forwardIac = useCallback((data: Uint8Array) => {
      const send = iacSender.current();
      if (!send || !send(Array.from(data))) {
        if (!iacWarning.current) {
          iacWarning.current = true;
          setNotice('Could not forward OP-Z MIDI. Select a connected IAC output distinct from the OP-Z output.');
        }
      } else iacWarning.current = false;
  }, []);
  const repeatRef = useRef<Repeat | null>(null);
  if (!repeatRef.current) repeatRef.current = new Repeat(drums,
    button => kitsRef.current[drums.kit][button - 1], () => drumSender.current(), undefined, refresh);
  const repeat = repeatRef.current;
  const fxRef = useRef<Fx | null>(null);
  if (!fxRef.current) fxRef.current = new Fx(message => { setNotice(message); refresh(); });
  const fx = fxRef.current;
  const scenesRef = useRef<Scenes | null>(null);
  if (!scenesRef.current) {
    const opzSender = () => {
      const send = drumSender.current();
      return send ? (bytes: number[]) => {
        if (!send(bytes)) return false;
        sync.recordSent((bytes[0] & 15) + 1, bytes[1], bytes[2]);
        return true;
      } : null;
    };
    scenesRef.current = new Scenes(initialScenes.project, () => iacSender.current(), opzSender,
      message => { setNotice(message); refresh(); }, () => {
        try { localStorage.setItem(sceneKey, JSON.stringify({ version: 1, project: scenesRef.current?.project })); }
        catch {
          const error = 'Could not save the NM2 scene project; changes will not persist.';
          sceneErrorRef.current = error;
          setSceneError(error);
        }
        refresh();
      });
    engine.assignments = { ...initialScenes.project.assignments };
  }
  const scenes = scenesRef.current;
  const tiltRef = useRef<Tilt | null>(null);
  if (!tiltRef.current) tiltRef.current = new Tilt(() => iacSender.current(), () => {
    const send = drumSender.current();
    return send ? (bytes: number[]) => {
      if (!send(bytes)) return false;
      sync.recordSent((bytes[0] & 15) + 1, bytes[1], bytes[2]);
      return true;
    } : null;
  }, () => filtersRef.current, message => { setNotice(message); refresh(); }, refresh);
  const tilt = tiltRef.current;
  useEffect(() => { document.documentElement.dataset.theme = selected.theme; }, [selected.theme]);
  const saveKits = useCallback((next: Kits) => {
    if (projectErrorRef.current) {
      setNotice('Cannot change drum kits while the stored project is invalid or unreadable.');
      return false;
    }
    kitsRef.current = next;
    setKits(next);
    try { localStorage.setItem(projectKey, JSON.stringify({ version: 1, kits: next })); }
    catch {
      const error = 'Could not save the NM2 project; changes will not persist.';
      projectErrorRef.current = error;
      setProjectError(error);
    }
    return true;
  }, []);
  const saveFxKits = useCallback((next: FxKits) => {
    if (fxErrorRef.current) {
      setNotice('Cannot change FX kits while the stored FX project is invalid or unreadable.');
      return false;
    }
    fxKitsRef.current = next;
    setFxKits(next);
    try { localStorage.setItem(fxKey, JSON.stringify({ version: 1, kits: next })); }
    catch {
      const error = 'Could not save the NM2 FX project; changes will not persist.';
      fxErrorRef.current = error;
      setFxError(error);
    }
    return true;
  }, []);

  const process = useCallback((event: NonNullable<ReturnType<typeof decode>>) => {
    const previousMode = engine.mode;
    const previousMessage = engine.message;
    const previousAssignments = { ...engine.assignments };
    const before = [...engine.held];
    const startRepeat = (button: number, latched: boolean) => {
      if (transport.current !== 'running' || clockPosition.current === null) {
        setNotice('Start the OP-Z sequencer to synchronize note repeat.');
      } else if (bpm.current === null) {
        setNotice('Waiting for a stable OP-Z MIDI clock to synchronize note repeat.');
      } else repeat.start(button, latched);
    };
    if (sync.isRunning && (event.type === 'encoder' || event.type === 'tilt' ||
      (event.type === 'button' && event.down && typeof event.control === 'number'))) {
      sync.cancel('OP-Z sync cancelled by controller input. Check the OP-Z pattern manually.');
    }
    if (event.type === 'button' && !event.down) {
      if (typeof event.control === 'number') {
        muteButtons.delete(event.control);
        kitButtons.delete(event.control);
        resetButtons.delete(event.control);
        fx.release(event.control);
        if (repeat.isActive(event.control)) {
          if (!repeat.isLatched(event.control)) repeat.stop(event.control);
        } else drums.release(event.control);
      } else if (event.control === 'ALT') repeat.stopMomentary();
    }
    engine.input(event);
    if (engine.syncRequested) {
      engine.syncRequested = false;
      if (!outputRef.current || !feedbackInput) {
        setNotice('Select connected OP-Z input and output ports before syncing.');
      } else {
        tilt.context([], false);
        if (tilt.reset() && fx.releaseAll() && scenes.release()) {
          sync.start();
          if (sync.isRunning) { tilt.invalidate(); fx.invalidate(); scenes.invalidate(); }
        }
      }
    } else if (previousMode !== engine.mode) {
      sync.cancel();
      repeat.stopAll();
      drums.releaseAll();
      fx.releaseAll();
      if (previousMode === 'C1') { tilt.context([], false); tilt.reset(); }
      if (previousMode === 'C4') { scenes.release(); scenes.enabled = false; }
      if (engine.mode === 'C4' && outputRef.current && feedbackInput && iacSender.current() &&
          !sceneErrorRef.current && !tilt.hasPending && !fx.hasPending) {
        scenes.enabled = true;
        scenes.apply();
      }
      muteButtons.clear();
      kitButtons.clear();
      resetButtons.clear();
    } else if (engine.message !== previousMessage) {
      setNotice(engine.message);
    }
    if (engine.mode === 'C4' && previousMode === 'C4') {
      for (const side of ['L', 'R'] as const) {
        if (previousAssignments[side] !== engine.assignments[side]) {
          if (sceneErrorRef.current) {
            engine.assignments[side] = previousAssignments[side];
            setNotice('Cannot change scenes while the stored scene project is invalid or unreadable.');
          } else scenes.assign(side, engine.assignments[side]);
        }
      }
      if (engine.sceneCleared !== null) {
        if (sceneErrorRef.current) setNotice('Cannot change scenes while the stored scene project is invalid or unreadable.');
        else scenes.clear(engine.sceneCleared);
        engine.sceneCleared = null;
      }
      if (event.type === 'button' && typeof event.control === 'number') {
        if (event.control === 1 || event.control === 4) {
          if (event.down && !before.includes('ALT') && !before.some(control => typeof control === 'number')) {
            scenes.begin(event.control === 1 ? 'L' : 'R', performance.now());
          } else scenes.end();
        } else if (event.down) scenes.end();
      } else if (event.type === 'button' && event.control === 'ALT' && event.down) scenes.end();
    }
    if (event.type === 'button' && event.down && event.control === 'C1' && before.includes('ALT')) {
      if (tilt.reset()) setNotice('All mixer virtual faders reset.');
    } else if (event.type === 'button' && event.down && typeof event.control === 'number' &&
      engine.mode === 'C1' && before.includes('ALT') && !before.includes(event.control)) {
      resetButtons.add(event.control);
      if (tilt.reset([1, 2, 3, 4, 5, 6, 7, 8, 13, 14, 15, 16][event.control - 1])) {
        setNotice('Track virtual faders reset.');
      }
    } else if (event.type === 'button' && event.down && typeof event.control === 'number' &&
      engine.mode === 'C1' && before.includes('C1') && !before.includes('ALT') &&
      !before.includes(event.control) && event.control <= 10) {
      muteButtons.add(event.control);
      const output = outputRef.current;
      if (!output || output.state !== 'connected') setNotice('Select a connected OP-Z output before selecting a mute group.');
      else {
        try {
          output.send([0xb0, 55, event.control - 1]);
          setNotice(`Mute group ${event.control} sent.`);
        } catch { setNotice('Could not send mute group selection.'); }
      }
    } else if (event.type === 'button' && event.down && typeof event.control === 'number' &&
        engine.mode === 'C2' && !before.includes(event.control)) {
      if (before.includes('C2')) {
        repeat.stopAll();
        drums.releaseAll();
        kitButtons.add(event.control);
        drums.kit = event.control - 1;
        setNotice(`Drum kit ${event.control} selected.`);
      } else if (repeat.isLatched(event.control)) {
        repeat.stop(event.control);
        setNotice('Latched drum repeat stopped.');
      } else if (before.includes('ALT')) {
        startRepeat(event.control, false);
      } else {
        drums.trigger(event.control, kitsRef.current[drums.kit][event.control - 1], drumSender.current());
      }
    } else if (event.type === 'button' && event.down && typeof event.control === 'number' &&
      engine.mode === 'C3' && before.includes('C3') && !before.includes(event.control)) {
      if (fx.releaseAll()) {
        kitButtons.add(event.control);
        fx.kit = event.control - 1;
        setNotice(`FX kit ${event.control} selected.`);
      }
    } else if (event.type === 'button' && event.control === 'ALT' && event.down &&
      engine.mode === 'C2' && before.some(control => typeof control === 'number')) {
      for (const control of before) if (typeof control === 'number') startRepeat(control, true);
    }
    const encoderDelta = event.type === 'encoder' ? encoders.update(event.encoder, event.value) : null;
    if (event.type === 'encoder' && encoderDelta !== null && encoderDelta !== 0) {
      const delta = encoderDelta;
      showEncoderDirection(event.encoder, delta);
      const tracks = before.filter((control): control is number => typeof control === 'number' &&
        !muteButtons.has(control) && !kitButtons.has(control) && !resetButtons.has(control));
      const sendControl = (channel: number, cc: number) => {
        const base = tilt.baseValue(channel, cc);
        if (base === undefined) {
          setNotice(`Observe OP-Z parameter ${channel}:${cc} before adjusting it.`);
          return false;
        }
        const value = clamp(base + delta, 0, 127);
        if (!tilt.setBase(channel, cc, value)) return false;
        fx.observe(new Uint8Array([0xb0 + channel - 1, cc, value]));
        return true;
      };
      if (engine.mode === 'C2' && before.includes('ALT')) {
        if (event.encoder === 'L') {
          repeat.adjustSpeed(delta);
          setNotice(`Repeat subdivision ${repeat.subdivision}.`);
        } else {
          repeat.adjustGroove(delta);
          setNotice(`Repeat groove ${Math.round(repeat.groove * 100)}%.`);
        }
      } else if (engine.mode === 'C1' && tracks.length && !before.includes('ALT')) {
        const trackNumbers = [1, 2, 3, 4, 5, 6, 7, 8, 13, 14, 15, 16];
        for (const track of tracks) {
          const mapping = filtersRef.current[track - 1];
          const cc = before.includes('C1') ? (event.encoder === 'L' ? mapping.lpf : mapping.hpf) :
            (event.encoder === 'L' ? 15 : 16);
          if (cc === null) { setNotice(`Assign the ${event.encoder === 'L' ? 'LPF' : 'HPF'} CC for track ${trackNumbers[track - 1]} in settings.`); continue; }
          if (scenes.hasPending || fx.hasPending) { setNotice('Restore pending FX and scenes before adjusting the mixer.'); break; }
          const channel = trackNumbers[track - 1];
          const sent = tilt.adjustRelative(channel, cc, delta * mixerSpeedRef.current);
          const base = tilt.baseValue(channel, cc);
          if (base !== undefined) fx.observe(new Uint8Array([0xb0 + channel - 1, cc, base]));
          if (!sent) break;
        }
      } else if (engine.mode === 'C5' && tracks.length === 0 && !before.includes('C5') && !before.includes('ALT')) {
        const cc = engine.guitar[event.encoder];
        if (tilt.hasPending || fx.hasPending || scenes.hasPending) setNotice('Restore pending mixer, FX and scenes before sending guitar CCs.');
        else if (cc !== null) sendControl(engine.channel, cc);
      } else if (engine.mode === 'C2' && tracks.length && !before.includes('C2') && !before.includes('ALT')) {
        const previousKit = kitsRef.current[drums.kit];
        const next = kitsRef.current.map((kit, kitIndex) => kitIndex !== drums.kit ? kit :
          kit.map((pad, index) => !tracks.includes(index + 1) ? pad : {
            ...pad,
            ...(event.encoder === 'L' ? { velocity: clamp(pad.velocity + delta, 1, 127) } :
              { duration: adjustDuration(pad.duration, delta) }),
          }));
        const now = performance.now();
        if (saveKits(next) && transport.current === 'stopped' &&
            (lastDrumAudition.current === null || now - lastDrumAudition.current >= 400)) {
          let auditioned = false;
          for (const track of tracks) {
            const previous = previousKit[track - 1];
            const pad = next[drums.kit][track - 1];
            if (pad.note === null || repeat.isActive(track) ||
                (pad.velocity === previous.velocity && pad.duration === previous.duration)) continue;
            if (drums.release(track) && drums.trigger(track, pad, drumSender.current())) auditioned = true;
          }
          if (auditioned) lastDrumAudition.current = now;
        }
      } else if (engine.mode === 'C3' && tracks.length && !before.includes('C3') && !before.includes('ALT')) {
        if (tilt.hasPending || scenes.hasPending) {
          setNotice('Restore pending mixer and scenes before adjusting FX.');
          refresh();
          return;
        }
        const sender = drumSender.current();
        const tracked = sender ? (bytes: number[]) => {
          if (!sender(bytes)) return false;
          sync.recordSent((bytes[0] & 15) + 1, bytes[1], bytes[2]);
          return true;
        } : null;
        for (const track of tracks) {
          const pad = fxKitsRef.current[fx.kit][track - 1];
          if (event.encoder === 'L' && fxErrorRef.current) {
            setNotice('Cannot change FX kits while the stored FX project is invalid or unreadable.');
            break;
          }
          if (pad.cc === null) { setNotice(`FX kit ${fx.kit + 1}, button ${track} has no CC assigned.`); break; }
          const current = fx.current(track, pad, event.encoder);
          if (current === undefined) { setNotice('Move the OP-Z parameter or use L first so its restoration value is known.'); break; }
          const value = clamp(current + delta, 0, 127);
          if (!fx.adjust(track, pad, event.encoder, value, tracked)) break;
          if (event.encoder === 'L') {
            tilt.rememberBase(pad.channel, pad.cc, value);
            const next = fxKitsRef.current.map((kit, kitIndex) => kitIndex !== fx.kit ? kit :
              kit.map((item, index) => index === track - 1 ? { ...item, value } : item));
            if (!saveFxKits(next)) break;
          }
        }
      } else if (engine.mode === 'C4' && event.encoder === 'R' &&
        tracks.length === 0 && !before.includes('C4') && !before.includes('ALT')) {
        if (sceneErrorRef.current) setNotice('Cannot change scenes while the stored scene project is invalid or unreadable.');
        else scenes.move(clamp(scenes.project.position + delta, 0, 127));
      }
    }
    if (event.type === 'tilt' && engine.mode === 'C1') {
      tilt.input(event.axis, event.value, calibration);
    }
    const tiltTracks = engine.held.filter((control): control is number =>
      typeof control === 'number' && !muteButtons.has(control) && !kitButtons.has(control) && !resetButtons.has(control));
    tilt.context(tiltTracks, engine.mode === 'C1' && !mixerErrorRef.current &&
      !engine.held.includes('ALT') && !engine.held.includes('C1') && !sync.isRunning && !fx.hasPending && !scenes.hasPending);
    refresh();
  }, [engine, encoders, showEncoderDirection, refresh, sync, feedbackInput, drums, repeat, saveKits, saveFxKits, muteButtons, kitButtons, resetButtons, fx, scenes, tilt]);

  const receive = useCallback((data: Uint8Array) => {
    const event = decode(data);
    if (event) process(event);
  }, [process]);

  useEffect(() => {
    if (!access) return;
    const update = () => {
      setPorts(Array.from(access.inputs.values()).filter(port => port.state === 'connected'));
      setOutputs(Array.from(access.outputs.values()).filter(port => port.state === 'connected'));
    };
    access.onstatechange = update;
    update();
    return () => { access.onstatechange = null; };
  }, [access]);

  useEffect(() => {
    if (!access) return;
    const timers = encoderTimers.current;
    const input = nm2Input;
    engine.clearHeld();
    refresh();
    if (!input) {
      setNotice(selected.inputId ? 'Selected NM2 input is disconnected. Waiting for it to reconnect.' : 'Waiting for an NM2 input.');
      return;
    }
    input.onmidimessage = event => {
      if (event.data) receive(event.data);
    };
    if (engine.mode === 'C4' && feedbackInput && iacSender.current() &&
      outputRef.current && !sceneErrorRef.current && !tilt.hasPending && !fx.hasPending) scenes.enabled = true;
    setNotice(`Listening to ${input.name || 'unnamed input'}.`);
    return () => {
      input.onmidimessage = null;
      encoders.reset();
      for (const side of ['L', 'R'] as const) {
        if (timers[side] !== null) clearTimeout(timers[side]);
        timers[side] = null;
      }
      setEncoderDirections({ L: 0, R: 0 });
      engine.clearHeld();
      muteButtons.clear();
      kitButtons.clear();
      resetButtons.clear();
      sync.cancel();
      repeat.stopAll();
      drums.releaseAll();
      fx.releaseAll();
      scenes.release();
      scenes.enabled = false;
      tilt.context([], false);
      tilt.reset();
      tilt.invalidate();
    };
  }, [access, nm2Input, selected.inputId, feedbackInput, engine, encoders, receive, refresh, sync, drums, repeat, muteButtons, kitButtons, resetButtons, fx, scenes, tilt]);

  useEffect(() => {
    if (!access) return;
    const input = feedbackInput;
    if (!input) {
      sync.disconnect();
      if (selected.feedbackId && selected.feedbackId === selected.inputId) setNotice('Choose separate NM2 and OP-Z inputs.');
      return;
    }
    input.onmidimessage = event => {
      if (event.data) {
        const data = event.data;
        const [status, note, velocity] = data;
        if (data.length === 1 && status === 0xf8) {
          const detected = tempo.clock(event.timeStamp);
          const nextBpm = detected !== null && Number.isFinite(detected) && detected > 0 ? detected : null;
          if (bpm.current !== nextBpm) { bpm.current = nextBpm; refresh(); }
          if (transport.current === 'running' && clockPosition.current !== null) {
            if (nextBpm !== null) repeat.pulse(clockPosition.current, nextBpm, event.timeStamp);
            clockPosition.current++;
          }
          forwardIac(data);
          return;
        }
        if (data.length === 1 && (status === 0xfa || status === 0xfb || status === 0xfc)) {
          repeat.stopAll();
          tempo.reset();
          bpm.current = null;
          if (status === 0xfa) clockPosition.current = 0;
          transport.current = status === 0xfc ? 'stopped' : 'running';
        } else if (data.length === 3 && status === 0xf2 && note <= 127 && velocity <= 127) {
          clockPosition.current = (note + velocity * 128) * 6;
        }
        sync.receive(data);
        fx.observe(data);
        const tiltForwarded = tilt.observe(data);
        const held = engine.held.filter((control): control is number => typeof control === 'number');
        if (engine.mode === 'C2' && data.length === 3 && status >= 0x90 && status <= 0x9f &&
            note <= 127 && velocity > 0 && velocity <= 127) {
          const buttons = held.filter(button => !kitButtons.has(button));
          if (buttons.length && transport.current !== 'stopped') {
            setNotice('Stop the OP-Z sequencer and enable MIDI clock output to learn notes.');
          } else if (buttons.length) {
            const channel = (status & 15) + 1;
            const changed = buttons.filter(button => {
              const pad = kitsRef.current[drums.kit][button - 1];
              return pad.note !== note || pad.channel !== channel;
            });
            if (changed.length && projectErrorRef.current) {
              setNotice('Cannot change drum kits while the stored project is invalid or unreadable.');
            } else if (changed.length) {
              const released = changed.filter(button => drums.release(button));
              if (released.length) {
                const next = kitsRef.current.map((kit, kitIndex) => kitIndex !== drums.kit ? kit :
                  kit.map((pad, index) => released.includes(index + 1) ? { ...pad, note, channel } : pad));
                if (saveKits(next) && released.length === changed.length) {
                  setNotice(`Learned note ${note} on channel ${channel} for ${released.length === 1 ? `button ${released[0]}` : `buttons ${released.join(', ')}`}.`);
                }
              }
            }
          }
        }
        const editing = engine.mode === 'C4' && !engine.held.includes('ALT') &&
          held.length === 1 && (held[0] === 1 || held[0] === 4) && !sceneErrorRef.current && scenes.enabled;
        scenes.observe(data, performance.now(), editing);
        const sceneForwarded = !tiltForwarded && scenes.forward(data);
        if (!tiltForwarded && !sceneForwarded) forwardIac(data);
        refresh();
      }
    };
    if (engine.mode === 'C4' && outputRef.current && iacSender.current() && !sceneErrorRef.current &&
      !tilt.hasPending && !fx.hasPending) scenes.enabled = true;
    return () => { input.onmidimessage = null; transport.current = 'unknown'; tempo.reset(); bpm.current = null; clockPosition.current = null; repeat.stopAll(); fx.releaseAll(); fx.invalidate(); scenes.release(); scenes.invalidate(); scenes.enabled = false; tilt.context([], false); tilt.reset(); tilt.invalidate(); sync.disconnect(); };
  }, [access, feedbackInput, selected.feedbackId, selected.inputId, sync, refresh, fx, scenes, engine, tilt, kitButtons, drums, repeat, tempo, saveKits, forwardIac]);

  useEffect(() => {
    if (!access || !feedbackInput) return;
    const timer = setInterval(() => {
      if (tempo.expire(performance.now())) {
        bpm.current = null;
        if (transport.current === 'running') clockPosition.current = null;
        if (repeat.hasActive) setNotice('OP-Z MIDI clock stopped; note repeat was released. Restart the sequencer to resynchronize.');
        repeat.stopAll();
        refresh();
      }
    }, 50);
    return () => clearInterval(timer);
  }, [access, feedbackInput, tempo, repeat, refresh]);

  useEffect(() => {
    if (!opzOutput) sync.disconnect();
    else {
      drums.releaseAll();
      fx.releaseAll();
      scenes.release();
      tilt.reset();
      if (engine.mode === 'C4' && feedbackInput && iacSender.current() &&
        !sceneErrorRef.current && !tilt.hasPending && !fx.hasPending && !scenes.hasPending) scenes.enabled = true;
    }
    return () => { repeat.stopAll(); drums.releaseAll(); fx.releaseAll(); fx.invalidate(); scenes.release(); scenes.invalidate(); scenes.enabled = false; tilt.context([], false); tilt.reset(); tilt.invalidate(); sync.disconnect(); };
  }, [opzOutput, feedbackInput, selected.outputId, selected.feedbackId, selected.inputId, sync, drums, repeat, fx, scenes, engine, tilt]);

  useEffect(() => {
    if (iacOutput && iacOutput.id !== selected.outputId) {
      if (tilt.hasPending) tilt.reset();
      if (scenes.hasPending) scenes.release();
      if (engine.mode === 'C4' && feedbackInput && outputRef.current &&
          !sceneErrorRef.current && !tilt.hasPending && !fx.hasPending && !scenes.hasPending) {
        scenes.enabled = true;
        scenes.apply();
      }
    }
    return () => { tilt.context([], false); tilt.reset(); scenes.enabled = false; scenes.release(); };
  }, [iacOutput, selected.outputId, feedbackInput, tilt, scenes, engine, fx]);

  const enableMidi = useCallback(async () => {
    if (!navigator.requestMIDIAccess) {
      setNotice('Web MIDI is unavailable. Use Chrome or Edge on localhost or HTTPS.');
      return;
    }
    if (midiRequest.current) return;
    setRequestingMidi(true);
    try {
      midiRequest.current = navigator.requestMIDIAccess();
      setAccess(await midiRequest.current);
    } catch (error) {
      midiRequest.current = null;
      setNotice(`MIDI access failed: ${error instanceof Error ? error.message : String(error)}`);
    } finally {
      setRequestingMidi(false);
    }
  }, []);

  useEffect(() => { void enableMidi(); }, [enableMidi]);

  function saveSettings(next: SavedSettings) {
    setPreferences(next);
    try {
      localStorage.setItem(storageKey, JSON.stringify({ version: 1, ...next }));
      setStorageError('');
    } catch {
      setStorageError('Could not save NM2 settings; input selection will not persist.');
    }
  }
  function choosePort(key: 'inputId' | 'feedbackId' | 'outputId' | 'iacId', id: string) {
    saveSettings({ ...preferences, [key]: id });
  }

  function updatePad(index: number, patch: Partial<DrumPad>) {
    const next = kitsRef.current.map((kit, kitIndex) => kitIndex === drums.kit
      ? kit.map((pad, padIndex) => padIndex === index ? { ...pad, ...patch } : pad) : kit);
    saveKits(next);
  }
  function updateFxPad(index: number, patch: Partial<FxPad>) {
    if (!fx.releaseAll()) return;
    const next = fxKitsRef.current.map((kit, kitIndex) => kitIndex === fx.kit
      ? kit.map((pad, padIndex) => padIndex === index ? { ...pad, ...patch } : pad) : kit);
    saveFxKits(next);
  }
  function updateFilter(index: number, key: 'lpf' | 'hpf', value: number | null) {
    if (mixerErrorRef.current) {
      setNotice('Cannot change filters while mixer settings are invalid or unreadable.');
      return;
    }
    tilt.context([], false);
    if (!tilt.reset()) return;
    const next = filtersRef.current.map((item, itemIndex) => itemIndex === index ? { ...item, [key]: value } : item);
    filtersRef.current = next;
    setFilters(next);
    try { localStorage.setItem(mixerKey, JSON.stringify({ version: 1, filters: next })); }
    catch {
      const error = 'Could not save mixer settings; changes will not persist.';
      mixerErrorRef.current = error;
      setMixerError(error);
    }
  }
  function numberField(index: number, field: 'channel' | 'velocity' | 'duration', min: number, max: number) {
    const value = kits[drums.kit][index][field];
    return <input key={`${drums.kit}-${index}-${field}`} type="number" aria-label={`Button ${index + 1} ${field}`}
      min={min} max={max} defaultValue={value} onBlur={event => {
        const number = event.currentTarget.valueAsNumber;
        if (number === value) return;
        if (!Number.isInteger(number) || number < min || number > max) {
          event.currentTarget.value = String(value);
          setNotice(`${field} must be an integer from ${min} to ${max}.`);
        } else updatePad(index, { [field]: number });
      }} />;
  }

  function button(control: Control, down: boolean) {
    process({ type: 'button', control, down });
  }

  const heldTracks = engine.held.filter((c): c is number => typeof c === 'number' &&
    !muteButtons.has(c) && !kitButtons.has(c) && !resetButtons.has(c));
  const trackNumbers = [1, 2, 3, 4, 5, 6, 7, 8, 13, 14, 15, 16];
  // Revision triggers rendering after mutable engine updates.
  void revision;
  return (
    <main>
      <button className="settings-button" aria-label="Settings" onClick={() => setSettings(!settings)}>⚙</button>
      {settings && <section className="settings" role="dialog" aria-label="Settings">
        <h2>SETTINGS</h2>
        <button onClick={() => setSettings(false)}>Close</button>
        <label>Theme
          <select value={preferences.theme} onChange={event => saveSettings({ ...preferences, theme: event.target.value === 'light' ? 'light' : 'dark' })}>
            <option value="dark">Dark</option>
            <option value="light">Light</option>
          </select>
        </label>
        <button onClick={enableMidi} disabled={!!access || requestingMidi}>{access ? 'MIDI enabled' : requestingMidi ? 'Enabling MIDI…' : 'Enable MIDI'}</button>
        <label>NM2 input
          <select value={preferences.inputId} disabled={!access} onChange={event => choosePort('inputId', event.target.value)}>
            <option value="">Automatic{nm2Input && !preferences.inputId ? `: ${nm2Input.name}` : ''}</option>
            {preferences.inputId && !nm2Input && <option value={preferences.inputId}>Selected input (disconnected)</option>}
            {ports.map(port => <option key={port.id} value={port.id}>{port.name || 'Unnamed input'}</option>)}
          </select>
        </label>
        <label>OP-Z feedback input
          <select value={preferences.feedbackId} disabled={!access} onChange={event => choosePort('feedbackId', event.target.value)}>
            <option value="">Automatic{feedbackInput && !preferences.feedbackId ? `: ${feedbackInput.name}` : ''}</option>
            {preferences.feedbackId && !feedbackInput && <option value={preferences.feedbackId}>Selected input (disconnected)</option>}
            {ports.filter(port => port.id !== selected.inputId).map(port => <option key={port.id} value={port.id}>{port.name || 'Unnamed input'}</option>)}
          </select>
        </label>
        <label>OP-Z output
          <select value={preferences.outputId} disabled={!access} onChange={event => choosePort('outputId', event.target.value)}>
            <option value="">Automatic{opzOutput && !preferences.outputId ? `: ${opzOutput.name}` : ''}</option>
            {preferences.outputId && !opzOutput && <option value={preferences.outputId}>Selected output (disconnected)</option>}
            {outputs.map(port => <option key={port.id} value={port.id}>{port.name || 'Unnamed output'}</option>)}
          </select>
        </label>
        <label>IAC output
          <select value={preferences.iacId} disabled={!access} onChange={event => choosePort('iacId', event.target.value)}>
            <option value="">Automatic{iacOutput && !preferences.iacId ? `: ${iacOutput.name}` : ''}</option>
            {preferences.iacId && !iacOutput && <option value={preferences.iacId}>Selected output (disconnected)</option>}
            {preferences.iacId && iacOutput?.id === selected.outputId && <option value={preferences.iacId}>Selected output (same as OP-Z)</option>}
            {outputs.filter(port => port.id !== selected.outputId).map(port => <option key={port.id} value={port.id}>{port.name || 'Unnamed output'}</option>)}
          </select>
        </label>
        {iacOutput && iacOutput.id === selected.outputId && <p className="subtle">Choose separate OP-Z and IAC outputs.</p>}
        <p>Sync overwrites project 10, pattern 16. Successful sends do not confirm a pattern switch.</p>
        <p>Observed working pattern: {sync.pattern === null ? 'none' : `project ${Math.floor(sync.pattern / 16) + 1}, pattern ${sync.pattern % 16 + 1}`}</p>
        <label>C1 encoder speed
          <select value={preferences.mixerSpeed} onChange={event => saveSettings({ ...preferences, mixerSpeed: Number(event.target.value) })}>
            {Array.from({ length: 8 }, (_, index) => <option key={index + 1} value={index + 1}>{index + 1}×</option>)}
          </select>
        </label>
        <h3>MIXER FILTER CCS</h3>
        <p>Map LPF and HPF per track. Hold a track first, then C1; L controls LPF and R controls HPF. Unassigned filters send nothing.</p>
        <div className="kit-editor">
          <div className="filter-row kit-head" aria-hidden="true"><span>TRACK</span><span>LPF</span><span>HPF</span></div>
          {filters.map((filter, index) => <div className="filter-row" key={index}>
            <span>{[1, 2, 3, 4, 5, 6, 7, 8, 13, 14, 15, 16][index]}</span>
            {(['lpf', 'hpf'] as const).map(key => <select key={key} aria-label={`Track ${[1, 2, 3, 4, 5, 6, 7, 8, 13, 14, 15, 16][index]} ${key.toUpperCase()} CC`} value={filter[key] ?? ''}
              onChange={event => updateFilter(index, key, event.target.value === '' ? null : Number(event.target.value))}>
              <option value="">—</option>{Array.from({ length: 16 }, (_, cc) => <option key={cc + 1} value={cc + 1}>{cc + 1}</option>)}
            </select>)}
          </div>)}
        </div>
        <h3>DRUM KIT {drums.kit + 1}</h3>
        <p>Hold C2 and press a button to select a kit. To learn a note, stop the OP-Z sequencer, hold a drum button and play an OP-Z note. MIDI clock output must be enabled.</p>
        <p>Repeat follows OP-Z MIDI clock while the sequencer is running. ALT before a drum button repeats while both are held; button before ALT latches until that button is pressed again.</p>
        <button onClick={() => {
          repeat.stopAll(); drums.releaseAll(); fx.releaseAll(); scenes.enabled = false; scenes.release();
          tilt.context([], false); tilt.reset();
          if (engine.mode === 'C4' && outputRef.current && iacSender.current() && ports.some(port => port.id === selected.feedbackId && port.id !== selected.inputId) &&
              !sceneErrorRef.current && !tilt.hasPending && !fx.hasPending && !scenes.hasPending) scenes.enabled = true;
        }}>Release notes, FX, scenes and tilt</button>
        <div className="kit-editor">
          <div className="kit-row kit-head" aria-hidden="true"><span>BTN</span><span>NOTE</span><span>CH</span><span>VEL</span><span>MS</span></div>
          {kits[drums.kit].map((pad, index) => <div key={index} className="kit-row">
            <span>{index + 1}</span>
            <select aria-label={`Button ${index + 1} note`} value={pad.note ?? ''} onChange={event => updatePad(index, { note: event.target.value === '' ? null : Number(event.target.value) })}>
              <option value="">—</option>
              {Array.from({ length: 128 }, (_, note) => <option key={note} value={note}>{note}</option>)}
            </select>
            {numberField(index, 'channel', 1, 16)}
            {numberField(index, 'velocity', 1, 127)}
            {numberField(index, 'duration', minDrumDuration, maxDrumDuration)}
          </div>)}
        </div>
        <p>Columns: button, note, MIDI channel, velocity, duration in ms.</p>
        <h3>FX KIT {fx.kit + 1}</h3>
        <p>Hold C3 and press a button to select a kit. Assign a channel and CC; FX is sent when an encoder is moved while the button is held.</p>
        <div className="kit-editor">
          <div className="fx-row kit-head" aria-hidden="true"><span>BTN</span><span>CC</span><span>CH</span><span>SAVED</span></div>
          {fxKits[fx.kit].map((pad, index) => <div key={index} className="fx-row">
            <span>{index + 1}</span>
            <select aria-label={`FX button ${index + 1} CC`} value={pad.cc ?? ''} onChange={event => updateFxPad(index, { cc: event.target.value === '' ? null : Number(event.target.value) })}>
              <option value="">—</option>
              {Array.from({ length: 127 }, (_, value) => <option key={value + 1} value={value + 1}>{value + 1}</option>)}
            </select>
            <input key={`${fx.kit}-${index}-channel`} type="number" aria-label={`FX button ${index + 1} channel`} min="1" max="16" defaultValue={pad.channel} onBlur={event => {
              const value = event.currentTarget.valueAsNumber;
              if (!Number.isInteger(value) || value < 1 || value > 16) { event.currentTarget.value = String(pad.channel); setNotice('FX channel must be an integer from 1 to 16.'); }
              else if (value !== pad.channel) updateFxPad(index, { channel: value });
            }} />
            <span>{pad.value}</span>
          </div>)}
        </div>
        <p>Select only one USB or Bluetooth input to avoid duplicate gestures. Device mappings must be verified with the MIDI checker.</p>
        <p>See the manual for the separate MIDI checker and verification checklist.</p>
      </section>}
      <div className="layout">
        <section className="controller-column" aria-label="NM2 controller">
          <div className="device">
            <i className="screw top-left" /><i className="screw top-right" /><i className="screw bottom-left" /><i className="screw bottom-right" />
            <div className="top-controls">
              <EncoderArrows side="L" direction={encoderDirections.L} />
              <svg className="arrows" viewBox="0 0 64 64" role="img" aria-label="Tilt directions">
                <path d="M32 2 22 13h6v12h8V13h6z" fillOpacity={Math.max(0, tilt.velocity.Y)} />
                <path d="M32 62 22 51h6V39h8v12h6z" fillOpacity={Math.max(0, -tilt.velocity.Y)} />
                <path d="M2 32 13 22v6h12v8H13v6z" fillOpacity={Math.max(0, -tilt.velocity.X)} />
                <path d="M62 32 51 22v6H39v8h12v6z" fillOpacity={Math.max(0, tilt.velocity.X)} />
              </svg>
              <EncoderArrows side="R" direction={encoderDirections.R} />
            </div>
            <div className="button-grid">
              {controls.map((control, index) => {
                const label = typeof control === 'string' ? control :
                  engine.mode === 'C4' ? (control === 1 ? 'L' : control === 4 ? 'R' : '−') : '';
                return <button key={index} className={engine.held.includes(control) ? 'held' : ''}
                  aria-label={typeof control === 'number' ? `Button ${control}` : control}
                  aria-pressed={engine.held.includes(control)}
                  onPointerDown={event => { event.currentTarget.setPointerCapture(event.pointerId); button(control, true); }}
                  onPointerUp={() => button(control, false)}
                  onPointerCancel={() => button(control, false)}
                  onLostPointerCapture={() => button(control, false)}
                  onKeyDown={event => { if (!event.repeat && (event.key === ' ' || event.key === 'Enter')) { event.preventDefault(); keyboardHeld.add(control); button(control, true); } }}
                  onKeyUp={event => { if (event.key === ' ' || event.key === 'Enter') { event.preventDefault(); keyboardHeld.delete(control); button(control, false); } }}
                  onBlur={() => { if (keyboardHeld.delete(control)) button(control, false); }}
                >{label}{engine.mode === 'C2' && typeof control === 'number' && repeat.isActive(control) && <RepeatMarker />}</button>;
              })}
            </div>
          </div>
          <div className="hints">{hints[engine.mode].map(([key, text]) => <div key={key}><span>{key}</span> {text}</div>)}</div>
        </section>
        <section className="state" aria-label="Current state">
          {engine.mode === 'C1' && heldTracks.length > 0 && <>
            <h2>TRACKS</h2><div className="tracks" style={{ gridTemplateColumns: `auto repeat(${heldTracks.length}, minmax(36px, auto))` }}><div />
              {heldTracks.map(track => <b key={track}>{trackNumbers[track - 1]}</b>)}
              <span>PAN</span>{heldTracks.map(track => <Dial key={track} label={`Track ${trackNumbers[track - 1]} pan`} value={tilt.output(trackNumbers[track - 1], 15) ?? tilt.baseValue(trackNumbers[track - 1], 15) ?? null} />)}
              <span>LEVEL</span>{heldTracks.map(track => <Dial key={track} label={`Track ${trackNumbers[track - 1]} level`} value={tilt.output(trackNumbers[track - 1], 16) ?? tilt.baseValue(trackNumbers[track - 1], 16) ?? null} />)}
            </div>
          </>}
          {engine.mode === 'C2' && <>
            <h2>DRUM KIT {drums.kit + 1}</h2>
            <div className="repeat-settings" aria-label="Note repeat">
              <span>REPEAT {repeat.subdivision}</span><span>GROOVE {Math.round(repeat.groove * 100)}%</span><span>BPM {bpm.current ?? '—'}</span>
            </div>
            <div className="drum-slots">
              {kits[drums.kit].map((pad, index) => <div key={index}
                className={`drum-slot${heldTracks.includes(index + 1) ? ' held' : ''}`}
                role="group" aria-label={`Kit slot ${index + 1}`}>
                {repeat.isActive(index + 1) && <RepeatMarker />}
                <span className="drum-slot-number">{index + 1}</span>
                <span>{pad.note === null ? '—' : `${pad.channel}:${noteName(pad.note)}`}</span>
                <span>{pad.velocity}</span>
                <span>{pad.duration} ms</span>
              </div>)}
            </div>
          </>}
          {engine.mode === 'C4' && <>
            <h2>CROSSFADE</h2>
            <div className="scene-labels"><span>L · {engine.assignments.L ? `SCENE ${engine.assignments.L}` : '—'}</span><span>R · {engine.assignments.R ? `SCENE ${engine.assignments.R}` : '—'}</span></div>
            <input className="crossfade" type="range" min="0" max="127" aria-label="Crossfade"
              value={scenes.project.position} onChange={event => {
                if (sceneErrorRef.current) setNotice('Cannot change scenes while the stored scene project is invalid or unreadable.');
                else scenes.move(Number(event.target.value));
              }} />
            {(!feedbackInput || !opzOutput || !iacOutput || iacOutput.id === outputId) && <p className="subtle">Connect OP-Z input, OP-Z output and a separate IAC output to use scenes.</p>}
          </>}
          {engine.mode === 'C5' && <>
            <h2>GUITAR</h2><p>MIDI CHANNEL {engine.channel}</p>
            <p>L &nbsp; {engine.guitar.L === null ? 'UNASSIGNED' : `CC ${engine.guitar.L}`}</p>
            <p>R &nbsp; {engine.guitar.R === null ? 'UNASSIGNED' : `CC ${engine.guitar.R}`}</p>
          </>}
        </section>
      </div>
      <footer><span>{engine.mode} {names[engine.mode]}</span></footer>
      <div className="message" role="status">{[storageError, projectError, fxError, sceneError, mixerError, notice].filter(Boolean).join(' ')}</div>
    </main>
  );
}
