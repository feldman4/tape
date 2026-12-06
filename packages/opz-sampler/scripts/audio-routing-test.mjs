#!/usr/bin/env node
// Run against the local OP-Z Sampler dev server.
import { chromium } from 'playwright';

const appUrl = process.env.OPZ_SAMPLER_URL ?? 'http://localhost:5173/tape/opz-sampler/';
const browser = await chromium.launch({
  headless: true,
  args: ['--autoplay-policy=no-user-gesture-required', '--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream'],
});
try {
  const migrationContext = await browser.newContext();
  const migrationPage = await migrationContext.newPage();
  await migrationPage.goto(new URL('/tape/opz-sampler/src/sampler/model.ts', appUrl).href);
  await migrationPage.evaluate(async () => {
    const { makeDefaultProject } = await import('/tape/opz-sampler/src/sampler/model.ts');
    const { encodeProject } = await import('/tape/opz-sampler/src/sampler/projectCodec.ts');
    const project = makeDefaultProject();
    project.banks[0][0].mixer.level = 0.25;
    await new Promise((resolve, reject) => {
      const request = indexedDB.open('loop-pad-projects', 1);
      request.onupgradeneeded = () => {
        request.result.createObjectStore('projects', { keyPath: 'name' })
          .put({ name: 'project-01', savedAt: 1, bytes: encodeProject(project) });
      };
      request.onerror = () => reject(request.error);
      request.onsuccess = () => { request.result.close(); resolve(); };
    });
    localStorage.setItem('loop-pad:settings', JSON.stringify({ channelSwitchNote: 73, firstSampleNote: 42 }));
    localStorage.setItem('loop-pad:last-device:input', 'Old device');
    localStorage.setItem('loop-pad:last-device:channel', '3');
    const { loadSettings } = await import('/tape/opz-sampler/src/sampler/settings.ts');
    const devices = await import('/tape/opz-sampler/src/util/deviceMemory.ts');
    const session = await import('/tape/opz-sampler/src/sampler/session.ts');
    if (loadSettings().firstSampleNote !== 42
      || devices.getRememberedDeviceName('input') !== 'Old device'
      || devices.getRememberedDeviceNumber('channel') !== 3) {
      throw new Error('Legacy settings or devices were not migrated');
    }
    if ((await session.loadProject(1)).banks[0][0].mixer.level !== 0.25) {
      throw new Error('Legacy project was not migrated');
    }
    await session.clearAllProjects();
    if ((await session.loadProject(1)).banks[0][0].mixer.level === 0.25) {
      throw new Error('Cleared legacy project was reimported');
    }
    localStorage.setItem('loop-pad:settings', JSON.stringify({ firstSampleNote: 1 }));
    localStorage.setItem('loop-pad:last-device:input', 'Stale device');
    if (loadSettings().firstSampleNote !== 42 || devices.getRememberedDeviceName('input') !== 'Old device') {
      throw new Error('Legacy values overwrote current values');
    }
  });
  await migrationContext.close();
  console.log('Legacy projects, settings, and device migration passed');

  const page = await browser.newPage();
  await page.goto(appUrl);
  const result = await page.evaluate(async () => {
    const { SamplerEngine } = await import('/tape/opz-sampler/src/audio/samplerEngine.ts');
    const { makeDefaultProject } = await import('/tape/opz-sampler/src/sampler/model.ts');
    const { encodeProject, decodeProject } = await import('/tape/opz-sampler/src/sampler/projectCodec.ts');
    const originalGetUserMedia = navigator.mediaDevices.getUserMedia;
    const originalCreateSource = AudioContext.prototype.createMediaStreamSource;
    const track = { getCapabilities: () => ({ channelCount: { max: 4 } }), getSettings: () => ({ channelCount: 4 }), stop() {} };
    const stream = { getAudioTracks: () => [track], getTracks: () => [track] };
    navigator.mediaDevices.getUserMedia = async () => stream;
    AudioContext.prototype.createMediaStreamSource = function () {
      const merger = this.createChannelMerger(4);
      const oscillator = this.createOscillator();
      oscillator.frequency.value = 1000;
      for (const [channel, level] of [0.1, 0.05, 0.2, 0.025].entries()) {
        const gain = this.createGain();
        gain.gain.value = level;
        oscillator.connect(gain).connect(merger, 0, channel);
      }
      oscillator.start();
      return merger;
    };
    const engine = new SamplerEngine();
    const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
    const peak = (analyser) => {
      const buffer = new Float32Array(analyser.fftSize);
      analyser.getFloatTimeDomainData(buffer);
      return Math.max(...buffer.map(Math.abs));
    };
    const closeTo = (actual, expected, label) => {
      if (Math.abs(actual - expected) > 0.01) throw new Error(`${label}: got ${actual}, expected ${expected}`);
    };
    try {
      await engine.init();
      await engine.audioContext.resume();
      if (engine.inputChannels !== 4) throw new Error(`Expected four input channels, got ${engine.inputChannels}`);
      engine.setMonitor(true, 0);
      await wait(250);
      closeTo(peak(engine.inputLevelAnalysers.left), 0.1, 'stereo input left');
      closeTo(peak(engine.inputLevelAnalysers.right), 0.05, 'stereo input right');
      closeTo(peak(engine.masterLevelAnalysers.left), 0.15, 'stereo monitor sum');

      engine.setInputChannel(5); // channel 3 mono
      await wait(250);
      closeTo(peak(engine.inputLevelAnalysers.left), 0.2, 'mono input meter');
      closeTo(peak(engine.inputLevelAnalysers.right), 0, 'unused mono input meter');
      closeTo(peak(engine.masterLevelAnalysers.left), 0.2, 'mono monitor');
      engine.startRecording(0);
      await wait(700);
      const samples = await engine.stopRecording(0);
      if (!samples.mono) throw new Error('Mono recording lost its channel identity');
      const project = makeDefaultProject();
      project.banks[0][0].sample = { samples, sampleRate: engine.sampleRate, peaks: [], takeStatus: 'finalized' };
      const restored = decodeProject(encodeProject(project));
      const restoredSamples = restored.banks[0][0].sample.samples;
      if (!restoredSamples.mono) throw new Error('Mono identity lost on project restore');
      engine.loadSlotBuffer(0, restoredSamples);
      engine.setMonitor(false, 0);
      engine.play(0, { level: 1, pan: -1, lpfCutoff: 1, hpfCutoff: 0 }, 0);
      await wait(200);
      closeTo(peak(engine.masterLevelAnalysers.left), 0.2, 'mono playback');
      engine.stop(0);

      engine.setInputChannel(4); // channels 3-4 stereo
      engine.setMonitor(true, 1);
      await wait(250);
      closeTo(peak(engine.masterLevelAnalysers.left), 0.225, 'stereo monitor on channel B');

      let outputChannels = 2;
      let destinationChannels = 2;
      Object.defineProperties(engine.audioContext.destination, {
        maxChannelCount: { configurable: true, get: () => outputChannels },
        channelCount: {
          configurable: true,
          get: () => destinationChannels,
          set: (value) => { destinationChannels = value; },
        },
      });
      engine.audioContext.setSinkId = async (id) => {
        if (id === 'failed') throw new Error('device unavailable');
        outputChannels = id === 'six' ? 6 : 2;
      };
      await engine.setOutputDevice('six');
      if (engine.outputChannels !== 6 || destinationChannels !== 6) throw new Error('Six-channel output was not configured');
      const splitter = engine.audioContext.createChannelSplitter(6);
      engine.masterGain.connect(splitter);
      const outputMeters = Array.from({ length: 6 }, (_, index) => {
        const analyser = engine.audioContext.createAnalyser();
        analyser.fftSize = 256;
        splitter.connect(analyser, index);
        return analyser;
      });
      engine.setMonitor(true, 2);
      await wait(250);
      closeTo(peak(outputMeters[2]), 0.225, 'monitor on output channel 3');
      closeTo(peak(outputMeters[0]), 0, 'monitor does not leak to output 1');
      closeTo(peak(outputMeters[1]), 0, 'monitor does not leak to output 2');
      engine.playCountInClicks(2, 0.5);
      await engine.setOutputDevice('two');
      engine.stopCountInClicks();
      if (engine.outputChannels !== 2 || destinationChannels !== 2) {
        throw new Error('Switching to stereo did not update output channels');
      }
      await wait(250);
      closeTo(peak(engine.masterLevelAnalysers.left), 0, 'bank C silent on stereo output');
      await engine.setOutputDevice('six');
      await wait(250);
      closeTo(peak(engine.masterLevelAnalysers.left), 0.225, 'monitor after switching back to six channels');
      engine.setMonitor(false, 2);
      const tone = Float32Array.from({ length: engine.sampleRate * 2 }, (_, index) =>
        0.1 * Math.sin(2 * Math.PI * 1000 * index / engine.sampleRate));
      for (const slot of [0, 16]) {
        engine.loadSlotBuffer(slot, { left: tone, right: tone, mono: true });
        engine.play(slot, { level: 1, pan: -1, lpfCutoff: 1, hpfCutoff: 0 }, 0);
      }
      await wait(150);
      closeTo(peak(outputMeters[0]), 0.1, 'bank A on output 1');
      closeTo(peak(outputMeters[1]), 0.1, 'bank B on output 2');
      closeTo(peak(outputMeters[2]), 0, 'banks A and B do not leak to output 3');
      engine.stop(0);
      engine.stop(16);
      await wait(100);
      engine.loadSlotBuffer(32, { left: tone, right: tone });
      engine.play(32, { level: 1, pan: -1, lpfCutoff: 1, hpfCutoff: 0 }, 0);
      await wait(150);
      if (peak(outputMeters[2]) < 0.1) throw new Error('Bank C voice did not reach channel 3');
      closeTo(peak(outputMeters[0]), 0, 'bank C does not leak to output 1');
      closeTo(peak(outputMeters[1]), 0, 'bank C does not leak to output 2');
      await engine.setOutputDevice('two');
      await wait(150);
      closeTo(peak(outputMeters[2]), 0, 'bank C voice silent on stereo output');
      await engine.setOutputDevice('six');
      await wait(150);
      if (peak(outputMeters[2]) < 0.1) throw new Error('Active bank C voice was lost after output switch');
      try {
        await engine.setOutputDevice('failed');
        throw new Error('Failed sink selection unexpectedly succeeded');
      } catch (error) {
        if (error.message !== 'device unavailable') throw error;
      }
      if (engine.outputDeviceId !== 'six' || engine.outputChannels !== 6) throw new Error('Failed sink selection changed output state');

      project.banks[2][4].sample = project.banks[0][0].sample;
      if (!decodeProject(encodeProject(project)).banks[2][4].sample?.samples.mono) {
        throw new Error('Bank C sample did not survive project round trip');
      }
      for (const magic of ['LPP3', 'LPP4']) {
        const oldProject = encodeProject(project);
        oldProject.set(new TextEncoder().encode(magic));
        let rejected = false;
        try {
          decodeProject(oldProject);
        } catch (error) {
          if (error.message !== 'Not a valid OP-Z Sampler project file') throw error;
          rejected = true;
        }
        if (!rejected) throw new Error(`${magic} project unexpectedly accepted`);
      }
      return 'Stereo and mono metering, monitoring, recording, playback, and persistence passed';
    } finally {
      await engine.dispose();
      navigator.mediaDevices.getUserMedia = originalGetUserMedia;
      AudioContext.prototype.createMediaStreamSource = originalCreateSource;
    }
  });
  console.log(result);

  const context = await browser.newContext({ viewport: { width: 1500, height: 1000 } });
  await context.grantPermissions(['microphone'], { origin: new URL(appUrl).origin });
  await context.addInitScript(() => {
    Object.defineProperty(navigator, 'requestMIDIAccess', {
      configurable: true,
      value: async () => ({ inputs: new Map(), outputs: new Map() }),
    });
    const getFloatTimeDomainData = AnalyserNode.prototype.getFloatTimeDomainData;
    AnalyserNode.prototype.getFloatTimeDomainData = function (buffer) {
      if (typeof window.testMeterLevel === 'number') buffer.fill(window.testMeterLevel);
      else getFloatTimeDomainData.call(this, buffer);
    };
    const NativeAudioContext = window.AudioContext;
    window.AudioContext = class extends NativeAudioContext {
      constructor(options) {
        super(options);
        window.testAudioContext = this;
        Object.defineProperty(this, 'renderQuantumSize', { configurable: true, value: 64 });
      }
    };
  });
  const ui = await context.newPage();
  await ui.goto(appUrl);
  await ui.getByRole('button', { name: 'Settings' }).waitFor();
  await ui.getByRole('button', { name: 'Settings' }).click();
  const sampleRate = await ui.evaluate(() => window.testAudioContext.sampleRate);
  if (await ui.getByLabel('Audio Sample Rate').textContent() !== `${sampleRate} Hz`) {
    throw new Error('Settings did not show the audio context sample rate');
  }
  if (await ui.getByLabel('Audio Render Block Size').textContent() !== '64 frames') {
    throw new Error('Settings did not show the reported render block size');
  }
  await ui.evaluate(() => Object.defineProperty(window.testAudioContext, 'renderQuantumSize', { value: undefined }));
  await ui.getByRole('button', { name: 'Close' }).click();
  await ui.getByRole('button', { name: 'Settings' }).click();
  if (await ui.getByLabel('Audio Render Block Size').textContent() !== 'Unavailable') {
    throw new Error('Unavailable render block size was not reported');
  }
  await ui.getByLabel('Input Channels').selectOption({ label: '1-2 (stereo)' });
  const input = ui.getByLabel('Input level');
  const stereoStrip = await input.locator('.meter-bars').boundingBox();
  await ui.getByLabel('Input Channels').selectOption({ label: '1 (mono)' });
  await ui.getByRole('button', { name: 'Close' }).click();
  const master = ui.getByLabel('Master level');
  if (await input.locator('.meter-channel').count() !== 1) throw new Error('Mono input meter must display one column');
  const monoStrip = await input.locator('.meter-bars').boundingBox();
  if (!stereoStrip || !monoStrip || Math.abs(stereoStrip.width - monoStrip.width) > 0.1) {
    throw new Error(`Mono and stereo strip widths differ: ${JSON.stringify({ stereoStrip, monoStrip })}`);
  }
  const inputBox = await input.boundingBox();
  const masterBox = await master.boundingBox();
  if (!inputBox || !masterBox || Math.abs(inputBox.y - masterBox.y) > 0.1 || Math.abs(inputBox.height - masterBox.height) > 0.1) {
    throw new Error(`Input and master meters are not aligned: ${JSON.stringify({ inputBox, masterBox })}`);
  }
  for (const [level, expected] of [[1, 100], [0.1, 200 / 3], [0.01, 100 / 3], [0.001, 0], [0, 0], [2, 100]]) {
    await ui.evaluate((value) => {
      window.testMeterLevel = value;
      window.__opzSamplerTest.updateSettings({ masterLevel: value });
    }, level);
    await ui.waitForFunction(({ expected }) => {
      const inputBar = document.querySelector('[aria-label="Input level"] .meter-channel > div');
      const masterBar = document.querySelector('[aria-label="Master level"] .meter-channel > div');
      const marker = document.querySelector('[aria-label="Master level"] .meter-level-marker');
      return [inputBar?.style.height, masterBar?.style.height, marker?.style.bottom]
        .every((value) => value && Math.abs(parseFloat(value) - expected) < 0.1);
    }, { expected });
  }
  await ui.evaluate(() => { delete window.testMeterLevel; });
  await ui.reload();
  await ui.getByRole('button', { name: 'Settings' }).waitFor();
  if (await input.locator('.meter-channel').count() !== 1) throw new Error('Mono selection was not restored');
  console.log('dB meter scale, mono display, alignment, and selection persistence passed');
  await context.close();

  const outputContext = await browser.newContext();
  await outputContext.grantPermissions(['microphone'], { origin: new URL(appUrl).origin });
  await outputContext.addInitScript(() => {
    Object.defineProperty(navigator, 'requestMIDIAccess', {
      configurable: true,
      value: async () => ({ inputs: new Map(), outputs: new Map() }),
    });
    const enumerate = navigator.mediaDevices.enumerateDevices.bind(navigator.mediaDevices);
    navigator.mediaDevices.enumerateDevices = async () => [
      ...(await enumerate()).filter((device) => device.kind !== 'audiooutput'),
      { kind: 'audiooutput', deviceId: 'blackhole', label: 'BlackHole 16ch' },
      { kind: 'audiooutput', deviceId: 'six', label: 'Six channel output' },
      { kind: 'audiooutput', deviceId: 'two', label: 'Stereo output' },
      { kind: 'audiooutput', deviceId: 'failed', label: 'Unavailable output' },
    ];
    const NativeAudioContext = window.AudioContext;
    window.AudioContext = class extends NativeAudioContext {
      constructor(options) {
        super(options);
        let channels = 6;
        let destinationChannels = 2;
        Object.defineProperties(this.destination, {
          maxChannelCount: { configurable: true, get: () => channels },
          channelCount: {
            configurable: true,
            get: () => destinationChannels,
            set: (value) => { destinationChannels = value; },
          },
        });
        this.setSinkId = async (id) => {
          if (id === 'failed') throw new Error('device unavailable');
          channels = id === 'two' ? 2 : 6;
        };
      }
    };
  });
  const outputPage = await outputContext.newPage();
  await outputPage.goto(appUrl);
  await outputPage.getByRole('button', { name: 'Settings' }).click();
  const output = outputPage.getByLabel('Audio Output');
  if (await output.inputValue() !== 'blackhole') throw new Error('BlackHole 16ch was not selected by default');
  const defaultSettings = await outputPage.evaluate(() => window.__opzSamplerTest.getState().settings);
  if ([defaultSettings.channelAMidiChannel, defaultSettings.channelBMidiChannel, defaultSettings.channelCMidiChannel].join(',') !== '13,14,15') {
    throw new Error('Bank MIDI defaults are not channels 14, 15, and 16');
  }
  const migratedSettings = await outputPage.evaluate(async () => {
    const { loadSettings } = await import('/tape/opz-sampler/src/sampler/settings.ts');
    const key = 'opz-sampler:settings';
    const previous = localStorage.getItem(key);
    localStorage.setItem(key, JSON.stringify({ channelMode: false, midiChannel: 15, channelAMidiChannel: 14, channelBMidiChannel: 15 }));
    const settings = loadSettings();
    if (previous === null) localStorage.removeItem(key);
    else localStorage.setItem(key, previous);
    return settings;
  });
  if ([migratedSettings.channelAMidiChannel, migratedSettings.channelBMidiChannel, migratedSettings.channelCMidiChannel].join(',') !== '13,14,15'
      || 'channelMode' in migratedSettings || 'midiChannel' in migratedSettings) {
    throw new Error('Legacy default MIDI settings did not migrate');
  }
  await output.selectOption('six');
  await output.selectOption('two');
  await outputPage.getByText('Audio output exposes fewer than three channels; Bank C cannot be heard.').waitFor();
  await output.selectOption('six');
  await output.selectOption('failed');
  await outputPage.getByText('Could not select audio output: device unavailable').first().waitFor();
  if (await output.inputValue() !== 'six') throw new Error('Failed output selection changed the displayed device');
  await output.selectOption('');
  await outputPage.reload();
  await outputPage.getByRole('button', { name: 'Settings' }).click();
  if (await output.inputValue() !== '') throw new Error('Explicit system-default selection was not remembered');
  console.log('Output device channel switching, unavailable bank warning, and error reporting passed');
  await outputContext.close();
} finally {
  await browser.close();
}
