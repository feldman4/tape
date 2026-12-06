import assert from 'node:assert/strict';
import { chromium } from 'playwright';

const browser = await chromium.launch({ headless: true });
const page = await browser.newPage();
const errors = [];
page.on('pageerror', (error) => errors.push(error.message));
await page.addInitScript(() => {
  const ports = new Map([
    ['nm2', { id: 'nm2', name: 'NM2', state: 'connected', onmidimessage: null }],
    ['other', { id: 'other', name: 'Other', state: 'connected', onmidimessage: null }],
  ]);
  const access = { inputs: ports, onstatechange: null };
  window.mockMidi = {
    emit(id, data) { ports.get(id).onmidimessage?.({ data: new Uint8Array(data), timeStamp: 42 }); },
    disconnect(id) { ports.get(id).state = 'disconnected'; access.onstatechange(); },
  };
  Object.defineProperty(navigator, 'requestMIDIAccess', { value: async () => access });
});

try {
  await page.goto(process.env.NM2_CHECK_URL ?? 'http://127.0.0.1:5173/midi-check/');
  await page.getByRole('button', { name: 'Enable MIDI' }).click();
  await page.locator('#input').selectOption('nm2');
  await page.evaluate(() => {
    window.mockMidi.emit('nm2', [0x90, 60, 100]);
    window.mockMidi.emit('nm2', [0x91, 60, 80]);
    window.mockMidi.emit('nm2', [0xb1, 2, 127]);
  });
  assert.match(await page.locator('#held').innerText(), /Ch 1 note 60, Ch 2 note 60/);
  assert.match(await page.locator('#cc').innerText(), /Ch 2 CC 2: 127/);
  assert.match(await page.locator('#log').innerText(), /B1 02 7F/);
  await page.evaluate(() => window.mockMidi.emit('nm2', [0x90, 60, 0]));
  assert.equal(await page.locator('#held').innerText(), 'Ch 2 note 60');
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Download CSV' }).click();
  assert.equal((await download).suggestedFilename(), 'nm2-midi-observations.csv');
  await page.locator('#input').selectOption('other');
  assert.equal(await page.locator('#held').innerText(), 'None');
  await page.evaluate(() => window.mockMidi.emit('nm2', [0x90, 61, 100]));
  assert.equal(await page.locator('#held').innerText(), 'None');
  await page.evaluate(() => {
    window.mockMidi.emit('other', [0x90, 62, 100]);
    window.mockMidi.disconnect('other');
  });
  assert.equal(await page.locator('#held').innerText(), 'None');
  assert.match(await page.locator('#status').innerText(), /Select a connected/);
  await page.getByRole('button', { name: 'Clear observations' }).click();
  assert.match(await page.locator('#log').innerText(), /No messages/);
  assert.equal(await page.locator('#download').isDisabled(), true);
  assert.deepEqual(errors, []);
  console.log('NM2 MIDI check workflow passed');
} finally {
  await browser.close();
}
