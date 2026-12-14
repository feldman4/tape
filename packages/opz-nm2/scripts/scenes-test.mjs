import assert from 'node:assert/strict';
import { Scenes, emptyScenes, removeExtraScenes, renumberScenes, validScenes } from '../src/scenes.ts';
import { OpzState } from '../src/opz-state.ts';
import { OpzSync } from '../src/sync.ts';

class TestScenes extends Scenes {
  constructor(...args) {
    const state = new OpzState();
    super(...args, state);
    this.testState = state;
  }
  observe(data, time, editing, capturePatterns = false) {
    const isPattern = data.length === 2 && data[0] >= 0xc0 && data[0] <= 0xcf && data[1] <= 127;
    if (isPattern) super.observe(data, time, editing, capturePatterns);
    this.testState.receive(data);
    if (!isPattern) super.observe(data, time, editing, capturePatterns);
  }
  invalidate() {
    super.invalidate();
    this.testState.clear();
  }
}

const sent = [];
const notices = [];
let fail = false;
let changes = 0;
const sender = () => bytes => { sent.push(bytes); return !fail; };
const scenes = new TestScenes(emptyScenes(), sender, sender, message => notices.push(message), () => changes++);
const midi = (...bytes) => new Uint8Array(bytes);
{
  const legacy = {
    scenes: Array.from({ length: 10 }, (_, offset) => [{ channel: 1, cc: 1, offset }]),
    assignments: { L: 1, R: 10 }, position: 32,
  };
  assert.equal(validScenes(legacy), false);
  assert.equal(validScenes(legacy, 10), true);
  const v1 = renumberScenes(legacy);
  assert.deepEqual(v1.scenes.map(scene => scene[0].offset), [2, 3, 4, 5, 6, 7, 8, 9]);
  assert.deepEqual(v1.assignments, { L: null, R: 8 });
  const v2 = removeExtraScenes({ ...legacy, assignments: { L: 9, R: 3 } });
  assert.deepEqual(v2.scenes.map(scene => scene[0].offset), [0, 1, 2, 3, 4, 5, 6, 7]);
  assert.deepEqual(v2.assignments, { L: null, R: 3 });
  assert.equal(validScenes(v1), true);
  assert.equal(validScenes({ ...v1, assignments: { L: 9, R: null } }), false);
}
{
  const sync = new OpzSync(() => true, () => {});
  const output = [];
  const project = emptyScenes();
  project.scenes[0] = [{ channel: 1, cc: 1, offset: 10 }];
  project.assignments.L = 1;
  project.position = 0;
  const scene = new Scenes(project, () => bytes => { output.push(bytes); return true; }, sender, () => {}, () => {}, sync.state);
  scene.enabled = true;
  sync.receive(midi(0xc0, 0));
  sync.receive(midi(0xb0, 1, 40));
  scene.apply();
  assert.deepEqual(output.at(-1), [0xb0, 1, 50], 'scenes use observations received by sync');
  sync.receive(midi(0xc0, 1));
  assert.equal(scene.isFresh(1, 1), false);
  scene.apply();
  assert.deepEqual(output.at(-1), [0xb0, 1, 50], 'pattern changes retain a usable stale value');
  sync.recordSent(1, 1, 30);
  scene.apply();
  assert.deepEqual(output.at(-1), [0xb0, 1, 40], 'shared estimates are visible to scenes');
  assert.equal(sync.observed[0][0], 40, 'estimates do not replace observed feedback');
}
assert.equal(validScenes(scenes.project), true);
scenes.assign('L', 1);
scenes.observe(midi(0xb0, 1, 64), 0, false);
scenes.begin('L', 100);
scenes.observe(midi(0xb0, 1, 54), 200, true);
scenes.observe(midi(0xb0, 1, 74), 300, true);
assert.deepEqual(scenes.project.scenes[0], [{ channel: 1, cc: 1, offset: 0 }]);
scenes.observe(midi(0xb0, 1, 80), 400, true);
assert.equal(scenes.project.scenes[0][0].offset, 6);
assert.deepEqual(sent.at(-1), [0xb0, 1, 74]);
scenes.end();
scenes.move(0);
scenes.enabled = true;
scenes.apply();
assert.deepEqual(sent.at(-1), [0xb0, 1, 80]);
scenes.move(127);
assert.deepEqual(sent.at(-1), [0xb0, 1, 74]);
scenes.move(0);
fail = true;
scenes.observe(midi(0xb0, 1, 90), 1500, false);
scenes.forward(midi(0xb0, 1, 90));
assert.equal(scenes.release(), false);
fail = false;
assert.equal(scenes.release(), true);
assert.deepEqual(sent.at(-1), [0xb0, 1, 90]);
scenes.observe(midi(0xb0, 1, 74), 1900, false);
scenes.begin('L', 2000);
scenes.observe(midi(0xb0, 1, 80), 2100, true);
scenes.observe(midi(0xb0, 1, 68), 2200, true);
assert.deepEqual(scenes.project.scenes[0], []);
assert.equal(scenes.project.assignments.L, 1);
assert.ok(changes > 0);
assert.ok(notices.some(message => /Could not restore/.test(message)));

{
  const iac = [];
  const opz = [];
  const project = emptyScenes();
  project.scenes[0].push({ channel: 1, cc: 1, offset: 10 });
  project.assignments.L = 1;
  project.position = 0;
  const routed = new TestScenes(project, () => bytes => { iac.push(bytes); return true; },
    () => bytes => { opz.push(bytes); return true; }, message => notices.push(message), () => {});
  routed.enabled = true;
  routed.observe(midi(0xb0, 1, 120), 0, false);
  assert.equal(routed.forward(midi(0xb0, 1, 120)), true);
  assert.deepEqual(iac, [[0xb0, 1, 127]]);
  assert.deepEqual(opz, []);
  routed.observe(midi(0xb0, 1, 70), 1, false);
  assert.equal(routed.forward(midi(0xb0, 1, 70)), true);
  assert.deepEqual(iac.at(-1), [0xb0, 1, 80]);
  routed.begin('L', 2);
  routed.observe(midi(0xb0, 1, 75), 3, true);
  assert.deepEqual(opz, [[0xb0, 1, 70]]);
  assert.equal(routed.forward(midi(0xb0, 1, 75)), true);
  assert.deepEqual(iac.at(-1), [0xb0, 1, 85]);
  assert.equal(routed.release(), true);
  assert.deepEqual(iac.at(-1), [0xb0, 1, 70]);
}
{
  const iac = [];
  const project = emptyScenes();
  project.scenes[0] = [{ channel: 1, cc: 1, offset: 20 }, { channel: 1, cc: 2, offset: 15 }];
  project.scenes[1] = [{ channel: 1, cc: 1, offset: -10 }];
  project.assignments = { L: 1, R: 2 };
  project.position = 0;
  const preview = new TestScenes(project, () => bytes => { iac.push(bytes); return true; }, sender, message => notices.push(message), () => {});
  preview.observe(midi(0xb0, 1, 64), 0, false);
  preview.observe(midi(0xb0, 2, 100), 1, false);
  preview.enabled = true;
  preview.apply();
  assert.deepEqual(iac.slice(-2), [[0xb0, 1, 84], [0xb0, 2, 115]]);
  preview.preview(2);
  assert.deepEqual(iac.slice(-2), [[0xb0, 1, 54], [0xb0, 2, 100]]);
  const count = iac.length;
  preview.move(127);
  assert.equal(iac.length, count, 'the crossfader does not affect a preview');
  preview.observe(midi(0xb0, 1, 70), 2, false);
  assert.equal(preview.forward(midi(0xb0, 1, 70)), true);
  assert.deepEqual(iac.at(-1), [0xb0, 1, 60]);
  preview.preview(3);
  assert.deepEqual(iac.at(-1), [0xb0, 1, 70], 'an empty scene previews base values');
  preview.preview(2);
  preview.move(0);
  preview.preview(null);
  assert.deepEqual(iac.slice(-2), [[0xb0, 1, 90], [0xb0, 2, 115]]);
  preview.preview(2);
  assert.equal(preview.release(), true);
  preview.apply();
  assert.deepEqual(iac.slice(-2), [[0xb0, 1, 90], [0xb0, 2, 115]], 'release discards the preview');
}
{
  const project = emptyScenes();
  project.scenes[0] = [{ channel: 1, cc: 1, offset: 20 }];
  project.scenes[1] = [{ channel: 1, cc: 1, offset: -10 }];
  project.assignments.L = 1;
  project.position = 0;
  const output = [];
  const errors = [];
  let failing = false;
  const preview = new TestScenes(project, () => bytes => { output.push(bytes); return !failing; }, sender,
    message => errors.push(message), () => {});
  preview.observe(midi(0xb0, 1, 64), 0, false);
  preview.enabled = true;
  preview.apply();
  preview.preview(2);
  failing = true;
  preview.preview(null);
  assert.match(errors.at(-1), /Could not send scene parameter/);
  assert.equal(preview.hasPending, true);
  failing = false;
  assert.equal(preview.release(), true);
  assert.deepEqual(output.at(-1), [0xb0, 1, 64]);
}

function patternFixture() {
  const project = emptyScenes();
  project.scenes[0] = [{ channel: 1, cc: 2, offset: 9 }];
  const notices = [];
  let changes = 0;
  const instance = new TestScenes(project, sender, sender, message => notices.push(message), () => changes++);
  const observe = (time, ...bytes) => instance.observe(midi(...bytes), time, false, true);
  return { instance, project, notices, observe, changes: () => changes };
}
{
  const { instance, observe } = patternFixture();
  assert.equal(instance.recentPatterns(0), null);
  observe(100, 0xc0, 0);
  assert.equal(instance.recentPatterns(100), '1.1');
  observe(200, 0xc0, 1);
  observe(300, 0xc1, 15);
  observe(400, 0xc0, 0);
  assert.equal(instance.recentPatterns(2400), '1.2-2.16-1.1');
  assert.equal(instance.recentPatterns(2401), null);
  assert.equal(instance.recentPatterns(399), null);
  instance.invalidate();
  assert.equal(instance.recentPatterns(400), null);
}
{
  const { instance, project, notices, observe, changes } = patternFixture();
  project.assignments.L = 1;
  observe(0, 0xc0, 0);
  observe(1, 0xb0, 1, 40);
  observe(2, 0xb1, 2, 50);
  observe(3, 0xb0, 3, 70);
  observe(100, 0xc0, 1);
  observe(101, 0xb0, 1, 80);
  observe(5000, 0xb1, 2, 20);
  observe(90000, 0xb0, 1, 85);
  observe(100000, 0xb0, 3, 70);
  observe(110000, 0xb0, 4, 100);
  observe(120000, 0xc0, 0);
  instance.clear(1, 122000);
  assert.deepEqual(project.scenes[0], [
    { channel: 1, cc: 1, offset: 45 },
    { channel: 2, cc: 2, offset: -30 },
  ]);
  assert.equal(project.assignments.L, 1);
  assert.equal(changes(), 1);
  assert.match(notices.at(-1), /Captured scene 1.*1 unmatched/);
}
{
  const { instance, project, observe } = patternFixture();
  observe(0, 0xc0, 0);
  observe(1, 0xb0, 1, 40);
  observe(100, 0xc0, 1);
  observe(5000, 0xb0, 1, 90);
  observe(10000, 0xc0, 0);
  observe(10010, 0xb0, 1, 30);
  instance.clear(1, 10011);
  assert.deepEqual(project.scenes[0], [{ channel: 1, cc: 1, offset: 60 }]);
}
{
  const { instance, project, observe } = patternFixture();
  observe(0, 0xc0, 0);
  observe(100, 0xc0, 1);
  observe(101, 0xb0, 1, 90);
  observe(200, 0xc0, 0);
  observe(201, 0xb0, 1, 30);
  instance.clear(1, 202);
  assert.deepEqual(project.scenes[0], [{ channel: 1, cc: 1, offset: 60 }]);
}
{
  const { instance, project, notices, observe } = patternFixture();
  observe(0, 0xc0, 0);
  observe(1, 0xb0, 1, 40);
  observe(100, 0xc0, 1);
  observe(150, 0xb0, 1, 80);
  observe(200, 0xc0, 0);
  instance.clear(1, 2201);
  assert.deepEqual(project.scenes[0], []);
  assert.equal(notices.length, 0);
}
{
  const { instance, project, notices, observe } = patternFixture();
  observe(0, 0xc0, 0);
  observe(100, 0xc0, 1);
  observe(101, 0xb0, 1, 80);
  observe(200, 0xc0, 0);
  observe(201, 0xb0, 2, 40);
  instance.clear(1, 202);
  assert.deepEqual(project.scenes[0], [{ channel: 1, cc: 2, offset: 9 }]);
  assert.match(notices.at(-1), /no matching parameter feedback/);
}
{
  const { instance, project, notices, observe } = patternFixture();
  observe(0, 0xc0, 0);
  observe(1, 0xb0, 1, 80);
  observe(100, 0xc0, 1);
  observe(101, 0xb0, 1, 80);
  observe(200, 0xc0, 0);
  instance.clear(1, 201);
  assert.deepEqual(project.scenes[0], []);
  assert.match(notices.at(-1), /Captured scene 1/);
}
{
  const { instance, project, observe } = patternFixture();
  observe(0, 0xc0, 0);
  observe(1, 0xb0, 1, 40);
  observe(100, 0xc0, 1);
  observe(101, 0xb0, 1, 80);
  observe(200, 0xc0, 0);
  instance.clear(1, 201);
  observe(300, 0xc0, 1);
  observe(301, 0xb0, 1, 90);
  observe(400, 0xc0, 0);
  instance.clear(1, 401);
  assert.deepEqual(project.scenes[0], [{ channel: 1, cc: 1, offset: 40 }], 'stale A values cannot be learned');
}
{
  const { instance, project, observe, notices } = patternFixture();
  observe(0, 0xc0, 0);
  observe(1, 0xb0, 1, 40);
  observe(100, 0xc0, 1);
  observe(101, 0xb0, 1, 80);
  observe(200, 0xc0, 0);
  instance.clear(1, 201);
  assert.deepEqual(project.scenes[0], [{ channel: 1, cc: 1, offset: 40 }]);
  observe(300, 0xc0, 1);
  observe(400, 0xc0, 0);
  observe(401, 0xb0, 1, 30);
  instance.clear(1, 402);
  assert.deepEqual(project.scenes[0], [{ channel: 1, cc: 1, offset: 40 }], 'stale B values cannot be learned');
  assert.match(notices.at(-1), /no matching parameter feedback/);
}
{
  const output = [];
  const project = emptyScenes();
  project.scenes[0] = [{ channel: 1, cc: 1, offset: 10 }];
  project.assignments.L = 1;
  project.position = 0;
  const instance = new TestScenes(project, () => bytes => { output.push(bytes); return true; }, sender, () => {}, () => {});
  instance.observe(midi(0xc0, 0), 0, false);
  instance.observe(midi(0xb0, 1, 40), 1, false);
  instance.observe(midi(0xc0, 1), 2, false);
  instance.enabled = true;
  instance.apply();
  assert.deepEqual(output.at(-1), [0xb0, 1, 50], 'scene playback can use a stale base');
  assert.equal(instance.isFresh(1, 1), false);
}
{
  const { instance, project, observe, notices } = patternFixture();
  observe(0, 0xc0, 0);
  observe(1, 0xb0, 1, 40);
  observe(100, 0xc0, 1);
  observe(101, 0xb0, 1, 80);
  observe(200, 0xc0, 0);
  instance.testState.recordSent(1, 1, 30);
  instance.clear(1, 201);
  assert.deepEqual(project.scenes[0], [{ channel: 1, cc: 2, offset: 9 }]);
  assert.match(notices.at(-1), /no matching parameter feedback/, 'an unconfirmed return value cannot use the old A snapshot');
}
{
  const project = emptyScenes();
  project.assignments.L = 1;
  const instance = new TestScenes(project, sender, sender, () => {}, () => {});
  instance.observe(midi(0xc0, 0), 0, false);
  instance.observe(midi(0xb0, 1, 64), 1, false);
  instance.observe(midi(0xc0, 1), 2, false);
  instance.begin('L', 3);
  instance.observe(midi(0xb0, 1, 54), 4, true);
  instance.observe(midi(0xb0, 1, 74), 5, true);
  assert.deepEqual(project.scenes[0], [], 'manual learning does not use a stale baseline');
  instance.observe(midi(0xb0, 1, 44), 6, true);
  instance.observe(midi(0xb0, 1, 64), 7, true);
  assert.deepEqual(project.scenes[0], [{ channel: 1, cc: 1, offset: 0 }]);
}
{
  for (const sequence of [[0, 1, 2, 0], [0, 1, 2, 1, 0], [0, 1, 1, 0]]) {
    const { instance, project, notices, observe } = patternFixture();
    sequence.forEach((pattern, index) => {
      observe(index * 100, 0xc0, pattern);
      observe(index * 100 + 1, 0xb0, 1, 20 + pattern * 30);
    });
    instance.clear(1, sequence.length * 100);
    assert.deepEqual(project.scenes[0], [], `not captured for pattern sequence ${sequence}`);
    assert.equal(notices.length, 0);
  }
}
{
  const { instance, project, observe } = patternFixture();
  observe(0, 0xc0, 0);
  observe(1, 0xb0, 1, 20);
  observe(100, 0xc0, 1);
  observe(101, 0xb0, 1, 50);
  observe(200, 0xc0, 2);
  observe(201, 0xb0, 1, 90);
  observe(300, 0xc0, 1);
  instance.clear(1, 301);
  assert.deepEqual(project.scenes[0], [{ channel: 1, cc: 1, offset: 40 }]);
}
{
  const { instance, project, observe } = patternFixture();
  observe(0, 0xb0, 1, 40);
  observe(100, 0xc0, 1);
  observe(101, 0xb0, 1, 80);
  observe(200, 0xc0, 2);
  instance.clear(1, 201);
  assert.deepEqual(project.scenes[0], [], 'an unknown baseline cannot trigger capture');
}
{
  const { instance, project, observe } = patternFixture();
  observe(0, 0xc0, 0);
  observe(1, 0xb0, 1, 40);
  observe(100, 0xc0, 1);
  observe(101, 0xb0, 1, 80);
  observe(200, 0xc0, 0);
  instance.release();
  instance.clear(1, 201);
  assert.deepEqual(project.scenes[0], [], 'release cancels a pending capture');
}
{
  const { instance, project, notices, observe } = patternFixture();
  observe(0, 0xc0, 0);
  observe(1, 0xb0, 1, 40);
  instance.invalidate();
  observe(100, 0xc0, 0);
  observe(200, 0xc0, 1);
  observe(201, 0xb0, 1, 80);
  observe(300, 0xc0, 0);
  instance.clear(1, 301);
  assert.deepEqual(project.scenes[0], [{ channel: 1, cc: 2, offset: 9 }]);
  assert.match(notices.at(-1), /no matching parameter feedback/);
}
console.log('Scene learning and crossfade tests passed.');
