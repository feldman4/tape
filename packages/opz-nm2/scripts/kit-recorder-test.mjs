import assert from 'node:assert/strict';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { execFileSync } from 'node:child_process';
import { chromium } from 'playwright';

const browser = await chromium.launch({ headless: true });
try {
  const page = await browser.newPage({ acceptDownloads: true });
  const html = fileURLToPath(new URL('../kit-recorder.html', import.meta.url));
  await page.goto(pathToFileURL(html).href);
  assert.equal(await page.locator('#first-note').inputValue(), '53');
  const result = await page.evaluate(() => {
    const left = new Float32Array(500);
    const right = new Float32Array(500);
    left[70] = 0.0005;
    right[120] = 0.01;
    left[130] = 0.5;
    right[140] = 0.1;
    const sample = extract(left, right, 1000, -60, 'silence');
    const view = new DataView(wav(sample, 1000).buffer);
    const below = new Float32Array(100);
    below[30] = 0.0005;
    return {
      firstLeft: sample.channels[0][0],
      firstRight: sample.channels[1][0],
      length: sample.channels[0].length,
      peak: sample.channels[0][10],
      wavFirstLeft: view.getInt16(44, true),
      wavFirstRight: view.getInt16(46, true),
      silent: extract(below, below, 1000, -60, 'no-signal').silent,
    };
  });
  assert.equal(result.firstLeft, 0);
  assert.ok(result.firstRight > 0);
  assert.equal(result.length, 31);
  assert.ok(Math.abs(result.peak - 10 ** (-1 / 20)) < 1e-6);
  assert.equal(result.wavFirstLeft, 0);
  assert.ok(result.wavFirstRight > 0);
  assert.equal(result.silent, true);
  await page.evaluate(() => {
    const sample = { channels: [new Float32Array([0.1]), new Float32Array([0.1])] };
    [Number(document.getElementById('first-note').value), 99, 0, 126].forEach((first, track) => {
      results[track] = { first, rate: 44100, slices: Array(track === 0 ? 24 : track === 1 ? 3 : 2).fill(sample) };
      document.getElementById(`name-${track}`).value = 'kit';
    });
  });
  const downloadPromise = page.waitForEvent('download');
  await page.locator('#download').click();
  const download = await downloadPromise;
  const names = execFileSync('unzip', ['-Z1', await download.path()], { encoding: 'utf8' }).trim().split('\n');
  assert.equal(names.length, 31);
  assert.equal(names[0], 'track_1_kick/opz_kit_053_F3.wav');
  assert.equal(names[23], 'track_1_kick/opz_kit_076_E5.wav');
  assert.deepEqual(names.slice(24), [
    'track_2_snare/opz_kit_099_D#7.wav',
    'track_2_snare/opz_kit_100_E7.wav',
    'track_2_snare/opz_kit_101_F7.wav',
    'track_3_perc/opz_kit_000_C-1.wav',
    'track_3_perc/opz_kit_001_C#-1.wav',
    'track_4_sample/opz_kit_126_F#9.wav',
    'track_4_sample/opz_kit_127_G9.wav',
  ]);
  console.log('Kit recorder trim and WAV export: passed');
} finally {
  await browser.close();
}
