import assert from 'node:assert/strict';
import { chromium } from 'playwright';

const url = process.env.OPZ_NM2_URL ?? 'http://127.0.0.1:5173/';
const browser = await chromium.launch({ headless: true });
const context = await browser.newContext();
await context.addInitScript(() => {
  if (!localStorage.getItem('opz-nm2:project:v1')) {
    const kits = Array.from({ length: 12 }, () => Array.from({ length: 12 }, () =>
      ({ note: null, channel: 1, velocity: 100, duration: 250 })));
    kits[1][11].duration = 10000;
    localStorage.setItem('opz-nm2:project:v1', JSON.stringify({ version: 1, kits }));
  }
  if (!localStorage.getItem('opz-nm2:mixer:v1')) {
    localStorage.setItem('opz-nm2:mixer:v1', JSON.stringify({
      version: 1,
      filters: Array.from({ length: 12 }, (_, index) => ({ lpf: index === 0 ? 3 : null, hpf: index === 0 ? 4 : null })),
    }));
  }
  const reconnected = sessionStorage.getItem('midi-reconnected') === 'yes';
  const first = { id: reconnected ? 'nm2-reconnected' : 'nm2', name: 'NM2 1.3', state: 'connected', onmidimessage: null };
  const second = { id: 'other', name: 'NM2 1.12 Bluetooth', state: 'disconnected', onmidimessage: null };
  const opz = { id: reconnected ? 'opz-in-reconnected' : 'opz-in', name: 'OP-Z input', state: 'connected', onmidimessage: null };
  const output = { id: reconnected ? 'opz-out-reconnected' : 'opz-out', name: 'OP-Z output', state: 'connected', messages: [], failOn: false, failOff: false, failCC: false, send(bytes) {
    if (this.failOn && (bytes[0] & 0xf0) === 0x90) throw new Error('test failure');
    if (this.failOff && (bytes[0] & 0xf0) === 0x80) throw new Error('test failure');
    if (this.failCC && (bytes[0] & 0xf0) === 0xb0) throw new Error('test failure');
    this.messages.push([...bytes]);
  } };
  const iac = { id: 'iac', name: 'IAC Driver Bus 1', state: 'connected', messages: [], fail: false, failOn: false, failOff: false, send(bytes) {
    if (this.fail) throw new Error('test failure');
    if (this.failOn && (bytes[0] & 0xf0) === 0x90) throw new Error('test failure');
    if (this.failOff && (bytes[0] & 0xf0) === 0x80) throw new Error('test failure');
    this.messages.push([...bytes]);
  } };
  const access = { inputs: new Map([[second.id, second], [first.id, first], [opz.id, opz]]), outputs: new Map([[output.id, output], [iac.id, iac]]), onstatechange: null };
  window.fakeMidi = { first, second, opz, output, iac, access };
  Object.defineProperty(navigator, 'requestMIDIAccess', { value: async () => access });
});
const page = await context.newPage();
const send = async (data, input = 'first') => page.evaluate(async ({ data, input }) => {
  window.fakeMidi[input].onmidimessage?.({ data: new Uint8Array(data), timeStamp: performance.now() });
  await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
}, { data, input });
const down = note => send([0x90, note, 100]);
const up = note => send([0x80, note, 0]);

try {
  const defaultsContext = await browser.newContext();
  const defaultsPage = await defaultsContext.newPage();
  await defaultsPage.goto(url);
  await defaultsPage.getByRole('button', { name: 'Settings' }).click();
  for (const track of [1, 2, 3, 4, 5, 6, 7, 8, 13, 14, 15, 16]) {
    assert.equal(await defaultsPage.getByLabel(`Track ${track} LPF CC`).inputValue(), '3');
    assert.equal(await defaultsPage.getByLabel(`Track ${track} HPF CC`).inputValue(), '2');
  }
  await defaultsPage.getByLabel('Track 1 LPF CC').selectOption('');
  await defaultsPage.reload();
  await defaultsPage.getByRole('button', { name: 'Settings' }).click();
  assert.equal(await defaultsPage.getByLabel('Track 1 LPF CC').inputValue(), '');
  assert.equal(await defaultsPage.getByLabel('Track 1 HPF CC').inputValue(), '2');
  await defaultsContext.close();

  await page.goto(url);
  await page.getByRole('button', { name: 'Settings' }).click();
  assert.equal(await page.getByText('Sync overwrites project 10, pattern 16. Successful sends do not confirm a pattern switch.').count(), 0);
  await page.getByRole('button', { name: 'MIDI enabled' }).waitFor();
  await page.getByText(/Listening to NM2 1.3/).waitFor();
  assert.match(await page.getByLabel('NM2 input').locator('option:checked').innerText(), /NM2 1.3/);
  await page.evaluate(() => {
    window.fakeMidi.first.state = 'disconnected';
    window.fakeMidi.second.state = 'connected';
    window.fakeMidi.access.onstatechange();
  });
  await page.getByText(/Listening to NM2 1.12 Bluetooth/).waitFor();
  await send([0x90, 61, 100], 'second');
  assert.equal(await page.getByRole('button', { name: 'Button 1', exact: true }).getAttribute('aria-pressed'), 'true');
  await page.evaluate(() => {
    window.fakeMidi.first.name = 'NM2 1.12';
    window.fakeMidi.first.state = 'connected';
    window.fakeMidi.access.onstatechange();
  });
  await page.getByText('Listening to NM2 1.12.', { exact: true }).waitFor();
  assert.equal(await page.getByRole('button', { name: 'Button 1', exact: true }).getAttribute('aria-pressed'), 'false');
  await page.getByLabel('NM2 input').selectOption('other');
  await page.getByText(/Listening to NM2 1.12 Bluetooth/).waitFor();
  await page.evaluate(() => {
    window.fakeMidi.second.state = 'disconnected';
    window.fakeMidi.access.onstatechange();
  });
  await page.getByText(/Selected NM2 input is disconnected/).waitFor();
  await page.getByLabel('NM2 input').selectOption('');
  await page.getByText('Listening to NM2 1.12.', { exact: true }).waitFor();
  await page.evaluate(() => {
    window.fakeMidi.first.name = 'NM2 1.3';
    window.fakeMidi.access.onstatechange();
  });
  assert.match(await page.getByRole('combobox', { name: 'OP-Z input', exact: true }).locator('option:checked').innerText(), /OP-Z input/);
  assert.match(await page.getByLabel('OP-Z output').locator('option:checked').innerText(), /OP-Z output/);
  assert.match(await page.getByLabel('IAC output').locator('option:checked').innerText(), /IAC Driver Bus 1/);
  assert.equal(await page.getByLabel('C1 encoder speed').inputValue(), '2');
  await page.getByLabel('Theme').selectOption('light');
  await page.getByLabel('Button 1 note').selectOption('60');
  await page.getByLabel('Button 1 duration').fill('1000');
  await page.getByLabel('Button 1 duration').blur();
  await page.waitForFunction(() => document.documentElement.dataset.theme === 'light');
  await page.getByRole('button', { name: 'Close' }).click();
  await send([0x95, 60, 99], 'opz'); await send([0xf8], 'opz'); await send([0xfc], 'opz');
  assert.deepEqual((await page.evaluate(() => window.fakeMidi.iac.messages)).slice(-3), [[0x95, 60, 99], [0xf8], [0xfc]]);
  await page.evaluate(() => { window.fakeMidi.iac.fail = true; });
  await send([0xb0, 7, 22], 'opz');
  assert.match(await page.getByRole('status').innerText(), /Could not forward OP-Z MIDI/);
  await page.evaluate(() => { window.fakeMidi.iac.fail = false; });
  await send([0xb0, 7, 23], 'opz');
  assert.deepEqual((await page.evaluate(() => window.fakeMidi.iac.messages)).at(-1), [0xb0, 7, 23]);
  await page.getByRole('button', { name: 'Settings' }).click();
  assert.equal(await page.getByLabel('IAC output').locator('option[value="opz-out"]').count(), 0);
  await page.getByLabel('IAC output').selectOption('iac');
  await page.getByLabel('OP-Z output').selectOption('iac');
  assert.equal(await page.getByText('Choose separate OP-Z and IAC outputs.').count(), 1);
  const beforeCollision = await page.evaluate(() => window.fakeMidi.iac.messages.length);
  await send([0xb0, 7, 24], 'opz');
  assert.equal(await page.evaluate(() => window.fakeMidi.iac.messages.length), beforeCollision);
  await page.locator('label').filter({ hasText: /^OP-Z output/ }).locator('select').selectOption('');
  await page.getByRole('button', { name: 'Close' }).click();
  await page.evaluate(() => { window.fakeMidi.iac.state = 'disconnected'; window.fakeMidi.access.onstatechange(); });
  await page.getByRole('button', { name: 'Settings' }).click();
  await page.getByLabel('IAC output').getByRole('option', { name: 'Selected output (disconnected)' }).waitFor({ state: 'attached' });
  await page.getByRole('button', { name: 'Close' }).click();
  await page.evaluate(() => { window.fakeMidi.iac.state = 'connected'; window.fakeMidi.access.onstatechange(); });
  await page.getByRole('button', { name: 'Settings' }).click();
  await page.getByLabel('IAC output').getByRole('option', { name: 'IAC Driver Bus 1' }).waitFor({ state: 'attached' });
  await page.getByRole('button', { name: 'Close' }).click();
  await send([0xb0, 7, 25], 'opz');
  assert.deepEqual((await page.evaluate(() => window.fakeMidi.iac.messages)).at(-1), [0xb0, 7, 25]);
  await send([0xfa], 'opz');
  for (const width of [1280, 390]) {
    await page.setViewportSize({ width, height: 1200 });
    const top = (await page.locator('.device').boundingBox()).y;
    assert.ok(top <= 125, `NM2 should be top-aligned at ${width}px, got ${top}px`);
    for (const note of [66, 72, 65, 71, 60]) {
      await down(note); await up(note);
      assert.equal((await page.locator('.device').boundingBox()).y, top, `NM2 moved after switching modes at ${width}px`);
    }
  }
  await page.setViewportSize({ width: 1280, height: 720 });
  const beforeTrackMute = await page.evaluate(() => window.fakeMidi.output.messages.length);
  await down(61); await down(77);
  assert.deepEqual((await page.evaluate(() => window.fakeMidi.output.messages)).slice(beforeTrackMute), [[0xb0, 53, 1]],
    'track then ALT mutes without assuming the previous mute state');
  await down(77);
  assert.equal(await page.evaluate(() => window.fakeMidi.output.messages.length), beforeTrackMute + 1,
    'duplicate ALT note-on does not act as a second tap');
  await up(77); await down(77);
  assert.deepEqual((await page.evaluate(() => window.fakeMidi.output.messages)).at(-1), [0xb0, 53, 0],
    'a second ALT tap unmutes the held track');
  await up(77); await up(61);
  await down(61); await down(77); await up(77); await up(61);
  assert.deepEqual((await page.evaluate(() => window.fakeMidi.output.messages)).at(-1), [0xb0, 53, 1],
    'a new gesture always mutes');
  await down(61); await down(77); await up(77);
  await page.waitForTimeout(425);
  await down(77); await up(77); await up(61);
  assert.deepEqual((await page.evaluate(() => window.fakeMidi.output.messages)).slice(-2), [[0xb0, 53, 1], [0xb0, 53, 1]],
    'ALT taps outside the double-tap window both mute');
  const beforeMultiMute = await page.evaluate(() => window.fakeMidi.output.messages.length);
  await down(61); await down(73); await down(77); await up(77); await down(77); await up(77);
  assert.deepEqual((await page.evaluate(() => window.fakeMidi.output.messages)).slice(beforeMultiMute),
    [[0xb0, 53, 1], [0xbc, 53, 1], [0xb0, 53, 0], [0xbc, 53, 0]],
    'both taps address every held track using its OP-Z channel');
  await up(73); await up(61);
  await down(77); await down(74); await up(74); await up(77);
  assert.deepEqual((await page.evaluate(() => window.fakeMidi.output.messages)).at(-1), [0xb0, 55, 9],
    'ALT before button 10 selects mute group 10');
  const beforeInvalidGroup = await page.evaluate(() => window.fakeMidi.output.messages.length);
  await down(77); await down(75); await up(75); await up(77);
  assert.equal(await page.evaluate(() => window.fakeMidi.output.messages.length), beforeInvalidGroup);
  assert.match(await page.getByRole('status').innerText(), /Mute groups are available on buttons 1–10/);
  await page.evaluate(() => { window.fakeMidi.output.failCC = true; });
  await down(61); await down(77);
  assert.match(await page.getByRole('status').innerText(), /Could not mute track 1/);
  await up(77);
  await page.evaluate(() => { window.fakeMidi.output.failCC = false; });
  await down(77); await up(77); await up(61);
  assert.deepEqual((await page.evaluate(() => window.fakeMidi.output.messages)).at(-1), [0xb0, 53, 1],
    'a failed mute does not arm a double-tap unmute');
  const beforeAllMute = await page.evaluate(() => window.fakeMidi.output.messages.length);
  await down(60); await down(77); await up(77); await down(77); await up(77); await up(60);
  assert.deepEqual((await page.evaluate(() => window.fakeMidi.output.messages)).slice(beforeAllMute), [
    ...Array.from({ length: 16 }, (_, index) => [0xb0 + index, 53, 1]),
    ...Array.from({ length: 16 }, (_, index) => [0xb0 + index, 53, 0]),
  ], 'C1 and one or two ALT taps mute or unmute all 16 tracks');
  await down(60); await down(77); await up(77); await up(60);
  assert.deepEqual((await page.evaluate(() => window.fakeMidi.output.messages)).slice(-16),
    Array.from({ length: 16 }, (_, index) => [0xb0 + index, 53, 1]),
    'a new mute-all gesture always mutes');
  await page.evaluate(() => { window.fakeMidi.output.failCC = true; });
  await down(60); await down(77); await up(77);
  assert.match(await page.getByRole('status').innerText(), /Could not mute tracks/);
  await page.evaluate(() => { window.fakeMidi.output.failCC = false; });
  await down(77); await up(77); await up(60);
  assert.deepEqual((await page.evaluate(() => window.fakeMidi.output.messages)).slice(-16),
    Array.from({ length: 16 }, (_, index) => [0xb0 + index, 53, 1]),
    'failed mute-all does not arm unmute-all');
  const beforeC1Track = await page.evaluate(() => window.fakeMidi.output.messages.length);
  await down(60); await down(61); await up(61); await up(60);
  assert.equal(await page.evaluate(() => window.fakeMidi.output.messages.length), beforeC1Track,
    'C1 before a track does not select a mute group');
  await page.evaluate(() => { window.fakeMidi.output.messages.length = 0; });
  await down(61);
  await page.evaluate(() => {
    const port = { id: 'unrelated', name: 'Other device', state: 'connected', onmidimessage: null };
    window.fakeMidi.access.inputs.set(port.id, port);
    window.fakeMidi.access.onstatechange();
  });
  assert.equal(await page.getByRole('button', { name: 'Button 1', exact: true }).getAttribute('aria-pressed'), 'true');
  await up(61);
  await down(66); await up(66); await down(61);
  assert.deepEqual((await page.evaluate(() => window.fakeMidi.output.messages)).at(-1), [0x90, 60, 100]);
  await page.evaluate(() => {
    window.fakeMidi.first.state = 'disconnected';
    window.fakeMidi.opz.state = 'disconnected';
    window.fakeMidi.output.state = 'disconnected';
    window.fakeMidi.access.onstatechange();
  });
  await page.getByText(/Could not release a drum note on OP-Z/).waitFor();
  assert.equal(await page.getByRole('button', { name: 'Button 1', exact: true }).getAttribute('aria-pressed'), 'false');
  await page.getByRole('button', { name: 'Settings' }).click();
  await page.getByLabel('OP-Z output').getByRole('option', { name: 'Automatic', exact: true }).waitFor({ state: 'attached' });
  await page.getByRole('button', { name: 'Close' }).click();
  await page.evaluate(() => {
    const { first, opz, output, access } = window.fakeMidi;
    access.inputs.delete(first.id);
    access.inputs.delete(opz.id);
    access.outputs.delete(output.id);
    first.id = 'nm2-reconnected';
    opz.id = 'opz-in-reconnected';
    output.id = 'opz-out-reconnected';
    first.state = 'connected';
    opz.state = 'connected';
    output.state = 'connected';
    window.fakeMidi.second.state = 'connected';
    access.inputs.set(first.id, first);
    access.inputs.set(opz.id, opz);
    access.outputs.set(output.id, output);
    access.onstatechange();
  });
  await page.getByText(/Listening to NM2 1.3/).waitFor();
  await page.waitForFunction(() => window.fakeMidi.output.messages.some(bytes => bytes[0] === 0x80 && bytes[1] === 60));
  await down(60); await up(60);
  await down(77); await down(61); await up(61); await up(77);
  assert.deepEqual((await page.evaluate(() => window.fakeMidi.output.messages)).at(-1), [0xb0, 55, 0]);
  await page.evaluate(() => { window.fakeMidi.output.messages.length = 0; });
  await page.getByRole('button', { name: 'Settings' }).click();
  await page.getByLabel('NM2 input').selectOption('nm2-reconnected');
  await page.getByRole('button', { name: 'Close' }).click();
  await send([0x90, 61, 100], 'second');
  assert.equal(await page.getByRole('button', { name: 'Button 1', exact: true }).getAttribute('aria-pressed'), 'false');
  await down(61);
  await down(62);
  assert.equal(await page.getByRole('button', { name: 'Button 1', exact: true }).getAttribute('aria-pressed'), 'true');
  assert.equal(await page.getByRole('button', { name: 'Button 1', exact: true }).getAttribute('aria-disabled'), null);
  assert.equal(await page.getByRole('heading', { name: 'TRACKS' }).count(), 1);
  assert.equal(await page.getByLabel('Track 1 pan unknown').count(), 1);
  await send([0x90, 61, 0]);
  await up(62);
  assert.equal(await page.getByRole('heading', { name: 'TRACKS' }).count(), 0);

  await down(65); await up(65); // C4
  const recordButton = page.getByRole('button', { name: 'Button 2: Hold to record; tap to undo or redo' });
  const playbackButton = page.getByRole('button', { name: 'Button 3: Play or stop automation' });
  assert.equal(await recordButton.locator('svg circle').count(), 1);
  assert.equal(await playbackButton.locator('svg path').count(), 1);
  const checkAutomationIcons = async () => {
    for (const button of [recordButton, playbackButton]) {
      const bounds = await button.boundingBox();
      const icon = await button.locator('svg').boundingBox();
      assert.ok(icon.width >= 10 && icon.height >= 10 && icon.x >= bounds.x && icon.y >= bounds.y &&
        icon.x + icon.width <= bounds.x + bounds.width && icon.y + icon.height <= bounds.y + bounds.height,
      'automation icon fits inside its button');
    }
  };
  await checkAutomationIcons();
  await down(61); await down(67); await up(67); await up(61);
  assert.match(await page.getByLabel('Current state').innerText(), /L · SCENE 1/);
  await down(61); await down(64); await up(64); await up(61);
  assert.match(await page.getByLabel('Current state').innerText(), /R · SCENE 1/);
  assert.deepEqual(await page.evaluate(() => JSON.parse(localStorage.getItem('opz-nm2:scenes:v1')).project.assignments), { L: 1, R: 1 });
  await down(77); await down(61); await up(61); await up(77);
  assert.match(await page.getByLabel('Current state').innerText(), /L · —/);
  await down(64); await down(61); await up(61); await up(64);
  assert.match(await page.getByLabel('Current state').innerText(), /L · SCENE 1/);
  await down(77); await down(64); await up(64); await up(77);
  await down(64); await down(61); await up(61); await up(64);
  assert.deepEqual(await page.evaluate(() => JSON.parse(localStorage.getItem('opz-nm2:scenes:v1')).project.assignments), { L: null, R: null });
  await down(64); await down(68); await up(68); await up(64);
  await down(61); await down(64); await up(64); await up(61);
  assert.deepEqual(await page.evaluate(() => JSON.parse(localStorage.getItem('opz-nm2:scenes:v1')).project.assignments), { L: null, R: null });
  await down(60); await down(65);
  assert.match(await page.getByRole('status').innerText(), /Start the OP-Z sequencer/);
  assert.match(await page.locator('footer').innerText(), /C1 MIXER/);
  await up(65); await up(60);
  await down(65); await down(60);
  assert.match(await page.locator('footer').innerText(), /C4 CROSSFADE/);
  await up(60); await up(65);

  await down(66); await up(66);
  assert.match(await page.locator('footer').innerText(), /C2 DRUM KIT/);
  assert.equal(await page.getByRole('heading', { name: 'DRUM KIT 1' }).count(), 1);
  assert.equal(await page.getByRole('group', { name: /^Kit slot / }).count(), 12);
  assert.equal(await page.getByRole('group', { name: 'Kit slot 1', exact: true }).innerText(), '1\n1:C4\n100\n1000 ms');
  assert.equal(await page.getByRole('group', { name: 'Kit slot 2', exact: true }).innerText(), '2\n—\n100\n250 ms');
  assert.equal(await page.getByLabel('Note repeat').innerText(), 'REPEAT 1/8\nGROOVE 0%\nBPM —');
  await send([0xb0, 1, 25]); await send([0xb1, 2, 65]);
  await down(77); await send([0xb0, 1, 45]); await send([0xb1, 2, 75]);
  assert.equal(await page.getByLabel('Note repeat').innerText(), 'REPEAT 1/8T\nGROOVE 4%\nBPM —');
  await send([0xb0, 1, 25]); await send([0xb1, 2, 65]); await up(77);
  assert.equal(await page.getByLabel('Note repeat').innerText(), 'REPEAT 1/8\nGROOVE 0%\nBPM —');
  await down(72); await up(72);
  assert.match(await page.locator('footer').innerText(), /C3 PERFORMANCE FX/);
  assert.equal(await page.getByLabel('Current state').innerText(), '');

  await down(71); await up(71); // C5
  assert.match(await page.getByLabel('Current state').innerText(), /MIDI CHANNEL 14/);
  const beforeSamplerOpz = await page.evaluate(() => window.fakeMidi.output.messages.length);
  for (const [button, note, label] of [[61, 71, 'Count-in off'], [62, 72, 'Count-in on'],
    [63, 75, 'Delete'], [64, 76, 'Finalize take']]) {
    assert.equal(await page.getByRole('button', { name: `Button ${button - 60}: ${label}` }).count(), 1);
    await down(button);
    assert.deepEqual((await page.evaluate(() => window.fakeMidi.iac.messages)).at(-1), [0x9d, note, 100]);
    await up(button);
    assert.deepEqual((await page.evaluate(() => window.fakeMidi.iac.messages)).at(-1), [0x8d, note, 0]);
  }
  assert.equal(await page.evaluate(() => window.fakeMidi.output.messages.length), beforeSamplerOpz,
    'sampler control notes are not sent to OP-Z');
  await down(61); await page.waitForTimeout(300);
  assert.deepEqual((await page.evaluate(() => window.fakeMidi.iac.messages)).at(-1), [0x9d, 71, 100],
    'sampler notes remain held until release');
  await down(71); await up(71);
  await down(62);
  assert.deepEqual((await page.evaluate(() => window.fakeMidi.iac.messages)).at(-1), [0x9e, 72, 100],
    'sampler controls use the selected C5 channel');
  await up(62);
  await up(61);
  assert.deepEqual((await page.evaluate(() => window.fakeMidi.iac.messages)).at(-1), [0x8d, 71, 0],
    'release uses the channel on which the note was started');
  await down(71); await up(71); await down(71); await up(71);
  await page.evaluate(() => { window.fakeMidi.iac.failOn = true; });
  await down(62);
  assert.match(await page.getByRole('status').innerText(), /Could not send sampler control note-on to IAC/);
  await up(62);
  await page.evaluate(() => { window.fakeMidi.iac.failOn = false; });
  await down(61);
  await page.evaluate(() => { window.fakeMidi.iac.failOff = true; });
  await up(61);
  assert.match(await page.getByRole('status').innerText(), /Could not release a sampler control note/);
  await page.evaluate(() => { window.fakeMidi.iac.failOff = false; });
  await down(66); await up(66);
  assert.deepEqual((await page.evaluate(() => window.fakeMidi.iac.messages)).at(-1), [0x8d, 71, 0],
    'a mode change retries a failed note-off');
  await down(71); await up(71);
  await down(61); await send([0xb0, 1, 25]); await up(61);
  assert.match(await page.getByLabel('Current state').innerText(), /L\s+UNASSIGNED/);
  await down(67); await send([0xb0, 1, 25]); await up(67);
  assert.equal(await page.getByRole('img', { name: 'Left encoder', exact: true }).count(), 1);
  assert.match(await page.getByLabel('Current state').innerText(), /CC 1/);
  await page.getByRole('button', { name: 'Settings' }).click();
  await page.getByRole('combobox', { name: 'OP-Z input', exact: true }).selectOption('opz-in-reconnected');
  await page.getByLabel('OP-Z output').selectOption('opz-out-reconnected');
  await page.getByRole('button', { name: 'Close' }).click();
  for (const [channel, encoderValue] of [[14, 26], [15, 27], [16, 28]]) {
    assert.match(await page.getByLabel('Current state').innerText(), new RegExp(`MIDI CHANNEL ${channel}`));
    await send([0xb0 + channel - 1, 1, 64], 'opz');
    await send([0xb0, 1, encoderValue]);
    assert.deepEqual((await page.evaluate(() => window.fakeMidi.output.messages)).at(-1),
      [0xb0 + channel - 1, 1, 65]);
    await down(71); await up(71);
  }
  assert.match(await page.getByLabel('Current state').innerText(), /MIDI CHANNEL 14/);
  await down(71); await up(71); await down(71); await up(71);
  await down(77); await send([0xb0, 1, 25]); await up(77);
  await down(60); await up(60);
  await down(77); await down(61);
  assert.deepEqual((await page.evaluate(() => window.fakeMidi.output.messages)).at(-1), [0xb0, 55, 0]);
  assert.equal(await page.getByRole('heading', { name: 'TRACKS' }).count(), 0);
  await up(77);
  const afterMute = await page.evaluate(() => window.fakeMidi.output.messages.length);
  await send([0xb0, 1, 25]);
  assert.equal(await page.evaluate(() => window.fakeMidi.output.messages.length), afterMute);
  await up(61);
  await down(61); await down(60); await send([0xb0, 1, 26]); await up(60); await up(61);
  assert.deepEqual((await page.evaluate(() => window.fakeMidi.output.messages)).slice(afterMute),
    Array.from({ length: 2 }, () => [0xb0, 34, 1]),
    'track before C1 selects filters');
  await send([0xb0, 1, 25]);
  const beforeC1Filter = await page.evaluate(() => window.fakeMidi.output.messages.length);
  await down(60); await down(61); await send([0xb0, 1, 24]); await up(61); await up(60);
  assert.deepEqual((await page.evaluate(() => window.fakeMidi.output.messages)).slice(beforeC1Filter),
    Array.from({ length: 2 }, () => [0xb0, 34, 127]));
  await down(61);
  const beforeTrack1 = await page.evaluate(() => window.fakeMidi.output.messages.length);
  await send([0xb0, 1, 26]); await send([0xb1, 2, 65]); await send([0xb1, 2, 66]);
  assert.deepEqual((await page.evaluate(() => window.fakeMidi.output.messages)).slice(beforeTrack1),
    [...Array.from({ length: 4 }, () => [0xb0, 46, 1]), ...Array.from({ length: 2 }, () => [0xb0, 47, 1])]);
  await send([0xb0, 16, 64], 'opz');
  const beforeTrack1Tilt = await page.evaluate(() => window.fakeMidi.iac.messages.length);
  const opzBeforeTrack1Tilt = await page.evaluate(() => window.fakeMidi.output.messages.length);
  await send([0xb3, 75, 120]);
  assert.deepEqual((await page.evaluate(() => window.fakeMidi.iac.messages)).slice(beforeTrack1Tilt), [[0xb0, 16, 0]]);
  const activeLevel = page.getByRole('img', { name: 'Track 1 level 0, OP-Z base 64', exact: true });
  assert.ok(Math.abs(await activeLevel.locator('.dial-base').evaluate(node => parseFloat(node.style.transform.slice(7))) - (64 / 127 * 270 - 135)) < 0.001);
  assert.equal(await activeLevel.locator('.dial-base').evaluate(node => getComputedStyle(node).backgroundColor), 'rgb(102, 102, 102)');
  await page.evaluate(() => { document.documentElement.dataset.theme = 'dark'; });
  assert.equal(await activeLevel.locator('.dial-base').evaluate(node => getComputedStyle(node).backgroundColor), 'rgb(170, 170, 170)');
  await page.evaluate(() => { document.documentElement.dataset.theme = 'light'; });
  assert.equal(await page.evaluate(() => window.fakeMidi.output.messages.length), opzBeforeTrack1Tilt);
  const beforeFeedback = await page.evaluate(() => window.fakeMidi.iac.messages.length);
  await send([0xb0, 16, 70], 'opz');
  const forwarded = (await page.evaluate(() => window.fakeMidi.iac.messages)).slice(beforeFeedback);
  assert.equal(forwarded.length, 1);
  assert.equal(forwarded[0][2], 0);
  assert.ok(Math.abs(await page.getByRole('img', { name: 'Track 1 level 0, OP-Z base 70', exact: true }).locator('.dial-base').evaluate(node => parseFloat(node.style.transform.slice(7))) - (70 / 127 * 270 - 135)) < 0.001);
  await send([0xb3, 75, 50]);
  assert.equal(await page.getByRole('img', { name: 'Track 1 level 70', exact: true }).locator('.dial-base').count(), 0);
  await up(61);
  await down(77); await send([0xb3, 75, 113]); await up(77);
  assert.deepEqual((await page.evaluate(() => window.fakeMidi.iac.messages)).at(-1), [0xb0, 16, 70]);
  await page.getByRole('button', { name: 'Settings' }).click();
  assert.equal(await page.getByLabel('Track 1 LPF CC').isEnabled(), true);
  assert.equal(await page.getByLabel('Track 1 LPF CC').inputValue(), '3');
  assert.equal(await page.getByLabel('Track 2 LPF CC').inputValue(), '',
    'saved unassigned mappings are preserved');
  await page.getByLabel('Track 2 LPF CC').selectOption('3');
  await page.getByLabel('Track 2 HPF CC').selectOption('4');
  await page.getByRole('button', { name: 'Close' }).click();
  await down(60); await down(62);
  const beforeFilters = await page.evaluate(() => window.fakeMidi.output.messages.length);
  await send([0xb0, 1, 55]);
  assert.equal(await page.getByRole('img', { name: 'Left encoder clockwise' }).count(), 1);
  await send([0xb1, 2, 67]);
  assert.deepEqual((await page.evaluate(() => window.fakeMidi.output.messages)).slice(beforeFilters),
    [...Array.from({ length: 58 }, () => [0xb1, 34, 1]), ...Array.from({ length: 2 }, () => [0xb1, 35, 1])]);
  await up(62); await up(60);
  await page.getByRole('button', { name: 'Settings' }).click();
  await page.getByLabel('C1 encoder speed').selectOption('3');
  await page.getByRole('button', { name: 'Close' }).click();
  await send([0xb0, 15, 73], 'opz'); await send([0xb1, 15, 45], 'opz');
  await send([0xb0, 16, 64], 'opz'); await send([0xb1, 16, 70], 'opz');
  await down(61); await down(62);
  const beforePan = await page.evaluate(() => window.fakeMidi.output.messages.length);
  await send([0xb0, 1, 50]);
  assert.equal(await page.getByRole('img', { name: 'Left encoder counterclockwise' }).count(), 1);
  assert.equal(await page.getByRole('img', { name: 'Track 1 pan 58' }).count(), 1);
  assert.equal(await page.getByRole('img', { name: 'Track 2 pan 30' }).count(), 1);
  assert.deepEqual((await page.evaluate(() => window.fakeMidi.output.messages)).slice(beforePan),
    [...Array.from({ length: 15 }, () => [0xb0, 46, 127]), ...Array.from({ length: 15 }, () => [0xb1, 46, 127])]);
  const beforeLevel = await page.evaluate(() => window.fakeMidi.output.messages.length);
  await send([0xb1, 2, 80]);
  assert.deepEqual((await page.evaluate(() => window.fakeMidi.output.messages)).slice(beforeLevel),
    [...Array.from({ length: 39 }, () => [0xb0, 47, 1]), ...Array.from({ length: 39 }, () => [0xb1, 47, 1])]);
  await send([0xb0, 15, 12], 'opz');
  const beforeDelayedFeedback = await page.evaluate(() => window.fakeMidi.output.messages.length);
  await send([0xb0, 1, 51]);
  assert.deepEqual((await page.evaluate(() => window.fakeMidi.output.messages)).slice(beforeDelayedFeedback),
    [...Array.from({ length: 3 }, () => [0xb0, 46, 1]), ...Array.from({ length: 3 }, () => [0xb1, 46, 1])]);
  await up(61); await up(62);
  await send([0xb0, 1, 127]);
  await send([0xb0, 15, 126], 'opz'); await send([0xb1, 15, 0], 'opz');
  await down(61); await down(62);
  const beforeWrap = await page.evaluate(() => window.fakeMidi.output.messages.length);
  await send([0xb0, 1, 0]);
  assert.deepEqual((await page.evaluate(() => window.fakeMidi.output.messages)).slice(beforeWrap),
    [...Array.from({ length: 3 }, () => [0xb0, 46, 1]), ...Array.from({ length: 3 }, () => [0xb1, 46, 1])]);
  const beforeReverseWrap = await page.evaluate(() => window.fakeMidi.output.messages.length);
  await send([0xb0, 1, 127]);
  assert.deepEqual((await page.evaluate(() => window.fakeMidi.output.messages)).slice(beforeReverseWrap),
    [...Array.from({ length: 3 }, () => [0xb0, 46, 127]), ...Array.from({ length: 3 }, () => [0xb1, 46, 127])]);
  await up(61); await up(62);
  await down(71); await up(71);
  const beforeAssignment = await page.evaluate(() => window.fakeMidi.output.messages.length);
  await down(67); await send([0xb0, 1, 20]); await up(67);
  assert.equal(await page.evaluate(() => window.fakeMidi.output.messages.length), beforeAssignment);
  await send([0xbf, 1, 40], 'opz');
  await send([0xb0, 1, 22]);
  assert.deepEqual((await page.evaluate(() => window.fakeMidi.output.messages)).at(-1), [0xbf, 1, 42]);
  await page.evaluate(() => { window.fakeMidi.output.messages.length = 0; });
  await down(60); await down(65);
  assert.match(await page.getByRole('status').innerText(), /Start the OP-Z sequencer/);
  assert.equal(await page.evaluate(() => window.fakeMidi.output.messages.length), 0);
  await up(65); await up(60);
  await send([0xfa], 'opz');
  await down(60); await down(65);
  assert.match(await page.getByRole('status').innerText(), /Select a working OP-Z pattern/);
  assert.equal(await page.evaluate(() => window.fakeMidi.output.messages.length), 0);
  await up(65); await up(60);
  await page.getByRole('button', { name: 'Settings' }).click();
  await send([0xc2, 4], 'opz');
  await page.getByText('Observed working pattern: project 3, pattern 5').waitFor();
  await page.getByRole('button', { name: 'Close' }).click();
  await send([0xfc], 'opz');
  await down(60); await down(65);
  assert.match(await page.getByRole('status').innerText(), /Start the OP-Z sequencer/);
  assert.equal(await page.evaluate(() => window.fakeMidi.output.messages.length), 0);
  await up(65); await up(60);
  await send([0xfb], 'opz');
  await down(60); await down(65);
  await page.getByText(/Sync commands sent/).waitFor();
  assert.match(await page.getByRole('status').innerText(), /0 \/ 256 CC values observed/);
  const messages = await page.evaluate(() => window.fakeMidi.output.messages);
  assert.equal(messages.length, 258);
  assert.deepEqual(messages[0], [0xc9, 15]);
  assert.deepEqual(messages.at(-1), [0xc2, 4]);
  await send([0xc2, 4], 'opz');
  await send([0xb0, 1, 0], 'opz'); await send([0xb0, 1, 10], 'opz');
  await send([0xbf, 16, 127], 'opz');
  assert.match(await page.getByRole('status').innerText(), /2 \/ 256 CC values observed/);
  await send([0xc2, 4], 'opz');
  assert.match(await page.getByRole('status').innerText(), /0 \/ 256 CC values observed/);
  await up(65); await up(60);
  await send([0xc2, 4], 'opz');
  const beforeIgnoredInput = await page.evaluate(() => window.fakeMidi.output.messages.length);
  await down(60); await down(65);
  await page.evaluate(() => {
    for (const data of [[0x80, 65, 0], [0x80, 60, 0], [0xb0, 1, 100], [0xb3, 75, 100],
      [0x90, 61, 100], [0x80, 61, 0], [0x90, 66, 100], [0x80, 66, 0]]) {
      window.fakeMidi.first.onmidimessage({ data: new Uint8Array(data), timeStamp: performance.now() });
    }
  });
  assert.match(await page.locator('footer').innerText(), /C1 MIXER/);
  await page.getByText(/Sync commands sent/).waitFor();
  assert.equal(await page.evaluate(() => window.fakeMidi.output.messages.length), beforeIgnoredInput + 258);
  assert.deepEqual((await page.evaluate(() => window.fakeMidi.output.messages)).at(-1), [0xc2, 4]);
  assert.equal(await page.getByRole('button', { name: 'Button 1', exact: true }).getAttribute('aria-pressed'), 'false');
  await down(66); await up(66);
  assert.match(await page.locator('footer').innerText(), /C2 DRUM KIT/);
  await down(60); await up(60);
  await send([0xb1, 16, 64], 'opz');
  await send([0xb2, 16, 70], 'opz');
  await send([0xb1, 3, 80], 'opz');
  await send([0xb3, 75, 127]);
  const beforeTilt = await page.evaluate(() => window.fakeMidi.iac.messages.length);
  const beforeOpzTilt = await page.evaluate(() => window.fakeMidi.output.messages.length);
  await down(62); await down(63);
  await page.waitForFunction(count => {
    const sent = window.fakeMidi.iac.messages.slice(count);
    return sent.some(bytes => bytes[0] === 0xb1 && bytes[1] === 16 && bytes[2] < 64) &&
      sent.some(bytes => bytes[0] === 0xb2 && bytes[1] === 16 && bytes[2] < 70);
  }, beforeTilt);
  await send([0xb3, 75, 55]); await up(62); await up(63);
  await down(77); await send([0xb3, 75, 113]); await up(77);
  assert.deepEqual((await page.evaluate(() => window.fakeMidi.iac.messages)).slice(-2), [[0xb1, 16, 64], [0xb2, 16, 70]]);
  assert.equal(await page.evaluate(() => window.fakeMidi.output.messages.length), beforeOpzTilt, 'Y tilt and reset never reach OP-Z');
  await send([0xb2, 74, 0]);
  const beforeFilterTilt = await page.evaluate(() => window.fakeMidi.iac.messages.length);
  await down(62);
  await page.waitForFunction(count => window.fakeMidi.iac.messages.slice(count).some(bytes => bytes[0] === 0xb1 && bytes[1] === 3 && bytes[2] < 80), beforeFilterTilt);
  await send([0xb2, 74, 45]); await up(62);
  const beforeReset = await page.evaluate(() => window.fakeMidi.iac.messages.length);
  await send([0xb3, 75, 113]);
  assert.equal(await page.evaluate(() => window.fakeMidi.iac.messages.length), beforeReset, 'extreme Y without ALT does not reset');
  await down(77); await down(60); await up(60);
  assert.equal(await page.evaluate(() => window.fakeMidi.iac.messages.length), beforeReset, 'ALT then C1 no longer resets');
  await send([0xb3, 75, 112]);
  assert.equal(await page.evaluate(() => window.fakeMidi.iac.messages.length), beforeReset, 'Y below the positive threshold does not reset');
  await send([0xb3, 75, 113]);
  assert.deepEqual((await page.evaluate(() => window.fakeMidi.iac.messages)).at(-1), [0xb1, 3, 80]);
  await send([0xb3, 75, 114]); await up(77);
  assert.equal(await page.evaluate(() => window.fakeMidi.iac.messages.length), beforeReset + 1,
    'remaining at an extreme does not repeatedly restore faders');
  await down(62); await send([0xb2, 74, 0]);
  await page.waitForFunction(count => window.fakeMidi.iac.messages.length > count, beforeReset + 1);
  await send([0xb2, 74, 45]); await up(62);
  const beforeNegativeReset = await page.evaluate(() => window.fakeMidi.iac.messages.length);
  await down(77); await send([0xb3, 75, 6]);
  assert.equal(await page.evaluate(() => window.fakeMidi.iac.messages.length), beforeNegativeReset,
    'Y below the negative threshold does not reset');
  await send([0xb3, 75, 5]); await up(77);
  assert.deepEqual((await page.evaluate(() => window.fakeMidi.iac.messages)).at(-1), [0xb1, 3, 80],
    'the negative threshold resets faders too');
  assert.equal(await page.evaluate(() => window.fakeMidi.output.messages.length), beforeOpzTilt, 'X tilt and reset never reach OP-Z');
  await send([0xb1, 15, 73], 'opz');
  await down(62);
  assert.equal(await page.getByRole('img', { name: 'Track 2 pan 73' }).count(), 1);
  await up(62);
  await page.getByRole('button', { name: 'Settings' }).click();
  await page.getByLabel('Button 1 note').selectOption('60');
  await page.getByLabel('Button 1 duration').fill('1000');
  await page.getByLabel('Button 1 duration').blur();
  await page.getByLabel('Button 2 note').selectOption('60');
  await page.getByRole('button', { name: 'Close' }).click();
  await down(66); await up(66);
  const beforeDrumIac = await page.evaluate(() => window.fakeMidi.iac.messages.length);
  await down(61);
  assert.deepEqual((await page.evaluate(() => window.fakeMidi.output.messages)).at(-1), [0x90, 60, 100]);
  assert.deepEqual((await page.evaluate(() => window.fakeMidi.iac.messages)).at(-1), [0x90, 60, 100]);
  await down(62);
  assert.match(await page.getByRole('status').innerText(), /already held/);
  await up(62); await up(61);
  assert.deepEqual((await page.evaluate(() => window.fakeMidi.output.messages)).at(-1), [0x80, 60, 0]);
  assert.deepEqual((await page.evaluate(() => window.fakeMidi.iac.messages)).slice(beforeDrumIac), [[0x90, 60, 100], [0x80, 60, 0]]);
  for (const failed of ['iac', 'output']) {
    await page.evaluate(failed => { window.fakeMidi[failed].failOn = true; }, failed);
    const before = await page.evaluate(() => ({ opz: window.fakeMidi.output.messages.length, iac: window.fakeMidi.iac.messages.length }));
    await down(61); await up(61);
    assert.match(await page.getByRole('status').innerText(), new RegExp(`Could not send drum note-on to ${failed === 'iac' ? 'IAC' : 'OP-Z'}`));
    const messages = await page.evaluate(() => ({ opz: window.fakeMidi.output.messages, iac: window.fakeMidi.iac.messages }));
    assert.deepEqual(messages.opz.slice(before.opz), failed === 'output' ? [] : [[0x90, 60, 100], [0x80, 60, 0]]);
    assert.deepEqual(messages.iac.slice(before.iac), failed === 'iac' ? [] : [[0x90, 60, 100], [0x80, 60, 0]]);
    await page.evaluate(failed => { window.fakeMidi[failed].failOn = false; }, failed);
  }
  await down(61);
  await page.evaluate(() => { window.fakeMidi.iac.failOff = true; });
  const beforePartialRelease = await page.evaluate(() => window.fakeMidi.output.messages.length);
  await up(61);
  assert.match(await page.getByRole('status').innerText(), /Could not release a drum note on IAC/);
  await page.evaluate(() => { window.fakeMidi.iac.failOff = false; });
  await page.getByRole('button', { name: 'Settings' }).click();
  await page.getByRole('button', { name: 'Release notes' }).click();
  assert.deepEqual((await page.evaluate(() => window.fakeMidi.output.messages)).slice(beforePartialRelease), [[0x80, 60, 0]]);
  assert.deepEqual((await page.evaluate(() => window.fakeMidi.iac.messages)).at(-1), [0x80, 60, 0]);
  await page.getByRole('button', { name: 'Close' }).click();
  await down(61);
  const beforeIacDisconnect = await page.evaluate(() => ({ opz: window.fakeMidi.output.messages.length, iac: window.fakeMidi.iac.messages.length }));
  await page.evaluate(() => { window.fakeMidi.iac.state = 'disconnected'; window.fakeMidi.access.onstatechange(); });
  await page.getByText(/Could not release a drum note on IAC/).waitFor();
  assert.deepEqual((await page.evaluate(() => window.fakeMidi.output.messages)).slice(beforeIacDisconnect.opz), [[0x80, 60, 0]]);
  await page.evaluate(() => { window.fakeMidi.iac.state = 'connected'; window.fakeMidi.access.onstatechange(); });
  await page.waitForFunction(count => window.fakeMidi.iac.messages.length === count + 1, beforeIacDisconnect.iac);
  assert.deepEqual((await page.evaluate(() => window.fakeMidi.iac.messages)).at(-1), [0x80, 60, 0]);
  assert.equal(await page.evaluate(() => window.fakeMidi.output.messages.length), beforeIacDisconnect.opz + 1);
  await up(61);
  await down(61); await down(72);
  assert.deepEqual((await page.evaluate(() => window.fakeMidi.output.messages)).at(-1), [0x80, 60, 0]);
  await up(72); await up(61);
  await down(66); await up(66);
  await down(61);
  await page.evaluate(() => { window.fakeMidi.output.failOff = true; });
  await up(61);
  assert.match(await page.getByRole('status').innerText(), /Could not release/);
  await page.evaluate(() => { window.fakeMidi.output.failOff = false; });
  await page.getByRole('button', { name: 'Settings' }).click();
  await page.getByRole('button', { name: 'Release notes' }).click();
  assert.deepEqual((await page.evaluate(() => window.fakeMidi.output.messages)).at(-1), [0x80, 60, 0]);
  await page.getByRole('button', { name: 'Close' }).click();
  await down(61);
  const beforeAdjustment = await page.evaluate(() => window.fakeMidi.output.messages.length);
  await send([0xb0, 1, 32]); await send([0xb1, 2, 49]);
  assert.equal(await page.evaluate(() => window.fakeMidi.output.messages.length), beforeAdjustment);
  assert.match(await page.getByLabel('Current state').innerText(), /110/);
  assert.match(await page.getByLabel('Current state').innerText(), /568 ms/);
  assert.equal(await page.getByRole('group', { name: 'Kit slot 1', exact: true }).innerText(), '1\n1:C4\n110\n568 ms');
  assert.match(await page.getByRole('group', { name: 'Kit slot 1', exact: true }).getAttribute('class'), /held/);
  assert.equal(await page.getByRole('button', { name: 'Button 1', exact: true }).getAttribute('aria-pressed'), 'true');
  await up(61);
  assert.equal(await page.getByRole('group', { name: 'Kit slot 1', exact: true }).innerText(), '1\n1:C4\n110\n568 ms');
  assert.deepEqual((await page.evaluate(() => window.fakeMidi.output.messages)).at(-1), [0x80, 60, 0]);
  await page.getByRole('button', { name: 'Settings' }).click();
  await page.getByLabel('Button 1 velocity').fill('100');
  await page.getByLabel('Button 1 velocity').blur();
  await page.getByLabel('Button 1 duration').fill('2');
  await page.getByLabel('Button 1 duration').blur();
  await page.getByRole('button', { name: 'Close' }).click();
  await down(61);
  await send([0xb1, 2, 48]);
  assert.match(await page.getByRole('group', { name: 'Kit slot 1', exact: true }).innerText(), /2 ms/);
  await send([0xb1, 2, 49]);
  assert.match(await page.getByRole('group', { name: 'Kit slot 1', exact: true }).innerText(), /3 ms/);
  await send([0xb1, 2, 48]);
  await send([0xb1, 2, 108]); await send([0xb1, 2, 40]); await send([0xb1, 2, 100]);
  assert.match(await page.getByRole('group', { name: 'Kit slot 1', exact: true }).innerText(), /1000 ms/);
  await send([0xb1, 2, 99]);
  assert.match(await page.getByRole('group', { name: 'Kit slot 1', exact: true }).innerText(), /984 ms/);
  await send([0xb1, 2, 100]);
  await send([0xb1, 2, 40]); await send([0xb1, 2, 108]); await send([0xb1, 2, 48]);
  assert.match(await page.getByRole('group', { name: 'Kit slot 1', exact: true }).innerText(), /2 ms/);
  await up(61);
  await send([0xb1, 2, 49]);
  await page.getByRole('button', { name: 'Settings' }).click();
  await page.getByLabel('Button 1 duration').fill('1001');
  await page.getByLabel('Button 1 duration').blur();
  assert.equal(await page.getByLabel('Button 1 duration').inputValue(), '2');
  assert.match(await page.getByRole('status').innerText(), /duration must be an integer from 2 to 1000/);
  await page.getByLabel('Button 1 duration').fill('40');
  await page.getByLabel('Button 1 duration').blur();
  await page.getByRole('button', { name: 'Close' }).click();
  const beforeTimer = await page.evaluate(() => window.fakeMidi.output.messages.length);
  await down(61);
  await page.waitForFunction(count => window.fakeMidi.output.messages.length === count + 2 && window.fakeMidi.output.messages.at(-1)?.[0] === 0x80, beforeTimer);
  await up(61);
  await page.getByRole('button', { name: 'Settings' }).click();
  await page.getByLabel('Button 1 duration').fill('200');
  await page.getByLabel('Button 1 duration').blur();
  await page.getByRole('button', { name: 'Close' }).click();
  await send([0xfc], 'opz');
  const beforeUnsyncedRepeat = await page.evaluate(() => window.fakeMidi.output.messages.length);
  await down(77); await down(61);
  assert.equal(await page.evaluate(() => window.fakeMidi.output.messages.length), beforeUnsyncedRepeat);
  assert.match(await page.getByRole('status').innerText(), /Start the OP-Z sequencer/);
  assert.equal(await page.getByRole('group', { name: 'Kit slot 1', exact: true }).getByRole('img', { name: 'Note repeat active' }).count(), 0);
  await up(61); await up(77);
  await send([0xfa], 'opz');
  await down(77); await down(61);
  assert.match(await page.getByRole('status').innerText(), /Waiting for a stable OP-Z MIDI clock/);
  await up(61); await up(77);
  await page.evaluate(() => {
    const now = performance.now();
    for (let i = 0; i < 48; i++) window.fakeMidi.opz.onmidimessage({
      data: new Uint8Array([0xf8]), timeStamp: now - (47 - i) * 60000 / (120 * 24),
    });
  });
  await page.waitForFunction(() => document.querySelector('[aria-label="Note repeat"]')?.textContent.includes('BPM 120'));
  const beforeRepeat = await page.evaluate(() => window.fakeMidi.output.messages.length);
  const beforeRepeatIac = await page.evaluate(() => window.fakeMidi.iac.messages.length);
  await down(77); await down(61);
  assert.equal(await page.getByRole('button', { name: 'Button 1', exact: true }).getByRole('img', { name: 'Note repeat active' }).count(), 1);
  assert.equal(await page.getByRole('group', { name: 'Kit slot 1', exact: true }).getByRole('img', { name: 'Note repeat active' }).count(), 1);
  assert.equal(await page.getByRole('group', { name: 'Kit slot 2', exact: true }).getByRole('img', { name: 'Note repeat active' }).count(), 0);
  for (const width of [1280, 375]) {
    await page.setViewportSize({ width, height: 812 });
    for (const pad of [page.getByRole('button', { name: 'Button 1', exact: true }), page.getByRole('group', { name: 'Kit slot 1', exact: true })]) {
      const bounds = await pad.boundingBox();
      const icon = await pad.getByRole('img', { name: 'Note repeat active' }).boundingBox();
      assert.ok(icon.x + icon.width / 2 > bounds.x + bounds.width / 2 && icon.y + icon.height / 2 < bounds.y + bounds.height / 2, `repeat icon is top-right at ${width}px`);
    }
  }
  await page.setViewportSize({ width: 1280, height: 720 });
  assert.equal(await page.evaluate(() => window.fakeMidi.output.messages.length), beforeRepeat, 'repeat waits for the beat');
  await send([0xf8], 'opz');
  assert.deepEqual((await page.evaluate(() => window.fakeMidi.output.messages)).slice(beforeRepeat), [[0x90, 60, 100]]);
  assert.deepEqual((await page.evaluate(() => window.fakeMidi.iac.messages)).slice(beforeRepeatIac).filter(bytes => (bytes[0] & 0xf0) === 0x90), [[0x90, 60, 100]]);
  await page.evaluate(() => {
    window.fakeMidi.clockTimer = setInterval(() => window.fakeMidi.opz.onmidimessage?.({
      data: new Uint8Array([0xf8]), timeStamp: performance.now(),
    }), 60000 / (120 * 24));
  });
  await page.waitForFunction(count => window.fakeMidi.output.messages.length >= count + 3, beforeRepeat);
  await up(77); await up(61);
  assert.equal(await page.getByRole('img', { name: 'Note repeat active' }).count(), 0);
  const afterRepeat = await page.evaluate(() => window.fakeMidi.output.messages.length);
  const repeatNotes = await page.evaluate(({ beforeRepeat, beforeRepeatIac }) => {
    const notes = bytes => (bytes[0] & 0xf0) === 0x90 || (bytes[0] & 0xf0) === 0x80;
    return {
      opz: window.fakeMidi.output.messages.slice(beforeRepeat).filter(notes),
      iac: window.fakeMidi.iac.messages.slice(beforeRepeatIac).filter(notes),
    };
  }, { beforeRepeat, beforeRepeatIac });
  assert.deepEqual(repeatNotes.iac, repeatNotes.opz, 'repeat note-on and note-off reach both outputs');
  assert.equal(repeatNotes.iac.at(-1)[0], 0x80);
  await page.waitForTimeout(350);
  assert.equal(await page.evaluate(() => window.fakeMidi.output.messages.length), afterRepeat);
  await down(61); await down(77); await up(61); await up(77);
  assert.equal(await page.getByRole('button', { name: 'Button 1', exact: true }).getByRole('img', { name: 'Note repeat active' }).count(), 1);
  assert.equal(await page.getByRole('group', { name: 'Kit slot 1', exact: true }).getByRole('img', { name: 'Note repeat active' }).count(), 1);
  const beforeLatch = await page.evaluate(() => window.fakeMidi.output.messages.length);
  await page.waitForFunction(count => window.fakeMidi.output.messages.length > count, beforeLatch);
  await down(61); await up(61);
  assert.equal(await page.getByRole('img', { name: 'Note repeat active' }).count(), 0);
  const afterLatch = await page.evaluate(() => window.fakeMidi.output.messages.length);
  await page.waitForTimeout(350);
  assert.equal(await page.evaluate(() => window.fakeMidi.output.messages.length), afterLatch);
  await down(77); await down(61);
  const beforeClockLoss = await page.evaluate(() => window.fakeMidi.output.messages.length);
  await page.waitForFunction(count => window.fakeMidi.output.messages.length > count, beforeClockLoss);
  await page.evaluate(() => clearInterval(window.fakeMidi.clockTimer));
  await page.getByText(/OP-Z MIDI clock stopped; note repeat was released/).waitFor();
  assert.equal(await page.getByRole('img', { name: 'Note repeat active' }).count(), 0);
  await page.waitForFunction(() => document.querySelector('[aria-label="Note repeat"]')?.textContent.includes('BPM —'));
  const afterClockLoss = await page.evaluate(() => window.fakeMidi.output.messages.length);
  await page.waitForTimeout(300);
  assert.equal(await page.evaluate(() => window.fakeMidi.output.messages.length), afterClockLoss);
  await up(61); await up(77);
  await page.getByRole('button', { name: 'Settings' }).click();
  await page.getByLabel('FX button 1 CC').selectOption('7');
  await page.getByRole('button', { name: 'Close' }).click();
  await down(72); await up(72);
  await send([0xb0, 7, 41], 'opz');
  await down(61); await send([0xb1, 2, 90]);
  assert.deepEqual((await page.evaluate(() => window.fakeMidi.output.messages)).at(-1), [0xb0, 7, 82]);
  await send([0xb0, 7, 82], 'opz');
  await send([0xb0, 1, 55]);
  await up(61);
  assert.deepEqual((await page.evaluate(() => window.fakeMidi.output.messages)).at(-1), [0xb0, 7, 64]);
  await down(61); await send([0xb1, 2, 99]);
  await page.evaluate(() => { window.fakeMidi.output.failCC = true; });
  await up(61);
  assert.match(await page.getByRole('status').innerText(), /Could not restore a temporary FX/);
  await page.evaluate(() => { window.fakeMidi.output.failCC = false; });
  await page.getByRole('button', { name: 'Settings' }).click();
  await page.getByRole('button', { name: 'Release notes, FX, scenes and tilt' }).click();
  assert.deepEqual((await page.evaluate(() => window.fakeMidi.output.messages)).at(-1), [0xb0, 7, 64]);
  await page.getByRole('button', { name: 'Close' }).click();
  await down(65); await up(65);
  await down(61); await down(67); await up(67); await up(61);
  assert.match(await page.getByLabel('Current state').innerText(), /L · SCENE 1/);
  await send([0xb0, 1, 64], 'opz');
  await down(61);
  await send([0xb0, 1, 54], 'opz'); await send([0xb0, 1, 74], 'opz');
  await send([0xb0, 1, 84], 'opz');
  await up(61);
  assert.equal(await page.evaluate(() => JSON.parse(localStorage.getItem('opz-nm2:scenes:v1')).project.scenes[0][0].offset), 10);
  assert.equal(await page.getByRole('button', { name: 'Button 5', exact: true }).innerText(), '1');
  assert.deepEqual(await page.getByRole('table', { name: 'Scene offsets' }).locator('tbody tr').allInnerTexts(), ['+10\t1 (kick)\t1\t—']);
  await page.getByLabel('Crossfade').fill('0');
  assert.deepEqual((await page.evaluate(() => window.fakeMidi.iac.messages)).at(-1), [0xb0, 1, 84]);
  await send([0xb1, 2, 127]);
  assert.equal(await page.getByLabel('Crossfade').inputValue(), '112');
  await send([0xb1, 2, 0]);
  assert.equal(await page.getByLabel('Crossfade').inputValue(), '116');
  assert.equal(await page.getByRole('img', { name: 'Right encoder clockwise' }).count(), 1);
  await send([0xb0, 1, 56]);
  assert.equal(await page.getByLabel('Crossfade').inputValue(), '117');
  await down(77); await send([0xb0, 1, 57]); await send([0xb1, 2, 1]); await up(77);
  assert.equal(await page.getByLabel('Crossfade').inputValue(), '117');
  await down(66); await up(66);
  assert.deepEqual((await page.evaluate(() => window.fakeMidi.iac.messages)).at(-1), [0xb0, 1, 75],
    'switching modes keeps the assigned blend');
  await down(65); await up(65);
  await down(77); await down(67); await up(67); await up(77);
  assert.equal(await page.evaluate(() => JSON.parse(localStorage.getItem('opz-nm2:scenes:v1')).project.scenes[0].length), 0);
  assert.equal(await page.getByRole('button', { name: 'Button 5', exact: true }).innerText(), '−');
  assert.equal(await page.getByText('No offsets in assigned scenes.').count(), 1);
  assert.match(await page.getByLabel('Current state').innerText(), /L · SCENE 1/);
  await send([0xc2, 4], 'opz');
  await send([0xb0, 1, 40], 'opz');
  await down(77);
  await page.evaluate(() => {
    const input = window.fakeMidi.opz;
    const now = performance.now();
    for (const [time, data] of [[now - 6100, [0xc2, 5]], [now - 4000, [0xb0, 1, 90]], [now - 50, [0xc2, 4]]]) {
      input.onmidimessage({ data: new Uint8Array(data), timeStamp: time });
    }
  });
  await down(67); await up(67); await up(77);
  await page.getByText(/Captured scene 1 from pattern differences/).waitFor();
  assert.match(await page.getByRole('status').innerText(), /Recent patterns: 3\.5-3\.6-3\.5/);
  assert.deepEqual(await page.evaluate(() => JSON.parse(localStorage.getItem('opz-nm2:scenes:v1')).project.scenes[0]),
    [{ channel: 1, cc: 1, offset: 50 }]);
  assert.equal(await page.getByRole('button', { name: 'Button 5', exact: true }).innerText(), '1');
  await page.getByLabel('Crossfade').fill('0');
  assert.equal(await page.getByRole('rowheader', { name: 'CC 1, not currently observed' }).count(), 1);
  await send([0xb0, 1, 40], 'opz');
  assert.deepEqual((await page.evaluate(() => window.fakeMidi.iac.messages)).at(-1), [0xb0, 1, 90]);
  await down(77); await down(67); await up(67); await up(77);
  await page.getByRole('button', { name: 'Settings' }).click();
  await page.getByRole('button', { name: 'Close' }).click();
  await down(66); await up(66);
  await down(66); await down(62); await up(62); await up(66);
  assert.match(await page.getByRole('status').innerText(), /Drum kit 2 selected/);
  assert.equal(await page.getByRole('heading', { name: 'DRUM KIT 2' }).count(), 1);
  assert.equal(await page.getByRole('group', { name: 'Kit slot 1', exact: true }).innerText(), '1\n—\n100\n250 ms');
  await page.getByRole('button', { name: 'Settings' }).click();
  assert.equal(await page.getByLabel('Button 12 duration').inputValue(), '10000');
  await page.getByLabel('Button 12 duration').focus();
  await page.getByLabel('Button 12 duration').blur();
  assert.equal(await page.getByLabel('Button 12 duration').inputValue(), '10000');
  await page.getByRole('button', { name: 'Close' }).click();
  await down(61);
  await page.evaluate(() => {
    window.fakeMidi.first.state = 'disconnected';
    window.fakeMidi.access.onstatechange();
  });
  await page.getByText(/Selected NM2 input is disconnected/).waitFor();
  assert.equal(await page.getByRole('button', { name: 'Button 1', exact: true }).getAttribute('aria-pressed'), 'false');
  await page.evaluate(() => {
    window.fakeMidi.first.state = 'connected';
    window.fakeMidi.access.onstatechange();
  });
  await page.getByText(/Listening to NM2 1.3/).waitFor();
  await page.evaluate(() => sessionStorage.setItem('midi-reconnected', 'yes'));
  await page.reload();
  await page.getByRole('button', { name: 'Settings' }).click();
  await page.getByRole('button', { name: 'MIDI enabled' }).waitFor();
  await page.getByText(/Listening to NM2 1.3/).waitFor();
  assert.equal(await page.getByLabel('NM2 input').inputValue(), 'nm2-reconnected');
  assert.equal(await page.getByLabel('IAC output').inputValue(), 'iac');
  assert.equal(await page.getByLabel('Theme').inputValue(), 'light');
  assert.equal(await page.getByLabel('C1 encoder speed').inputValue(), '3');
  assert.equal(await page.evaluate(() => document.documentElement.dataset.theme), 'light');
  assert.equal(await page.getByLabel('Button 1 note').inputValue(), '60');
  assert.equal(await page.getByLabel('FX button 1 CC').inputValue(), '7');
  assert.equal(await page.getByLabel('Track 2 LPF CC').inputValue(), '3');
  await page.setViewportSize({ width: 375, height: 812 });
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
  await page.getByLabel('Theme').selectOption('dark');
  await page.waitForFunction(() => document.documentElement.dataset.theme === 'dark');
  await page.getByRole('button', { name: 'Close' }).click();

  await down(66); await up(66);
  await down(66); await down(76); await up(76); await up(66);
  assert.equal(await page.getByRole('heading', { name: 'DRUM KIT 12' }).count(), 1);
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
  await page.getByRole('button', { name: 'Settings' }).click();
  await page.getByLabel('Button 1 note').selectOption('60');
  await page.getByLabel('Button 1 velocity').fill('92');
  await page.getByLabel('Button 1 velocity').blur();
  await page.getByLabel('Button 1 duration').fill('1000');
  await page.getByLabel('Button 1 duration').blur();
  await page.getByRole('button', { name: 'Close' }).click();
  const learnedPads = () => page.evaluate(() => JSON.parse(localStorage.getItem('opz-nm2:project:v1')).kits[11]);
  await down(61); await down(62);
  await send([0x95, 70, 100], 'opz');
  assert.equal((await learnedPads())[0].note, 60, 'unknown transport must not learn');
  assert.match(await page.getByRole('status').innerText(), /Stop the OP-Z sequencer/);
  await send([0xfa], 'opz'); await send([0x95, 70, 100], 'opz');
  await send([0xfb], 'opz'); await send([0x95, 70, 100], 'opz');
  assert.equal((await learnedPads())[1].note, null, 'Start and Continue block learning');
  await send([0xfc], 'opz'); await send([0xf8], 'opz');
  await send([0x85, 70, 100], 'opz');
  await send([0x95, 70, 0], 'opz');
  assert.equal((await learnedPads())[1].note, null, 'note-off must not learn');
  const beforeLearn = await page.evaluate(() => window.fakeMidi.output.messages.length);
  await send([0x95, 70, 100], 'opz');
  assert.deepEqual((await learnedPads()).slice(0, 2), [
    { note: 70, channel: 6, velocity: 92, duration: 1000 },
    { note: 70, channel: 6, velocity: 100, duration: 250 },
  ]);
  assert.equal(await page.getByRole('group', { name: 'Kit slot 1', exact: true }).innerText(), '1\n6:A#4\n92\n1000 ms');
  assert.equal(await page.getByRole('group', { name: 'Kit slot 2', exact: true }).innerText(), '2\n6:A#4\n100\n250 ms');
  assert.deepEqual((await page.evaluate(() => window.fakeMidi.output.messages)).slice(beforeLearn), [[0x80, 60, 0]]);
  assert.match(await page.getByRole('status').innerText(), /Learned note 70 on channel 6/);
  await send([0x95, 70, 90], 'opz');
  assert.equal(await page.evaluate(() => window.fakeMidi.output.messages.length), beforeLearn + 1);
  await send([0xf8], 'opz'); await send([0x95, 71, 100], 'opz');
  assert.equal((await learnedPads())[0].note, 71, 'MIDI clock after Stop does not block learning');
  await send([0xfa], 'opz'); await send([0x95, 71, 100], 'opz');
  await send([0xfb], 'opz'); await send([0x95, 72, 100], 'opz');
  assert.equal((await learnedPads())[0].note, 71, 'Start and Continue block learning');
  await send([0xfc], 'opz'); await send([0xf8], 'opz'); await send([0x95, 70, 100], 'opz');
  assert.equal((await learnedPads())[0].note, 70, 'Stop allows learning even with ongoing clock');
  await up(61); await up(62);
  await down(61);
  assert.deepEqual((await page.evaluate(() => window.fakeMidi.output.messages)).at(-1), [0x95, 70, 92]);
  await up(61);
  await send([0xb0, 1, 80]); await send([0xb1, 2, 80]);
  await down(61);
  const beforeAudition = await page.evaluate(() => window.fakeMidi.output.messages.length);
  const beforeAuditionIac = await page.evaluate(() => window.fakeMidi.iac.messages.length);
  await send([0xb0, 1, 81]);
  assert.deepEqual((await page.evaluate(() => window.fakeMidi.output.messages)).slice(beforeAudition),
    [[0x85, 70, 0]]);
  assert.deepEqual((await page.evaluate(() => window.fakeMidi.iac.messages)).slice(beforeAuditionIac),
    [[0x85, 70, 0], [0x95, 70, 93]]);
  await send([0xb1, 2, 79]);
  assert.equal(await page.evaluate(() => window.fakeMidi.iac.messages.length), beforeAuditionIac + 2, 'audition is limited to once per 400 ms');
  await page.waitForTimeout(420);
  await send([0xb1, 2, 78]);
  assert.deepEqual((await page.evaluate(() => window.fakeMidi.iac.messages)).slice(beforeAuditionIac + 2),
    [[0x85, 70, 0], [0x95, 70, 93]]);
  assert.equal(await page.evaluate(() => window.fakeMidi.output.messages.length), beforeAudition + 1, 'auditions do not send to OP-Z');
  await send([0xfa], 'opz');
  await page.waitForTimeout(420);
  const beforeRunningAdjustment = await page.evaluate(() => window.fakeMidi.output.messages.length);
  await send([0xb0, 1, 82]);
  assert.equal(await page.evaluate(() => window.fakeMidi.output.messages.length), beforeRunningAdjustment, 'running transport does not audition');
  await up(61);
  await send([0xfc], 'opz');
  await down(61);
  await page.evaluate(() => { window.fakeMidi.output.failOff = true; });
  const beforeFailedAudition = await page.evaluate(() => window.fakeMidi.output.messages.length);
  await send([0xb0, 1, 83]);
  assert.equal(await page.evaluate(() => window.fakeMidi.output.messages.length), beforeFailedAudition, 'failed note-off prevents retrigger');
  assert.match(await page.getByRole('status').innerText(), /Could not release/);
  await page.evaluate(() => { window.fakeMidi.output.failOff = false; });
  await up(61);
  await page.waitForTimeout(420);
  await down(61);
  await page.evaluate(() => { window.fakeMidi.iac.failOn = true; });
  const beforeFailedIacAudition = await page.evaluate(() => window.fakeMidi.output.messages.length);
  await send([0xb0, 1, 84]);
  assert.match(await page.getByRole('status').innerText(), /Could not send drum note-on to IAC/);
  assert.deepEqual((await page.evaluate(() => window.fakeMidi.output.messages)).slice(beforeFailedIacAudition), [[0x85, 70, 0]]);
  await page.evaluate(() => { window.fakeMidi.iac.failOn = false; });
  await up(61);
  await down(66); await down(76);
  await send([0x95, 71, 100], 'opz');
  assert.equal((await learnedPads())[11].note, null, 'kit selection is not note learning');
  await up(76); await up(66);
  await send([0x95, 71, 100], 'opz');
  assert.equal((await learnedPads())[0].note, 70, 'learning requires a held button');

  await page.evaluate(() => { window.fakeMidi.opz.state = 'disconnected'; window.fakeMidi.access.onstatechange(); });
  await page.getByRole('button', { name: 'Settings' }).click();
  await page.getByRole('combobox', { name: 'OP-Z input', exact: true }).getByRole('option', { name: 'Selected input (disconnected)' }).waitFor({ state: 'attached' });
  await page.getByRole('button', { name: 'Close' }).click();
  await page.evaluate(() => { window.fakeMidi.opz.state = 'connected'; window.fakeMidi.access.onstatechange(); });
  await page.waitForFunction(() => !!window.fakeMidi.opz.onmidimessage);
  await send([0xb0, 1, 83]);
  await down(61);
  const beforeUnknownAdjustment = await page.evaluate(() => window.fakeMidi.output.messages.length);
  await send([0xb0, 1, 84]);
  assert.equal(await page.evaluate(() => window.fakeMidi.output.messages.length), beforeUnknownAdjustment, 'unknown transport does not audition');
  await send([0x95, 71, 100], 'opz'); await up(61);
  assert.equal((await learnedPads())[0].note, 70, 'reconnection resets transport knowledge');
  await send([0xfc], 'opz');
  await down(72); await up(72); await down(61); await send([0x95, 72, 100], 'opz'); await up(61);
  assert.equal((await learnedPads())[0].note, 70, 'other modes do not learn drum notes');
  await page.reload();
  assert.equal((await learnedPads())[0].note, 70, 'learned notes persist across reloads');

  await page.waitForFunction(() => !!window.fakeMidi.opz.onmidimessage && !!window.fakeMidi.first.onmidimessage);
  await down(65); await up(65);
  await down(61); await down(67); await up(67); await up(61);
  assert.equal(await page.evaluate(() => JSON.parse(localStorage.getItem('opz-nm2:scenes:v1')).project.scenes[0].length), 0);
  await send([0xc0, 0], 'opz');
  await page.waitForTimeout(100);
  await send([0xc0, 1], 'opz');
  await send([0xb0, 1, 80], 'opz');
  await page.waitForTimeout(100);
  await send([0xc0, 0], 'opz');
  await send([0xb0, 1, 40], 'opz');
  await down(77); await down(67); await up(67); await up(77);
  await page.getByText('Captured scene 1 from pattern differences.').waitFor();
  assert.deepEqual(await page.evaluate(() => JSON.parse(localStorage.getItem('opz-nm2:scenes:v1')).project.scenes[0]),
    [{ channel: 1, cc: 1, offset: 40 }]);
  assert.match(await page.getByLabel('Current state').innerText(), /L · SCENE 1/);

  await page.evaluate(() => {
    const scenes = Array.from({ length: 10 }, () => []);
    scenes[0] = [{ channel: 16, cc: 4, offset: 0 }, { channel: 7, cc: 8, offset: -35 }, { channel: 7, cc: 2, offset: 36 }];
    scenes[1] = [{ channel: 9, cc: 3, offset: 7 }, { channel: 7, cc: 2, offset: -12 }];
    scenes[9] = [{ channel: 8, cc: 7, offset: 0 }];
    localStorage.setItem('opz-nm2:scenes:v1', JSON.stringify({
      version: 2, project: { scenes, assignments: { L: 1, R: 2 }, position: 64 },
    }));
  });
  await page.reload();
  await page.waitForFunction(() => !!window.fakeMidi.first.onmidimessage && !!window.fakeMidi.opz.onmidimessage);
  await down(65); await up(65);
  assert.equal(await page.getByRole('button', { name: 'Button 5', exact: true }).innerText(), '1');
  assert.equal(await page.getByRole('button', { name: 'Button 6', exact: true }).innerText(), '2');
  assert.equal(await page.getByRole('button', { name: 'Button 7', exact: true }).innerText(), '−');
  assert.equal(await playbackButton.locator('svg path').count(), 1);
  const sceneOffsets = page.getByRole('table', { name: 'Scene offsets' });
  assert.deepEqual(await sceneOffsets.locator('tbody tr').allInnerTexts(), [
    '+36\t7 (arp)\t2\t-12', '-35\t8\t—', '—\t9 (fx1)\t3\t+7', '0\t16 (motion)\t4\t—',
  ]);
  const checkCrossfadeAlignment = async () => {
    const geometry = await page.evaluate(() => {
      const slider = document.querySelector('.crossfade').getBoundingClientRect();
      const headers = [...document.querySelectorAll('.scene-offsets thead th')];
      const labels = headers.map(element => {
        const range = document.createRange();
        range.selectNodeContents(element);
        const rect = range.getBoundingClientRect();
        return { left: rect.left, right: rect.right };
      });
      const middleLeft = headers[1].getBoundingClientRect().left;
      const middleRight = headers[2].getBoundingClientRect().right;
      return { left: slider.left, right: slider.right, width: slider.width, labels, middleLeft, middleRight,
        trackHeaderAlign: getComputedStyle(document.querySelector('.scene-offsets .scene-track')).textAlign,
        trackCellAlign: getComputedStyle(document.querySelector('.scene-offsets th[scope="rowgroup"]')).textAlign };
    });
    assert.ok(Math.abs(geometry.labels[0].left - geometry.left) < 2, 'L aligns with the left crossfader end');
    assert.ok(Math.abs(geometry.labels[3].right - geometry.right) < 2, 'R aligns with the right crossfader end');
    assert.ok(geometry.labels[1].left > geometry.left + geometry.width * 0.2);
    assert.ok(geometry.labels[2].right < geometry.right - geometry.width * 0.2);
    assert.ok(geometry.middleRight - geometry.middleLeft < 180, 'track and CC columns remain compact');
    assert.ok(Math.abs((geometry.middleLeft + geometry.middleRight - geometry.left - geometry.right) / 2) < 2,
      'track and CC columns are centered together');
    assert.equal(geometry.trackHeaderAlign, 'left');
    assert.equal(geometry.trackCellAlign, 'left');
  };
  await checkCrossfadeAlignment();
  assert.equal(await page.getByText('STORED SCENE OFFSETS').count(), 0);
  const firstSceneRow = sceneOffsets.locator('tbody tr').first();
  const rowColors = () => firstSceneRow.evaluate(row => ({
    track: getComputedStyle(row.querySelector('[scope="rowgroup"]')).color,
    values: [...row.querySelectorAll('[scope="row"], td')].map(cell => getComputedStyle(cell).color),
  }));
  const unobserved = await rowColors();
  assert.equal(new Set(unobserved.values).size, 1, 'CC and both offsets are grey when unobserved');
  assert.match(unobserved.values[0], /^rgb\((\d+), \1, \1\)$/);
  assert.notEqual(unobserved.track, unobserved.values[0], 'the track label stays visible');
  assert.equal(await firstSceneRow.getByRole('rowheader', { name: 'CC 2, not currently observed' }).count(), 1);
  await send([0xb8, 2, 64], 'opz');
  assert.deepEqual(await rowColors(), unobserved, 'the same CC on another track does not enable this row');
  await send([0xb6, 2, 0], 'opz');
  const observed = await rowColors();
  assert.ok(observed.values.every(color => color !== unobserved.values[0]), 'CC and both offsets regain their colors when observed');
  assert.equal(await firstSceneRow.getByRole('rowheader', { name: 'CC 2', exact: true }).count(), 1);
  assert.equal(await sceneOffsets.locator('tbody tr').nth(1).getByRole('rowheader', { name: 'CC 8, not currently observed' }).count(), 1);
  await down(61); await down(64); await up(64); await up(61);
  assert.equal(await firstSceneRow.innerText(), '+36\t7 (arp)\t2\t+36');
  assert.deepEqual((await page.evaluate(() => window.fakeMidi.iac.messages)).at(-1), [0xb6, 2, 36]);
  await down(64); await down(68); await up(68); await up(64);
  assert.equal(await firstSceneRow.innerText(), '+36\t7 (arp)\t2\t-12');
  assert.deepEqual((await page.evaluate(() => window.fakeMidi.iac.messages)).at(-1), [0xb6, 2, 12]);
  await send([0xb6, 2, 64], 'opz');
  assert.deepEqual((await page.evaluate(() => window.fakeMidi.iac.messages)).at(-1), [0xb6, 2, 76]);
  await down(68);
  assert.deepEqual((await page.evaluate(() => window.fakeMidi.iac.messages)).at(-1), [0xb6, 2, 52]);
  assert.equal(await page.getByText('Previewing scene 2.').count(), 1);
  assert.deepEqual(await sceneOffsets.locator('thead th').allInnerTexts(), ['TRACK', 'CC', 'OFFSET']);
  assert.deepEqual(await sceneOffsets.locator('tbody tr').allInnerTexts(), ['7 (arp)\t2\t-12', '9 (fx1)\t3\t+7']);
  const duringPreview = await page.evaluate(() => window.fakeMidi.iac.messages.length);
  await page.getByLabel('Crossfade').fill('0');
  assert.equal(await page.evaluate(() => window.fakeMidi.iac.messages.length), duringPreview);
  assert.deepEqual(await sceneOffsets.locator('tbody tr').allInnerTexts(), ['7 (arp)\t2\t-12', '9 (fx1)\t3\t+7']);
  await send([0xb6, 2, 70], 'opz');
  assert.deepEqual((await page.evaluate(() => window.fakeMidi.iac.messages)).at(-1), [0xb6, 2, 58]);
  await down(67);
  assert.deepEqual((await page.evaluate(() => window.fakeMidi.iac.messages)).at(-1), [0xb6, 2, 106]);
  assert.equal(await page.getByText('Previewing scene 1.').count(), 1);
  assert.deepEqual(await sceneOffsets.locator('tbody tr').allInnerTexts(), ['7 (arp)\t2\t+36', '8\t-35', '16 (motion)\t4\t0']);
  await up(67);
  assert.deepEqual((await page.evaluate(() => window.fakeMidi.iac.messages)).at(-1), [0xb6, 2, 58]);
  assert.equal(await page.getByText('Previewing scene 2.').count(), 1);
  await up(68);
  assert.deepEqual((await page.evaluate(() => window.fakeMidi.iac.messages)).at(-1), [0xb6, 2, 106]);
  assert.equal(await page.getByText(/Previewing scene/).count(), 0);
  assert.deepEqual(await sceneOffsets.locator('thead th').allInnerTexts(), ['L', 'TRACK', 'CC', 'R']);
  await down(69);
  assert.deepEqual((await page.evaluate(() => window.fakeMidi.iac.messages)).at(-1), [0xb6, 2, 70]);
  assert.equal(await page.getByText('Previewing scene 3. No offsets in this scene.').count(), 1);
  assert.equal(await sceneOffsets.count(), 0);
  await up(69);
  assert.deepEqual((await page.evaluate(() => window.fakeMidi.iac.messages)).at(-1), [0xb6, 2, 106]);
  assert.deepEqual(await sceneOffsets.locator('tbody tr').allInnerTexts(), [
    '+36\t7 (arp)\t2\t-12', '-35\t8\t—', '—\t9 (fx1)\t3\t+7', '0\t16 (motion)\t4\t—',
  ]);
  await down(68); await down(77);
  assert.equal(await page.getByText(/Previewing scene/).count(), 0, 'ALT cancels the preview display');
  assert.deepEqual(await sceneOffsets.locator('thead th').allInnerTexts(), ['L', 'TRACK', 'CC', 'R']);
  await up(77); await up(68);
  await down(68); await down(66);
  assert.deepEqual((await page.evaluate(() => window.fakeMidi.iac.messages)).at(-1), [0xb6, 2, 106]);
  await up(68); await up(66); await down(65); await up(65);
  assert.deepEqual((await page.evaluate(() => window.fakeMidi.iac.messages)).at(-1), [0xb6, 2, 106]);
  await page.evaluate(() => { window.fakeMidi.opz.state = 'disconnected'; window.fakeMidi.access.onstatechange(); });
  await firstSceneRow.getByRole('rowheader', { name: 'CC 2, not currently observed' }).waitFor();
  assert.deepEqual(await rowColors(), unobserved, 'disconnecting OP-Z clears observed base values');
  await page.evaluate(() => { window.fakeMidi.opz.state = 'connected'; window.fakeMidi.access.onstatechange(); });
  await page.waitForFunction(() => !!window.fakeMidi.opz.onmidimessage);
  await send([0xb6, 2, 0], 'opz');
  assert.deepEqual(await rowColors(), observed);
  await send([0xc0, 0], 'opz');
  assert.deepEqual(await rowColors(), unobserved, 'a pattern change marks the base stale');
  assert.deepEqual((await page.evaluate(() => window.fakeMidi.iac.messages)).slice(-2), [[0xc0, 0], [0xb6, 2, 36]],
    'the scene is reapplied to the stale base after forwarding the pattern change');
  await page.setViewportSize({ width: 390, height: 900 });
  await checkAutomationIcons();
  const tableBounds = await sceneOffsets.boundingBox();
  assert.ok(tableBounds.x >= 0 && tableBounds.x + tableBounds.width <= 390, 'scene offsets fit the mobile viewport');
  await checkCrossfadeAlignment();
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.getByLabel('Crossfade').fill('127');
  assert.deepEqual(await sceneOffsets.locator('tbody tr').allInnerTexts(), [
    '+36\t7 (arp)\t2\t-12', '-35\t8\t—', '—\t9 (fx1)\t3\t+7', '0\t16 (motion)\t4\t—',
  ], 'stored offsets do not change with the crossfader');
  await down(77); await down(64); await up(64); await up(77);
  assert.deepEqual(await sceneOffsets.locator('tbody tr').allInnerTexts(), [
    '+36\t7 (arp)\t2\t—', '-35\t8\t—', '0\t16 (motion)\t4\t—',
  ]);
  await down(77); await down(67); await up(67); await up(77);
  assert.equal(await sceneOffsets.count(), 0);
  assert.equal(await page.getByText('No offsets in assigned scenes.').count(), 1);
  await down(64); await down(68); await up(68); await up(64);
  assert.deepEqual(await sceneOffsets.locator('tbody tr').allInnerTexts(), ['—\t7 (arp)\t2\t-12', '—\t9 (fx1)\t3\t+7']);

  await page.evaluate(() => {
    const now = performance.now();
    for (const [index, pattern] of [0, 1, 2, 0].entries()) {
      window.fakeMidi.opz.onmidimessage({ data: new Uint8Array([0xc0, pattern]), timeStamp: now - 300 + index * 100 });
    }
  });
  await down(77); await down(68); await up(68); await up(77);
  assert.match(await page.getByRole('status').innerText(), /Recent patterns: 1\.2-1\.3-1\.1/);
  assert.deepEqual(await page.evaluate(() => JSON.parse(localStorage.getItem('opz-nm2:scenes:v1')).project.scenes[1]), []);
  await page.evaluate(() => window.fakeMidi.opz.onmidimessage({
    data: new Uint8Array([0xc0, 0]), timeStamp: performance.now() - 2500,
  }));
  await down(77); await down(68); await up(68); await up(77);
  assert.doesNotMatch(await page.getByRole('status').innerText(), /Recent patterns:/);

  await page.evaluate(() => {
    const scenes = Array.from({ length: 10 }, (_, offset) => [{ channel: 1, cc: 1, offset }]);
    localStorage.setItem('opz-nm2:scenes:v1', JSON.stringify({
      version: 1, project: { scenes, assignments: { L: 1, R: 10 }, position: 64 },
    }));
  });
  await page.reload();
  await page.waitForFunction(() => !!window.fakeMidi.first.onmidimessage && !!window.fakeMidi.opz.onmidimessage);
  await down(65); await up(65);
  assert.match(await page.getByLabel('Current state').innerText(), /L · —/);
  assert.match(await page.getByLabel('Current state').innerText(), /R · SCENE 8/);
  for (const [button, scene] of [[5, 1], [6, 2], [7, 3],
    [8, 4], [9, 5], [10, 6], [11, 7], [12, 8]]) {
    assert.equal(await page.getByRole('button', { name: `Button ${button}`, exact: true }).innerText(), String(scene));
  }
  const migrated = await page.evaluate(() => JSON.parse(localStorage.getItem('opz-nm2:scenes:v1')));
  assert.equal(migrated.version, 3);
  assert.deepEqual(migrated.project.scenes.map(scene => scene[0].offset), [2, 3, 4, 5, 6, 7, 8, 9]);
  assert.deepEqual(migrated.project.assignments, { L: null, R: 8 });
  await page.reload();
  await page.waitForFunction(() => !!window.fakeMidi.first.onmidimessage);
  await down(65); await up(65);
  assert.match(await page.getByLabel('Current state').innerText(), /L · —/);
  assert.equal(await recordButton.locator('svg circle').count(), 1);

  await page.evaluate(() => {
    const scenes = Array.from({ length: 10 }, (_, offset) => [{ channel: 1, cc: 1, offset }]);
    localStorage.setItem('opz-nm2:scenes:v1', JSON.stringify({
      version: 2, project: { scenes, assignments: { L: 9, R: 2 }, position: 64 },
    }));
  });
  await page.reload();
  await page.waitForFunction(() => !!window.fakeMidi.first.onmidimessage);
  const migratedV2 = await page.evaluate(() => JSON.parse(localStorage.getItem('opz-nm2:scenes:v1')));
  assert.equal(migratedV2.version, 3);
  assert.deepEqual(migratedV2.project.scenes.map(scene => scene[0].offset), [0, 1, 2, 3, 4, 5, 6, 7]);
  assert.deepEqual(migratedV2.project.assignments, { L: null, R: 2 });

  await page.evaluate(() => {
    const scenes = Array.from({ length: 10 }, () => []);
    scenes[0] = Array.from({ length: 16 }, (_, index) => ({ channel: index + 1, cc: 1, offset: 1 }));
    localStorage.setItem('opz-nm2:scenes:v1', JSON.stringify({
      version: 2, project: { scenes, assignments: { L: 1, R: null }, position: 0 },
    }));
  });
  await page.reload();
  await page.waitForFunction(() => !!window.fakeMidi.first.onmidimessage);
  await down(65); await up(65);
  assert.deepEqual(await sceneOffsets.locator('th[scope="rowgroup"]').allInnerTexts(), [
    '1 (kick)', '2 (snare)', '3 (perc)', '4 (sample)', '5 (bass)', '6 (lead)', '7 (arp)', '8 (chord)',
    '9 (fx1)', '10 (fx2)', '11 (tape)', '12 (master)', '13 (perform)', '14 (module)', '15 (lights)', '16 (motion)',
  ]);
  await page.setViewportSize({ width: 390, height: 900 });
  await checkCrossfadeAlignment();
  assert.equal(await sceneOffsets.locator('th[scope="rowgroup"]').evaluateAll(cells =>
    cells.every(cell => cell.scrollWidth <= cell.clientWidth)), true, 'track names fit on mobile');
  assert.equal(await sceneOffsets.locator('th[scope="rowgroup"]').evaluateAll(cells => cells.every(cell => {
    const range = document.createRange();
    range.selectNodeContents(cell);
    const rects = [...range.getClientRects()];
    return rects.every(rect => rect.top === rects[0].top);
  })), true, 'track names remain on one line on mobile');

  await page.evaluate(() => {
    const scenes = Array.from({ length: 10 }, () => []);
    scenes[0] = [{ channel: 1, cc: 16, offset: 10 }, { channel: 1, cc: 7, offset: 20 }];
    scenes[1] = [{ channel: 1, cc: 16, offset: -20 }];
    localStorage.setItem('opz-nm2:scenes:v1', JSON.stringify({
      version: 2, project: { scenes, assignments: { L: 1, R: null }, position: 0 },
    }));
  });
  await page.reload();
  await page.waitForFunction(() => !!window.fakeMidi.first.onmidimessage && !!window.fakeMidi.opz.onmidimessage);
  await send([0xb0, 16, 64], 'opz');
  assert.deepEqual((await page.evaluate(() => window.fakeMidi.iac.messages)).at(-1), [0xb0, 16, 74],
    'saved scenes apply immediately in the initial C1 mode');
  await send([0xfa], 'opz');
  await down(60); await down(65); await up(65); await up(60);
  assert.match(await page.getByRole('status').innerText(), /Select a working OP-Z pattern/);
  await send([0xb0, 16, 65], 'opz');
  assert.deepEqual((await page.evaluate(() => window.fakeMidi.iac.messages)).at(-1), [0xb0, 16, 75],
    'the blend resumes if sync cannot start');
  await send([0xb0, 1, 50]);
  await down(61);
  const beforeMixer = await page.evaluate(() => window.fakeMidi.output.messages.length);
  await send([0xb0, 1, 51]);
  assert.ok(await page.evaluate(count => window.fakeMidi.output.messages.slice(count)
    .some(message => message[0] === 0xb0 && message[1] === 46), beforeMixer),
  'active scenes do not block mixer controls');
  await up(61);
  for (const [mode, base] of [[66, 65], [72, 66], [71, 67], [65, 68], [60, 69]]) {
    const beforeMode = await page.evaluate(() => window.fakeMidi.iac.messages.length);
    await down(mode); await up(mode);
    assert.equal(await page.evaluate(() => window.fakeMidi.iac.messages.length), beforeMode,
      'changing modes does not restore scene parameters');
    await send([0xb0, 16, base], 'opz');
    assert.deepEqual((await page.evaluate(() => window.fakeMidi.iac.messages)).at(-1), [0xb0, 16, base + 10],
      'OP-Z feedback retains the blend in every mode');
  }
  await send([0xb0, 16, 64], 'opz');
  await down(61);
  await send([0xb3, 75, 120]);
  assert.deepEqual((await page.evaluate(() => window.fakeMidi.iac.messages)).at(-1), [0xb0, 16, 10],
    'tilt and scene offsets combine on the same CC');
  await send([0xb0, 16, 80], 'opz');
  assert.deepEqual((await page.evaluate(() => window.fakeMidi.iac.messages)).at(-1), [0xb0, 16, 10],
    'feedback preserves both tilt and scene offsets');
  await send([0xb3, 75, 50]);
  assert.deepEqual((await page.evaluate(() => window.fakeMidi.iac.messages)).at(-1), [0xb0, 16, 90],
    'neutral tilt restores the blended value');
  await send([0xb3, 75, 120]);
  await up(61); await down(66); await up(66);
  assert.deepEqual((await page.evaluate(() => window.fakeMidi.iac.messages)).at(-1), [0xb0, 16, 90],
    'leaving C1 releases tilt without releasing the scene');
  await down(65); await up(65);
  await down(68);
  assert.deepEqual((await page.evaluate(() => window.fakeMidi.iac.messages)).at(-1), [0xb0, 16, 60]);
  await down(66); await up(66); await up(68);
  assert.deepEqual((await page.evaluate(() => window.fakeMidi.iac.messages)).at(-1), [0xb0, 16, 90],
    'leaving C4 cancels preview and restores the assigned blend');
  await send([0xc0, 1], 'opz');
  assert.deepEqual((await page.evaluate(() => window.fakeMidi.iac.messages)).slice(-2), [[0xc0, 1], [0xb0, 16, 90]],
    'pattern changes reapply stale scene bases outside C4');
  await send([0xb0, 7, 40], 'opz');
  await down(72); await up(72);
  await send([0xb1, 2, 80]);
  await down(61); await send([0xb1, 2, 81]);
  assert.deepEqual((await page.evaluate(() => window.fakeMidi.output.messages)).at(-1), [0xb0, 7, 41],
    'active scenes do not block FX controls');
  await send([0xb0, 7, 41], 'opz');
  assert.deepEqual((await page.evaluate(() => window.fakeMidi.iac.messages)).at(-1), [0xb0, 7, 61],
    'FX feedback is forwarded with the scene offset');
  await up(61);
  await send([0xfa], 'opz');
  await down(60); await up(60);
  await down(60); await down(65); await up(65); await up(60);
  await send([0xc9, 15], 'opz');
  await send([0xb0, 16, 1], 'opz');
  assert.deepEqual((await page.evaluate(() => window.fakeMidi.iac.messages)).at(-1), [0xb0, 16, 1],
    'scene offsets are suspended during sync calibration');
  await page.getByText(/Sync commands sent/).waitFor();
  await send([0xb0, 16, 85], 'opz');
  assert.deepEqual((await page.evaluate(() => window.fakeMidi.iac.messages)).at(-1), [0xb0, 16, 95],
    'the assigned blend resumes after sync');
  await page.evaluate(() => { window.fakeMidi.first.state = 'disconnected'; window.fakeMidi.access.onstatechange(); });
  await page.waitForFunction(() => !!window.fakeMidi.opz.onmidimessage);
  await send([0xb0, 16, 86], 'opz');
  assert.deepEqual((await page.evaluate(() => window.fakeMidi.iac.messages)).at(-1), [0xb0, 16, 96],
    'the assigned blend remains active when the NM2 disconnects');

  await page.evaluate(() => {
    window.fakeMidi.first.state = 'connected';
    window.fakeMidi.access.onstatechange();
    localStorage.removeItem('opz-nm2:automation:v1');
  });
  await page.reload();
  await page.waitForFunction(() => !!window.fakeMidi.first.onmidimessage && !!window.fakeMidi.opz.onmidimessage);
  await send([0xb0, 16, 80], 'opz');
  await down(65); await up(65);
  await page.getByLabel('Crossfade').fill('0');
  await send([0xb0, 1, 50]);
  await down(62);
  assert.equal(await page.getByLabel('Automation status').innerText(), 'RECORDING');
  await send([0xb0, 1, 55]);
  assert.equal(await page.getByLabel('Crossfade').inputValue(), '5', 'the encoder works while record is held');
  await page.getByLabel('Crossfade').fill('64');
  await page.waitForTimeout(100);
  await page.getByLabel('Crossfade').fill('127');
  await page.waitForTimeout(220);
  await up(62);
  const firstAutomation = await page.evaluate(() => JSON.parse(localStorage.getItem('opz-nm2:automation:v1')).history.recordings[1]);
  assert.equal(firstAutomation.points[0].position, 0);
  assert.equal(firstAutomation.points.at(-1).position, 127);
  const beforePlayback = await page.evaluate(() => window.fakeMidi.iac.messages.length);
  await down(63); await up(63);
  assert.equal(await page.getByLabel('Automation status').innerText(), 'AUTOMATION PLAYING');
  assert.equal(await playbackButton.locator('svg rect').count(), 1, 'play icon changes to stop during playback');
  await page.waitForFunction(() => document.querySelector('[aria-label="Crossfade"]').value === '127');
  const playbackMessages = (await page.evaluate(() => window.fakeMidi.iac.messages)).slice(beforePlayback);
  assert.ok(playbackMessages.some(message => message[0] === 0xb0 && message[1] === 16 && message[2] === 90) &&
    playbackMessages.some(message => message[0] === 0xb0 && message[1] === 16 && message[2] === 80),
  'playback applies both ends of the changing blend');
  await down(63); await up(63);
  assert.equal(await playbackButton.locator('svg path').count(), 1, 'stop icon changes back to play');
  await down(62); await up(62);
  assert.equal(await page.getByLabel('Automation status').innerText(), 'NO AUTOMATION', 'tap 9 undoes the first recording');
  await down(62); await up(62);
  assert.equal(await page.getByLabel('Automation status').innerText(), 'AUTOMATION READY', 'tap 9 redoes the recording');
  await down(62); await page.getByLabel('Crossfade').fill('22'); await page.waitForTimeout(320); await up(62);
  await down(62); await up(62);
  await down(62); await page.getByLabel('Crossfade').fill('33'); await page.waitForTimeout(320); await up(62);
  const branched = await page.evaluate(() => JSON.parse(localStorage.getItem('opz-nm2:automation:v1')).history);
  assert.deepEqual(branched.recordings[0], firstAutomation, 'recording after undo retains the selected recording');
  assert.equal(branched.recordings[1].points.at(-1).position, 33, 'recording after undo replaces redo');
  await page.reload();
  await page.waitForFunction(() => !!window.fakeMidi.first.onmidimessage);
  await down(65); await up(65);
  assert.equal(await page.getByLabel('Automation status').innerText(), 'AUTOMATION READY', 'recordings survive reload');
  await down(63); await up(63);
  await down(66); await up(66);
  await page.waitForFunction(() => JSON.parse(localStorage.getItem('opz-nm2:scenes:v1')).project.position === 22);
  await page.waitForFunction(() => JSON.parse(localStorage.getItem('opz-nm2:scenes:v1')).project.position === 33);
  assert.match(await page.locator('footer').innerText(), /C2 DRUM KIT/, 'automation continues outside C4');
  await down(65); await up(65); await down(63); await up(63);

  const recovery = await browser.newContext();
  await recovery.addInitScript(() => {
    localStorage.setItem('opz-nm2:project:v1', '{invalid');
    localStorage.setItem('opz-nm2:settings:v1', JSON.stringify({
      version: 1, inputId: '', feedbackId: '', outputId: '', theme: 'light',
    }));
    let attempts = 0;
    Object.defineProperty(navigator, 'requestMIDIAccess', { value: async () => {
      if (++attempts === 1) throw new Error('denied');
      return { inputs: new Map(), outputs: new Map(), onstatechange: null };
    } });
  });
  const recoveryPage = await recovery.newPage();
  await recoveryPage.goto(url);
  await recoveryPage.getByText(/Could not read the NM2 project/).waitFor();
  await recoveryPage.getByRole('button', { name: 'Settings' }).click();
  assert.equal(await recoveryPage.getByLabel('C1 encoder speed').inputValue(), '2');
  assert.equal(await recoveryPage.getByLabel('Theme').inputValue(), 'light');
  await recoveryPage.getByRole('button', { name: 'Enable MIDI', exact: true }).click();
  await recoveryPage.getByRole('button', { name: 'MIDI enabled' }).waitFor();
  await recoveryPage.getByLabel('Button 1 note').selectOption('60');
  assert.equal(await recoveryPage.evaluate(() => localStorage.getItem('opz-nm2:project:v1')), '{invalid');
  assert.match(await recoveryPage.getByRole('status').innerText(), /Cannot change drum kits/);
  await recovery.close();
  console.log('NM2 mocked MIDI workflow passed.');
} finally {
  await browser.close();
}
