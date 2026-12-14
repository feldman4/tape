import { useCallback, useEffect, useRef, useState } from 'react';
import { Engine, sceneButtons, type Mode } from './engine';
import { controls, decode, EncoderDeltas, type Control } from './input';
import { OpzSync, syncCompleteMessage } from './sync';
import { adjustDuration, Drums, emptyKits, maxDrumDuration, minDrumDuration, validKits, type DrumPad, type Kits } from './drums';
import { Repeat } from './repeat';
import { TempoDetector } from '../../opz-sampler/src/midi/tempo';
import { defaultSettings as defaultSamplerSettings } from '../../opz-sampler/src/sampler/settings';
import { Fx, emptyFxKits, validFxKits, type FxKits, type FxPad } from './fx';
import { Scenes, emptyScenes, removeExtraScenes, renumberScenes, validScenes, type SceneProject } from './scenes';
import { defaultFilters, emptyFilters, validFilters, type FilterMap } from './mixer';
import { Tilt, defaultCalibration } from './tilt';
import { Automation, emptyAutomation, validAutomation, type AutomationHistory } from './automation';

const storageKey = 'opz-nm2:settings:v1';
const projectKey = 'opz-nm2:project:v1';
const fxKey = 'opz-nm2:fx:v1';
const sceneKey = 'opz-nm2:scenes:v1';
const automationKey = 'opz-nm2:automation:v1';
const mixerKey = 'opz-nm2:mixer:v1';
const calibration = defaultCalibration();
const clamp = (value: number, min: number, max: number) => Math.max(min, Math.min(max, value));
const noteNames = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
const trackNames = ['kick', 'snare', 'perc', 'sample', 'bass', 'lead', 'arp', 'chord',
  'fx1', 'fx2', 'tape', 'master', 'perform', 'module', 'lights', 'motion'];
const trackNumbers = [1, 2, 3, 4, 5, 6, 7, 8, 13, 14, 15, 16];
const samplerDefaults = defaultSamplerSettings();
const samplerControls = [
  { label: 'OFF', name: 'Count-in off', note: samplerDefaults.countInOffNote },
  { label: 'ON', name: 'Count-in on', note: samplerDefaults.countInOnNote },
  { label: 'DEL', name: 'Delete', note: samplerDefaults.deleteNote },
  { label: 'TAKE', name: 'Finalize take', note: samplerDefaults.takeModeNote },
];
const muteDoubleTapWindow = 400;
const noteName = (note: number) => `${noteNames[note % 12]}${Math.floor(note / 12) - 1}`;
const names: Record<Mode, string> = {
  C1: 'MIXER', C2: 'DRUM KIT', C3: 'PERFORMANCE FX', C4: 'CROSSFADE', C5: 'GUITAR',
};
const hints: Record<Mode, [string, string][]> = {
  C1: [['ALT + BTN', 'MUTE GROUP'], ['TRK / C1 + ALT', 'MUTE'], ['TRK / C1 + ALT ×2', 'UNMUTE'], ['ALT + Y ↕', 'RESET FADERS'], ['XY', 'TILT']],
  C2: [['BTN', 'NOTE'], ['C2 + BTN', 'KIT'], ['ALT + BTN', 'REPEAT'], ['BTN + ALT', 'LATCH'], ['HOLD BTN + L', 'VELOCITY'], ['HOLD BTN + R', 'DURATION'], ['ALT + L', 'SPEED'], ['ALT + R', 'GROOVE']],
  C3: [['HOLD BTN', 'FX'], ['C3 + BTN', 'KIT'], ['HOLD BTN + L', 'DEPTH · PERMANENT'], ['HOLD BTN + R', 'DEPTH · WHILE HELD']],
  C4: [['HOLD SCENE', 'PREVIEW'], ['L + SCENE', 'ASSIGN L'], ['R + SCENE', 'ASSIGN R'], ['L + R / R + L', 'COPY'], ['ALT + SCENE', 'CLEAR'], ['ALT + L/R', 'UNASSIGN'], ['ENC 1 / 2', 'SLOW / FAST'], ['HOLD REC', 'RECORD'], ['TAP REC', 'UNDO / REDO'], ['PLAY / STOP', 'AUTOMATION']],
  C5: [['C5', 'CHANNEL 14 / 15 / 16'], ['OFF / ON', 'COUNT-IN'], ['DEL / TAKE', 'SAMPLER'], ['HOLD BTN + L/R', 'ASSIGN CC']],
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
      (value.version !== 1 && value.version !== 2 && value.version !== 3) ||
      !('project' in value) || !validScenes(value.project, value.version === 3 ? 8 : 10)) {
      return { project: emptyScenes(), error: 'Invalid scene project; saved scenes were not loaded or overwritten.' };
    }
    const project = value.version === 1 ? renumberScenes(value.project) :
      value.version === 2 ? removeExtraScenes(value.project) : value.project;
    if (value.version !== 3) {
      try { localStorage.setItem(sceneKey, JSON.stringify({ version: 3, project })); }
      catch { return { project, error: 'Could not save the migrated NM2 scene project.' }; }
    }
    return { project, error: '' };
  } catch {
    return { project: emptyScenes(), error: 'Could not read the NM2 scene project.' };
  }
}

function readAutomation(): { history: AutomationHistory; error: string } {
  try {
    const raw = localStorage.getItem(automationKey);
    if (!raw) return { history: emptyAutomation(), error: '' };
    const value: unknown = JSON.parse(raw);
    if (typeof value !== 'object' || value === null || !('version' in value) ||
        value.version !== 1 || !('history' in value) || !validAutomation(value.history)) {
      return { history: emptyAutomation(), error: 'Invalid crossfader automation; saved automation was not loaded or overwritten.' };
    }
    return { history: value.history, error: '' };
  } catch {
    return { history: emptyAutomation(), error: 'Could not read crossfader automation.' };
  }
}

function readFilters(): { filters: FilterMap; error: string } {
  try {
    const raw = localStorage.getItem(mixerKey);
    if (!raw) return { filters: defaultFilters(), error: '' };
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

function Dial({ label, base, offset }: { label: string; base: number | null; offset: number | null }) {
  const value = offset ?? base;
  if (value === null) return <span aria-label={`${label} unknown`}>—</span>;
  const angle = (amount: number) => `rotate(${amount / 127 * 270 - 135}deg)`;
  return <span className="dial" role="img" aria-label={`${label} ${value}${offset !== null && base !== null ? `, OP-Z base ${base}` : ''}`}>
    {offset !== null && base !== null && <span className="dial-base" style={{ transform: angle(base) }} />}
    <span style={{ transform: angle(value) }} />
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

function SceneOffsets({ scenes }: { scenes: Scenes }) {
  const project = scenes.project;
  const preview = scenes.previewedScene;
  const tracks = new Map<number, Map<number, Record<'L' | 'R', number | null>>>();
  for (const side of ['L', 'R'] as const) {
    const scene = preview === null ? project.assignments[side] : side === 'L' ? preview : null;
    if (scene === null) continue;
    for (const { channel, cc, offset } of project.scenes[scene - 1]) {
      let parameters = tracks.get(channel);
      if (!parameters) { parameters = new Map(); tracks.set(channel, parameters); }
      let offsets = parameters.get(cc);
      if (!offsets) { offsets = { L: null, R: null }; parameters.set(cc, offsets); }
      offsets[side] = offset;
    }
  }
  const format = (offset: number | null) => offset === null ? '—' : offset > 0 ? `+${offset}` : String(offset);
  if (!tracks.size) return <p className="subtle scene-empty">{preview === null ?
    'No offsets in assigned scenes.' : `Previewing scene ${preview}. No offsets in this scene.`}</p>;
  return <>
    {preview !== null && <p className="subtle">Previewing scene {preview}.</p>}
    <table className={`scene-offsets${preview === null ? ' scene-offsets--assigned' : ''}`} aria-label="Scene offsets">
    {preview === null && <colgroup><col /><col /><col /><col /></colgroup>}
    <thead><tr>{preview === null && <th scope="col">L</th>}
      <th scope="col" className="scene-track">TRACK</th><th scope="col" className="scene-cc">CC</th>
      <th scope="col">{preview === null ? 'R' : 'OFFSET'}</th></tr></thead>
    {[...tracks].sort(([a], [b]) => a - b).map(([track, parameters]) =>
      <tbody key={track}>
        {[...parameters].sort(([a], [b]) => a - b).map(([cc, offsets], index) =>
          <tr key={cc} className={!scenes.isFresh(track, cc) ? 'unobserved' : undefined}>
            {preview === null && <td>{format(offsets.L)}</td>}
            {index === 0 && <th scope="rowgroup" rowSpan={parameters.size}>{track} ({trackNames[track - 1]})</th>}
            <th scope="row" aria-label={`CC ${cc}${!scenes.isFresh(track, cc) ? ', not currently observed' : ''}`}>{cc}</th>
            <td>{format(preview === null ? offsets.R : offsets.L)}</td>
          </tr>)}
      </tbody>)}
    </table>
  </>;
}

export default function App() {
  const engine = useRef(new Engine()).current;
  const encoders = useRef(new EncoderDeltas()).current;
  const keyboardHeld = useRef(new Set<Control>()).current;
  const muteButtons = useRef(new Set<number>()).current;
  const kitButtons = useRef(new Set<number>()).current;
  const lastMuteTap = useRef<{ time: number; tracks: string } | null>(null);
  const resetTiltLatched = useRef(false);
  const initial = useRef(readSettings()).current;
  const initialProject = useRef(readKits()).current;
  const initialFx = useRef(readFxKits()).current;
  const initialScenes = useRef(readScenes()).current;
  const initialAutomation = useRef(readAutomation()).current;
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
    ports.find(port => /\bnm2(?:\s|$)/i.test(port.name ?? '') && !/\bbluetooth\b/i.test(port.name ?? '')) ??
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
  const [patternLog, setPatternLog] = useState('');
  const [storageError, setStorageError] = useState(initial.error);
  const [projectError, setProjectError] = useState(initialProject.error);
  const projectErrorRef = useRef(projectError);
  const [fxError, setFxError] = useState(initialFx.error);
  const fxErrorRef = useRef(fxError);
  const [sceneError, setSceneError] = useState(initialScenes.error);
  const sceneErrorRef = useRef(sceneError);
  const [automationError, setAutomationError] = useState(initialAutomation.error);
  const automationErrorRef = useRef(automationError);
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
  const resumeScenes = useRef<() => void>(() => {});
  const syncRef = useRef<OpzSync | null>(null);
  if (!syncRef.current) {
    syncRef.current = new OpzSync(bytes => {
      const output = outputRef.current;
      if (!output || output.state !== 'connected') return false;
      try { output.send(bytes); return true; } catch { return false; }
    }, message => {
      if (!syncRef.current?.isRunning) resumeScenes.current();
      setNotice(message);
      refresh();
    });
  }
  const sync = syncRef.current;
  const drumsRef = useRef<Drums | null>(null);
  if (!drumsRef.current) drumsRef.current = new Drums(message => { setNotice(message); refresh(); });
  const drums = drumsRef.current;
  const samplerNotesRef = useRef<Drums | null>(null);
  if (!samplerNotesRef.current) samplerNotesRef.current = new Drums(message => { setNotice(message); refresh(); }, 'sampler control');
  const samplerNotes = samplerNotesRef.current;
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
  const drumTargets = () => [
    { name: 'OP-Z', send: drumSender.current() },
    { name: 'IAC', send: iacSender.current() },
  ];
  const repeatRef = useRef<Repeat | null>(null);
  if (!repeatRef.current) repeatRef.current = new Repeat(drums,
    button => kitsRef.current[drums.kit][button - 1], drumTargets, undefined, refresh);
  const repeat = repeatRef.current;
  const fxRef = useRef<Fx | null>(null);
  if (!fxRef.current) fxRef.current = new Fx(message => { setNotice(message); refresh(); }, sync.state);
  const fx = fxRef.current;
  const tiltRef = useRef<Tilt | null>(null);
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
        try { localStorage.setItem(sceneKey, JSON.stringify({ version: 3, project: scenesRef.current?.project })); }
        catch {
          const error = 'Could not save the NM2 scene project; changes will not persist.';
          sceneErrorRef.current = error;
          setSceneError(error);
        }
        refresh();
      }, sync.state, (channel, cc) => tiltRef.current?.output(channel, cc) ?? null);
    engine.assignments = { ...initialScenes.project.assignments };
  }
  const scenes = scenesRef.current;
  const automationRef = useRef<Automation | null>(null);
  if (!automationRef.current) automationRef.current = new Automation(initialAutomation.history,
    position => scenes.move(position),
    history => {
      try { localStorage.setItem(automationKey, JSON.stringify({ version: 1, history })); }
      catch {
        const error = 'Could not save crossfader automation; changes will not persist.';
        automationErrorRef.current = error;
        setAutomationError(error);
      }
    }, message => { setNotice(message); refresh(); }, refresh);
  const automation = automationRef.current;
  const moveCrossfade = useCallback((position: number) => {
    if (position === scenes.project.position) return;
    automation.move(position);
    scenes.move(position);
  }, [automation, scenes]);
  useEffect(() => () => automation.stop(), [automation]);
  if (!tiltRef.current) tiltRef.current = new Tilt(() => iacSender.current() ? bytes => scenes.sendTilt(bytes) : null, () => {
    const send = drumSender.current();
    return send ? (bytes: number[]) => {
      if (!send(bytes)) return false;
      sync.recordSent((bytes[0] & 15) + 1, bytes[1], bytes[2]);
      return true;
    } : null;
  }, () => filtersRef.current, message => { setNotice(message); refresh(); }, refresh, sync.state);
  const tilt = tiltRef.current;
  resumeScenes.current = () => {
    if (outputRef.current && feedbackInput && iacSender.current() &&
        !sceneErrorRef.current && !tilt.hasPending && !fx.hasPending && !scenes.hasPending) {
      scenes.enabled = true;
      scenes.apply();
    }
  };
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
    if (sync.isRunning) return;
    const previousMode = engine.mode;
    const previousMessage = engine.message;
    const previousAssignments = { ...engine.assignments };
    const previousPreview = engine.previewScene;
    const before = [...engine.held];
    if (event.type === 'button' && (typeof event.control === 'number' || event.control === 'C1') &&
        (event.down ? !before.includes(event.control) : before.includes(event.control))) lastMuteTap.current = null;
    if (event.type === 'button' && event.control === 'ALT' && !event.down) resetTiltLatched.current = false;
    const startRepeat = (button: number, latched: boolean) => {
      if (transport.current !== 'running' || clockPosition.current === null) {
        setNotice('Start the OP-Z sequencer to synchronize note repeat.');
      } else if (bpm.current === null) {
        setNotice('Waiting for a stable OP-Z MIDI clock to synchronize note repeat.');
      } else repeat.start(button, latched);
    };
    if (event.type === 'button' && !event.down) {
      if (typeof event.control === 'number') {
        muteButtons.delete(event.control);
        kitButtons.delete(event.control);
        fx.release(event.control);
        samplerNotes.release(event.control);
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
      } else if (transport.current !== 'running') {
        setNotice('Start the OP-Z sequencer and enable MIDI transport output before syncing.');
      } else {
        tilt.context([], false);
        if (tilt.reset() && fx.releaseAll() && scenes.release()) {
          if (automation.recording) automation.end();
          automation.stop();
          scenes.enabled = false;
          sync.start();
          if (sync.isRunning) {
            engine.clearHeld();
            muteButtons.clear();
            kitButtons.clear();
            lastMuteTap.current = null;
            resetTiltLatched.current = false;
            tilt.invalidate(); scenes.invalidate();
            refresh();
            return;
          }
        }
      }
    } else if (previousMode !== engine.mode) {
      sync.cancel();
      repeat.stopAll();
      drums.releaseAll();
      samplerNotes.releaseAll();
      fx.releaseAll();
      if (previousMode === 'C1') { tilt.context([], false); tilt.reset(); }
      if (previousMode === 'C4') scenes.leave();
      muteButtons.clear();
      kitButtons.clear();
      lastMuteTap.current = null;
      resetTiltLatched.current = false;
    } else if (engine.message !== previousMessage) {
      setNotice(engine.message);
    }
    if (engine.mode === 'C4' && previousMode === 'C4') {
      if (event.type === 'button' && event.down && !before.includes(event.control) &&
          (event.control === 2 || event.control === 3) &&
          !before.includes('ALT') && !before.includes('C4') &&
          !before.some(control => typeof control === 'number' && !(event.control === 3 && control === 2 && automation.recording))) {
        if (automationErrorRef.current || sceneErrorRef.current) setNotice('Cannot use automation while saved automation or scenes are invalid or unreadable.');
        else if (event.control === 2) automation.begin(scenes.project.position);
        else automation.toggle();
      }
      if (previousPreview !== engine.previewScene && !sync.isRunning) {
        if (sceneErrorRef.current && engine.previewScene !== null) setNotice('Cannot preview scenes while the stored scene project is invalid or unreadable.');
        else scenes.preview(engine.previewScene);
      }
      for (const side of ['L', 'R'] as const) {
        if (previousAssignments[side] !== engine.assignments[side]) {
          if (sceneErrorRef.current) {
            engine.assignments[side] = previousAssignments[side];
            setNotice('Cannot change scenes while the stored scene project is invalid or unreadable.');
          } else scenes.assign(side, engine.assignments[side]);
        }
      }
      if (engine.sceneCleared !== null) {
        const time = performance.now();
        const recentPatterns = scenes.recentPatterns(time);
        setPatternLog(recentPatterns ? `Recent patterns: ${recentPatterns}` : '');
        if (sceneErrorRef.current) setNotice('Cannot change scenes while the stored scene project is invalid or unreadable.');
        else scenes.clear(engine.sceneCleared, time);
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
    if (event.type === 'button' && event.control === 2 && !event.down && automation.recording) automation.end();
    if (event.type === 'button' && event.down && event.control === 'ALT' &&
      engine.mode === 'C1' && !before.includes('ALT')) {
      const tracks = before.includes('C1') ? Array.from({ length: 16 }, (_, index) => index + 1) :
        before.filter((control): control is number => typeof control === 'number' &&
          !muteButtons.has(control) && !kitButtons.has(control)).map(control => trackNumbers[control - 1]).sort((a, b) => a - b);
      if (tracks.length) {
        const now = performance.now();
        const key = tracks.join(',');
        const previous = lastMuteTap.current;
        const unmute = previous !== null && previous.tracks === key &&
          now >= previous.time && now - previous.time <= muteDoubleTapWindow;
        lastMuteTap.current = null;
        const output = outputRef.current;
        if (!output || output.state !== 'connected') setNotice('Select a connected OP-Z output before muting tracks.');
        else {
          const failed: number[] = [];
          for (const track of tracks) {
            try { output.send([0xb0 + track - 1, 53, unmute ? 0 : 1]); }
            catch { failed.push(track); }
          }
          if (failed.length) setNotice(`Could not ${unmute ? 'unmute' : 'mute'} track${failed.length === 1 ? '' : 's'} ${failed.join(', ')}.`);
          else {
            if (!unmute) lastMuteTap.current = { time: now, tracks: key };
            setNotice(`${unmute ? 'Unmute' : 'Mute'} sent for track${tracks.length === 1 ? '' : 's'} ${tracks.join(', ')}.`);
          }
        }
      } else lastMuteTap.current = null;
    } else if (event.type === 'button' && event.down && typeof event.control === 'number' &&
      engine.mode === 'C1' && before.includes('ALT') &&
      !before.includes(event.control)) {
      muteButtons.add(event.control);
      const output = outputRef.current;
      if (event.control > 10) setNotice('Mute groups are available on buttons 1–10.');
      else if (!output || output.state !== 'connected') setNotice('Select a connected OP-Z output before selecting a mute group.');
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
        drums.trigger(event.control, kitsRef.current[drums.kit][event.control - 1], drumTargets());
      }
    } else if (event.type === 'button' && event.down && typeof event.control === 'number' &&
      engine.mode === 'C3' && before.includes('C3') && !before.includes(event.control)) {
      if (fx.releaseAll()) {
        kitButtons.add(event.control);
        fx.kit = event.control - 1;
        setNotice(`FX kit ${event.control} selected.`);
      }
    } else if (event.type === 'button' && event.down && typeof event.control === 'number' &&
      engine.mode === 'C5' && event.control <= samplerControls.length && !before.includes(event.control) &&
      !before.includes('ALT') && !before.includes('C5')) {
      const control = samplerControls[event.control - 1];
      samplerNotes.trigger(event.control, { note: control.note, channel: engine.channel, velocity: 100, duration: 250 },
        [{ name: 'IAC', send: iacSender.current() }], true);
    } else if (event.type === 'button' && event.control === 'ALT' && event.down &&
      engine.mode === 'C2' && before.some(control => typeof control === 'number')) {
      for (const control of before) if (typeof control === 'number') startRepeat(control, true);
    }
    const encoderDelta = event.type === 'encoder' ? encoders.update(event.encoder, event.value) : null;
    if (event.type === 'encoder' && encoderDelta !== null && encoderDelta !== 0) {
      const delta = encoderDelta;
      showEncoderDirection(event.encoder, delta);
      const tracks = before.filter((control): control is number => typeof control === 'number' &&
        !muteButtons.has(control) && !kitButtons.has(control));
      const sendControl = (channel: number, cc: number) => {
        const base = tilt.baseValue(channel, cc);
        if (base === undefined) {
          setNotice(`Observe OP-Z parameter ${channel}:${cc} before adjusting it.`);
          return false;
        }
        const value = clamp(base + delta, 0, 127);
        if (!tilt.setBase(channel, cc, value)) return false;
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
        for (const track of tracks) {
          const mapping = filtersRef.current[track - 1];
          const cc = before.includes('C1') ? (event.encoder === 'L' ? mapping.lpf : mapping.hpf) :
            (event.encoder === 'L' ? 15 : 16);
          if (cc === null) { setNotice(`Assign the ${event.encoder === 'L' ? 'LPF' : 'HPF'} CC for track ${trackNumbers[track - 1]} in settings.`); continue; }
          if (fx.hasPending) { setNotice('Restore pending FX before adjusting the mixer.'); break; }
          const channel = trackNumbers[track - 1];
          const sent = tilt.adjustRelative(channel, cc, delta * mixerSpeedRef.current);
          if (!sent) break;
        }
      } else if (engine.mode === 'C5' && tracks.length === 0 && !before.includes('C5') && !before.includes('ALT')) {
        const cc = engine.guitar[event.encoder];
        if (tilt.hasPending || fx.hasPending) setNotice('Restore pending mixer and FX before sending guitar CCs.');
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
            if (drums.release(track) && drums.trigger(track, pad, [{ name: 'IAC', send: iacSender.current() }])) auditioned = true;
          }
          if (auditioned) lastDrumAudition.current = now;
        }
      } else if (engine.mode === 'C3' && tracks.length && !before.includes('C3') && !before.includes('ALT')) {
        if (tilt.hasPending) {
          setNotice('Restore pending mixer before adjusting FX.');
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
            const next = fxKitsRef.current.map((kit, kitIndex) => kitIndex !== fx.kit ? kit :
              kit.map((item, index) => index === track - 1 ? { ...item, value } : item));
            if (!saveFxKits(next)) break;
          }
        }
      } else if (engine.mode === 'C4' &&
        tracks.every(track => track === 2 && automation.recording) && !before.includes('C4') && !before.includes('ALT')) {
        if (sceneErrorRef.current) setNotice('Cannot change scenes while the stored scene project is invalid or unreadable.');
        else moveCrossfade(clamp(scenes.project.position + delta * (event.encoder === 'L' ? 1 : 4), 0, 127));
      }
    }
    if (event.type === 'tilt' && engine.mode === 'C1') {
      if (event.axis === 'Y' && engine.held.includes('ALT')) {
        const distance = event.value - calibration.Y.center;
        const range = distance < 0 ? calibration.Y.center - calibration.Y.min : calibration.Y.max - calibration.Y.center;
        if (Math.abs(distance) < range * 0.9) resetTiltLatched.current = false;
        else if (!resetTiltLatched.current && tilt.reset()) {
          resetTiltLatched.current = true;
          setNotice('All mixer virtual faders reset.');
        }
      }
      tilt.input(event.axis, event.value, calibration);
    }
    const tiltTracks = engine.held.filter((control): control is number =>
      typeof control === 'number' && !muteButtons.has(control) && !kitButtons.has(control));
    tilt.context(tiltTracks, engine.mode === 'C1' && !mixerErrorRef.current &&
      !engine.held.includes('ALT') && !engine.held.includes('C1') && !sync.isRunning && !fx.hasPending);
    refresh();
  }, [engine, encoders, showEncoderDirection, refresh, sync, feedbackInput, drums, samplerNotes, repeat, saveKits, saveFxKits, muteButtons, kitButtons, fx, scenes, tilt, automation, moveCrossfade]);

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
    scenes.leave();
    refresh();
    if (!input) {
      setNotice(selected.inputId ? 'Selected NM2 input is disconnected. Waiting for it to reconnect.' : 'Waiting for an NM2 input.');
      return;
    }
    input.onmidimessage = event => {
      if (event.data) receive(event.data);
    };
    setNotice(`Listening to ${input.name || 'unnamed input'}.`);
    return () => {
      input.onmidimessage = null;
      if (automation.recording) automation.end();
      encoders.reset();
      for (const side of ['L', 'R'] as const) {
        if (timers[side] !== null) clearTimeout(timers[side]);
        timers[side] = null;
      }
      setEncoderDirections({ L: 0, R: 0 });
      engine.clearHeld();
      muteButtons.clear();
      kitButtons.clear();
      lastMuteTap.current = null;
      resetTiltLatched.current = false;
      sync.cancel();
      repeat.stopAll();
      drums.releaseAll();
      samplerNotes.releaseAll();
      fx.releaseAll();
      tilt.context([], false);
      tilt.reset();
      tilt.invalidate();
    };
  }, [access, nm2Input, selected.inputId, feedbackInput, engine, encoders, receive, refresh, sync, drums, samplerNotes, repeat, muteButtons, kitButtons, fx, scenes, tilt, automation]);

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
        const editing = engine.mode === 'C4' && !engine.held.includes('ALT') &&
          engine.held.filter(control => typeof control === 'number').length === 1 &&
          (engine.held.includes(1) || engine.held.includes(4)) && !sceneErrorRef.current && scenes.enabled;
        const capturePatterns = engine.mode === 'C4' && !sync.isRunning && !sceneErrorRef.current;
        const patternChange = data.length === 2 && status >= 0xc0 && status <= 0xcf && note <= 127;
        if (patternChange) scenes.observe(data, event.timeStamp, editing, capturePatterns);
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
        if (!patternChange) scenes.observe(data, event.timeStamp, editing, capturePatterns);
        const sceneForwarded = !tiltForwarded && scenes.forward(data);
        if (!tiltForwarded && !sceneForwarded) forwardIac(data);
        if (patternChange && !sync.isRunning) scenes.apply();
        refresh();
      }
    };
    if (outputRef.current && iacSender.current() && !sceneErrorRef.current &&
      !tilt.hasPending && !fx.hasPending && !scenes.hasPending) {
      scenes.enabled = true;
      scenes.apply();
    }
    return () => { input.onmidimessage = null; transport.current = 'unknown'; tempo.reset(); bpm.current = null; clockPosition.current = null; repeat.stopAll(); fx.releaseAll(); scenes.release(); scenes.invalidate(); scenes.enabled = false; tilt.context([], false); tilt.reset(); tilt.invalidate(); sync.disconnect(); };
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
    lastMuteTap.current = null;
    if (!opzOutput) sync.disconnect();
    else {
      drums.releaseAll();
      samplerNotes.releaseAll();
      fx.releaseAll();
      scenes.release();
      tilt.reset();
      if (feedbackInput && iacSender.current() &&
        !sceneErrorRef.current && !tilt.hasPending && !fx.hasPending && !scenes.hasPending) {
        scenes.enabled = true;
        scenes.apply();
      }
    }
    return () => { repeat.stopAll(); drums.releaseAll(); samplerNotes.releaseAll(); fx.releaseAll(); scenes.release(); scenes.invalidate(); scenes.enabled = false; tilt.context([], false); tilt.reset(); tilt.invalidate(); sync.disconnect(); };
  }, [opzOutput, feedbackInput, selected.outputId, selected.feedbackId, selected.inputId, sync, drums, samplerNotes, repeat, fx, scenes, engine, tilt]);

  useEffect(() => {
    if (iacOutput && iacOutput.id !== selected.outputId) {
      drums.releaseAll();
      samplerNotes.releaseAll();
      if (tilt.hasPending) tilt.reset();
      if (scenes.hasPending) scenes.release();
      if (feedbackInput && outputRef.current &&
          !sceneErrorRef.current && !tilt.hasPending && !fx.hasPending && !scenes.hasPending) {
        scenes.enabled = true;
        scenes.apply();
      }
    }
    return () => { repeat.stopAll(); drums.releaseAll(); samplerNotes.releaseAll(); tilt.context([], false); tilt.reset(); scenes.enabled = false; scenes.release(); };
  }, [iacOutput, selected.outputId, feedbackInput, tilt, scenes, engine, fx, repeat, drums, samplerNotes]);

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
    !muteButtons.has(c) && !kitButtons.has(c));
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
        <label>OP-Z input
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
        <p>Observed working pattern: {sync.pattern === null ? 'none' : `project ${Math.floor(sync.pattern / 16) + 1}, pattern ${sync.pattern % 16 + 1}`}</p>
        <label>C1 encoder speed
          <select value={preferences.mixerSpeed} onChange={event => saveSettings({ ...preferences, mixerSpeed: Number(event.target.value) })}>
            {Array.from({ length: 8 }, (_, index) => <option key={index + 1} value={index + 1}>{index + 1}×</option>)}
          </select>
        </label>
        <h3>MIXER FILTER CCS</h3>
        <p>Map LPF and HPF per track. Hold C1 and a track in either order; L controls LPF and R controls HPF. Unassigned filters send nothing.</p>
        <div className="kit-editor">
          <div className="filter-row kit-head" aria-hidden="true"><span>TRACK</span><span>LPF</span><span>HPF</span></div>
          {filters.map((filter, index) => <div className="filter-row" key={index}>
            <span>{trackNumbers[index]}</span>
            {(['lpf', 'hpf'] as const).map(key => <select key={key} aria-label={`Track ${trackNumbers[index]} ${key.toUpperCase()} CC`} value={filter[key] ?? ''}
              onChange={event => updateFilter(index, key, event.target.value === '' ? null : Number(event.target.value))}>
              <option value="">—</option>{Array.from({ length: 16 }, (_, cc) => <option key={cc + 1} value={cc + 1}>{cc + 1}</option>)}
            </select>)}
          </div>)}
        </div>
        <h3>DRUM KIT {drums.kit + 1}</h3>
        <p>Hold C2 and press a button to select a kit. To learn a note, stop the OP-Z sequencer, hold a drum button and play an OP-Z note. MIDI clock output must be enabled.</p>
        <p>Repeat follows OP-Z MIDI clock while the sequencer is running. ALT before a drum button repeats while both are held; button before ALT latches until that button is pressed again.</p>
        <button onClick={() => {
          repeat.stopAll(); drums.releaseAll(); samplerNotes.releaseAll(); fx.releaseAll(); scenes.enabled = false; scenes.release();
          tilt.context([], false); tilt.reset();
          if (outputRef.current && iacSender.current() && ports.some(port => port.id === selected.feedbackId && port.id !== selected.inputId) &&
              !sceneErrorRef.current && !tilt.hasPending && !fx.hasPending && !scenes.hasPending) {
            scenes.enabled = true;
            scenes.apply();
          }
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
                const scene = typeof control === 'number' ? sceneButtons.indexOf(control) : -1;
                const automationButton = engine.mode === 'C4' && (control === 2 || control === 3);
                const samplerButton = engine.mode === 'C5' && typeof control === 'number' ? samplerControls[control - 1] : undefined;
                const label = typeof control === 'string' ? control :
                  samplerButton ? samplerButton.label : engine.mode === 'C4' ? (control === 1 ? 'L' : control === 4 ? 'R' :
                    control === 2 ? <svg className="automation-icon" viewBox="0 0 24 24" aria-hidden="true">
                      <circle cx="12" cy="12" r="4" fill="currentColor" />
                      <path d="M5 10a7 7 0 1 1 2 7M3 6v4h4" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
                    </svg> : control === 3 ? <svg className="automation-icon" viewBox="0 0 24 24" aria-hidden="true">
                      {automation.playing ? <rect x="6" y="6" width="12" height="12" fill="currentColor" /> :
                        <path d="M7 4v16l13-8z" fill="currentColor" />}
                    </svg> :
                    scene >= 0 && scenes.project.scenes[scene].length ? String(scene + 1) : '−') : '';
                return <button key={index} className={engine.held.includes(control) ? 'held' : ''}
                  aria-label={samplerButton ? `Button ${control}: ${samplerButton.name}` :
                    automationButton ? control === 2 ? 'Button 2: Hold to record; tap to undo or redo' : 'Button 3: Play or stop automation' :
                    typeof control === 'number' ? `Button ${control}` : control}
                  title={automationButton ? control === 2 ? 'Hold to record; tap to undo or redo' : 'Play or stop automation' : undefined}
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
              <span>PAN</span>{heldTracks.map(track => <Dial key={track} label={`Track ${trackNumbers[track - 1]} pan`} base={tilt.baseValue(trackNumbers[track - 1], 15) ?? null} offset={tilt.output(trackNumbers[track - 1], 15)} />)}
              <span>LEVEL</span>{heldTracks.map(track => <Dial key={track} label={`Track ${trackNumbers[track - 1]} level`} base={tilt.baseValue(trackNumbers[track - 1], 16) ?? null} offset={tilt.output(trackNumbers[track - 1], 16)} />)}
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
                else moveCrossfade(Number(event.target.value));
              }} />
            <p className="subtle" aria-label="Automation status">{automation.recording ? 'RECORDING' : automation.playing ? 'AUTOMATION PLAYING' : automation.hasRecording ? 'AUTOMATION READY' : 'NO AUTOMATION'}</p>
            <SceneOffsets scenes={scenes} />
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
      <div className="message" role="status">{[storageError, projectError, fxError, sceneError, mixerError,
        automationError, notice === syncCompleteMessage ? `${notice} ${sync.observedCount} / 256 CC values observed.` : notice,
        patternLog].filter(Boolean).join(' ')}</div>
    </main>
  );
}
