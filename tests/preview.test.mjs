import test from 'node:test';
import assert from 'node:assert/strict';
import {createPreview} from '../preview.mjs';
import {previewPhotoSettings} from '../photo.mjs';
import {previewFrameIndex, loopTimes} from '../video.mjs';

// A hand-cranked animation frame and draws that finish only when the test says so.
function harness() {
  const frames = [], draws = [], shown = [], errors = [], released = [];
  let value = 0;
  const preview = createPreview({
    snapshot: () => value,
    draw: job => new Promise((resolve, reject) => draws.push({job, resolve: () => resolve(job), reject})),
    publish: job => shown.push(job),
    fail: (job, error) => errors.push(error.message),
    release: surface => released.push(surface),
    schedule: callback => frames.push(callback)
  });
  return {
    preview, frames, draws, shown, errors, released,
    edit(next) { value = next; preview.request(); },
    frame() { frames.splice(0).forEach(callback => void callback()); },
    async finish() { draws.shift().resolve(); await new Promise(setImmediate); }
  };
}

test('several edits in one frame cause a single draw of the newest value', async () => {
  const h = harness();
  h.edit(1); h.edit(2); h.edit(3);
  assert.equal(h.frames.length, 1);
  h.frame();
  assert.deepEqual(h.draws.map(d => d.job), [3]);
  await h.finish();
  assert.deepEqual(h.shown, [3]);
  assert.equal(h.frames.length, 0);
});

test('a slow draw is still shown during a continuous drag, then the newest follows', async () => {
  const h = harness();
  h.edit(1); h.frame();
  h.edit(2); h.edit(3);
  assert.equal(h.frames.length, 0, 'never two draws at once');
  await h.finish();
  assert.deepEqual(h.shown, [1]);
  h.frame(); await h.finish();
  assert.deepEqual(h.shown, [1, 3]);
});

test('switching file, workspace or comparison drops the in-flight frame', async () => {
  const h = harness();
  h.edit(1); h.frame();
  h.preview.invalidate(); h.edit(2);
  await h.finish();
  assert.deepEqual(h.shown, []);
  assert.deepEqual(h.released, [1]);
  h.frame(); await h.finish();
  assert.deepEqual(h.shown, [2]);
});

test('idle waits for the running draw, and a failed draw does not stall later ones', async () => {
  const h = harness();
  h.edit(1); h.frame();
  let idle = false;
  const done = h.preview.idle().then(() => { idle = true; });
  await new Promise(setImmediate);
  assert.equal(idle, false);
  h.draws.shift().reject(new Error('decode'));
  await done;
  assert.deepEqual(h.errors, ['decode']);
  h.edit(2); h.frame(); await h.finish();
  assert.deepEqual(h.shown, [2]);
});

test('preview blur shrinks with the preview so it matches the exported picture', () => {
  assert.equal(previewPhotoSettings({blur: 8}, 1000, 4000).blur, 2);
  assert.equal(previewPhotoSettings({blur: 8}, 800, 800).blur, 8);
  assert.equal(previewPhotoSettings({blur: 0, warmth: 5}, 100, 400).warmth, 5);
});

test('playback resumes on the current frame and keeps the ping-pong leg it was on', () => {
  const times = loopTimes({mode: 'bounce', start: 0, end: 1, fps: 4}, 2);
  const out = 1, back = times.length - 1;
  assert.equal(times[out], times[back]);
  assert.equal(previewFrameIndex(times, times[out], out / times.length), out);
  assert.equal(previewFrameIndex(times, times[back], back / times.length), back);
  assert.equal(previewFrameIndex(times, .7), 2);
  assert.equal(previewFrameIndex([], 1), 0);
});

test('throwing release cannot wedge later preview requests or idle',async()=>{const frames=[],shown=[];let throws=true;const p=createPreview({snapshot:()=>1,draw:async()=>({}),publish:()=>shown.push(1),fail:()=>{},schedule:f=>frames.push(f),release:()=>{if(throws){throws=false;throw Error('release failed')}}});p.request();await assert.rejects(frames.shift()(),/release failed/);assert.equal(p.busy(),false);await p.idle();p.request();await frames.shift()();assert.deepEqual(shown,[1,1]);});
test('failed schedule can be retried',async()=>{const frames=[];let throws=true;const p=createPreview({snapshot:()=>1,draw:async()=>({}),publish:()=>{},fail:()=>{},schedule:f=>{if(throws){throws=false;throw Error('schedule failed')}frames.push(f)}});assert.throws(()=>p.request(),/schedule failed/);p.request();assert.equal(frames.length,1);await frames.shift()();assert.equal(p.busy(),false);});
test('a scheduler that enqueues then throws cannot start an orphan draw',async()=>{
  const frames=[],shown=[];let throws=true,finish;
  const p=createPreview({snapshot:()=>1,draw:()=>new Promise(resolve=>{finish=resolve;}),publish:()=>shown.push(1),fail:()=>{},schedule:f=>{frames.push(f);if(throws){throws=false;throw Error('post-enqueue');}}});
  assert.throws(()=>p.request(),/post-enqueue/);p.request();assert.equal(frames.length,2);
  const orphan=frames.shift()();assert.equal(p.busy(),false);
  const current=frames.shift()();assert.equal(p.busy(),true);
  finish({});await Promise.all([orphan,current]);assert.deepEqual(shown,[1]);assert.equal(p.busy(),false);
});
test('simultaneous release and follow-up scheduling failures retain both errors',async()=>{
  const frames=[];let scheduleThrows=false,releaseThrows=true;
  const p=createPreview({snapshot:()=>1,draw:async()=>{p.request();return {};},publish:()=>{},fail:()=>{},release:()=>{if(releaseThrows){releaseThrows=false;throw Error('release failed');}},schedule:f=>{if(scheduleThrows)throw Error('schedule failed');frames.push(f);}});
  p.request();scheduleThrows=true;
  await assert.rejects(frames.shift()(),error=>error instanceof AggregateError&&error.errors.map(e=>e.message).join(',')==='release failed,schedule failed');
  assert.equal(p.busy(),false);await p.idle();
});