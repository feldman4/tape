// App-level settings (device/MIDI/CC assignments, count-in, filter slope).
// Persisted to localStorage — distinct from IndexedDB project storage, since
// these are "app settings" that stay fixed across project switches (see
// docs/manual.md "Projects").

export interface SamplerSettings {
  lastProjectIndex: number;
  firstSampleNote: number;   // 0-127; slots occupy [firstSampleNote, firstSampleNote+15]
  deleteNote: number;        // 0-127
  countInOnNote: number;     // 0-127
  countInOffNote: number;    // 0-127
  channelSwitchNote: number; // 0-127; selects the sending MIDI channel's bank
  takeModeNote: number;      // 0-127
  programChangeProjectSwitch: boolean;
  channelAMidiChannel: number; // 0-based
  channelBMidiChannel: number; // 0-based
  channelCMidiChannel: number; // 0-based
  hpfCc: number;
  lpfCc: number;
  panCc: number;
  levelCc: number;
  masterLevelCc: number;
  masterLevel: number;
  countInEnabled: boolean;
  countInBeats: number;
  recordingTailMs: number;
  recordingLatencyMs: number;
  filterSlopeStages: 1 | 2;  // 12 dB/oct vs 24 dB/oct per filter
}

const STORAGE_KEY = 'opz-sampler:settings';
const LEGACY_STORAGE_KEY = 'loop-pad:settings';

export function defaultSettings(): SamplerSettings {
  return {
    lastProjectIndex: 1,
    firstSampleNote: 53, // F3
    deleteNote: 75,
    countInOnNote: 72,
    countInOffNote: 71,
    channelSwitchNote: 73,
    takeModeNote: 76,
    programChangeProjectSwitch: true,
    channelAMidiChannel: 13, // MIDI channel 14 (0-based)
    channelBMidiChannel: 14, // MIDI channel 15 (0-based)
    channelCMidiChannel: 15, // MIDI channel 16 (0-based)
    hpfCc: 1,
    lpfCc: 2,
    panCc: 3,
    levelCc: 4,
    masterLevelCc: 16,
    masterLevel: 1,
    countInEnabled: false,
    countInBeats: 4,
    recordingTailMs: 300,
    recordingLatencyMs: 20,
    filterSlopeStages: 2,
  };
}

export function loadSettings(): SamplerSettings {
  let current: string | null;
  let raw: string | null;
  try {
    current = localStorage.getItem(STORAGE_KEY);
    raw = current ?? localStorage.getItem(LEGACY_STORAGE_KEY);
  } catch {
    return defaultSettings();
  }
  if (current === null && raw !== null) {
    localStorage.setItem(STORAGE_KEY, raw);
    localStorage.removeItem(LEGACY_STORAGE_KEY);
  }
  try {
    if (!raw) return defaultSettings();
    const saved = JSON.parse(raw) as Partial<SamplerSettings> & {
      countInToggleNote?: number;
      oneShotModeNote?: number;
      recordingMode?: string;
      channelMode?: boolean;
      midiChannel?: number;
    };
    delete saved.oneShotModeNote;
    delete saved.recordingMode;
    delete saved.channelMode;
    delete saved.midiChannel;
    if (saved.channelCMidiChannel === undefined
      && saved.channelAMidiChannel === 14 && saved.channelBMidiChannel === 15) {
      saved.channelAMidiChannel = 13;
      saved.channelBMidiChannel = 14;
    }
    // Control notes were reassigned when channelSwitchNote was added; drop the
    // old assignments so they don't collide with the new defaults.
    if (saved.channelSwitchNote === undefined) {
      for (const key of ['deleteNote', 'countInOnNote', 'countInOffNote', 'takeModeNote'] as const) {
        delete saved[key];
      }
      delete saved.countInToggleNote;
    }
    const settings = { ...defaultSettings(), ...saved };
    if (saved.countInOnNote === undefined && saved.countInToggleNote !== undefined) {
      settings.countInOnNote = saved.countInToggleNote;
    }
    return settings;
  } catch {
    return defaultSettings();
  }
}

export function saveSettings(settings: SamplerSettings): void {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(settings));
}
