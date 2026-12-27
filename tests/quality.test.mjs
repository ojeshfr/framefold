import test from 'node:test';
import assert from 'node:assert/strict';
import {QUALITY_PRESETS, videoQuality, videoBitrate, videoSize, videoMimeCandidates, outputType, exportPlan, exportVideo} from '../video.mjs';

const fullHd = {width: 1920, height: 1080, duration: 4};
const base = {start: 0, end: 4, mode: 'forward', fps: 24, speed: 1};
const tiers = ['original', 'high', 'balanced', 'small'];

test('presets map to their resolution and ignore stale custom values', () => {
  assert.deepEqual(Object.keys(QUALITY_PRESETS), tiers);
  const stale = {resolution: '360', bitrate: 16};
  assert.deepEqual(tiers.map(tier => videoQuality({...stale, tier}).resolution), ['source', '1080', '720', '480']);
  assert.deepEqual(tiers.map(tier => videoQuality({...stale, tier}).mbps), [0, 0, 0, 0]);
});

test('custom resolution and bitrate reach the plan', () => {
  const plan = exportPlan(fullHd, {...base, tier: 'custom', resolution: '360', bitrate: 1.5});
  assert.deepEqual([plan.width, plan.height, plan.bitrate], [640, 360, 1500000]);
  assert.equal(plan.estimatedBytes, 750000); // 1.5 Mbit/s for 4 seconds
});

test('automatic custom bitrate shrinks with resolution and frame rate', () => {
  const at = (resolution, fps) => exportPlan(fullHd, {...base, fps, tier: 'custom', resolution, bitrate: 0}).bitrate;
  assert.ok(at('720', 24) < at('1080', 24));
  assert.ok(at('720', 15) < at('720', 24));
});

test('a lower custom resolution never raises the automatic bitrate, even coming from Small', () => {
  const custom = resolution => exportPlan(fullHd, {...base, tier: 'custom', resolution, bitrate: 0}).bitrate;
  const rates = ['source', '1440', '1080', '720', '480', '360'].map(custom);
  for (let i = 1; i < rates.length; i++) assert.ok(rates[i] <= rates[i - 1], rates.join(' >= '));
  assert.ok(custom('360') < exportPlan(fullHd, {...base, tier: 'small'}).bitrate);
  assert.equal(custom('480'), exportPlan(fullHd, {...base, tier: 'small'}).bitrate);
});

test('an over-long trim is a reported problem, with sizes still available', () => {
  const long = {width: 1920, height: 1080, duration: 600};
  const settings = {...base, end: 600, tier: 'small'};
  const plan = exportPlan(long, settings);
  assert.match(plan.problem, /trim range is too long/);
  assert.deepEqual([plan.width, plan.height, plan.times.length, plan.estimatedBytes], [852, 480, 0, 0]);
});

test('manual bitrate is bounded', () => {
  const size = {width: 640, height: 360};
  assert.equal(videoBitrate(size, 24, {tier: 'custom', bitrate: 0.01}), 250000);
  assert.equal(videoBitrate(size, 24, {tier: 'custom', bitrate: 500}), 16000000);
});

test('each lower tier asks for a smaller file', () => {
  const estimates = tiers.map(tier => exportPlan(fullHd, {...base, tier}).estimatedBytes);
  for (let i = 1; i < estimates.length; i++) assert.ok(estimates[i] < estimates[i - 1], estimates.join(' > '));
});

test('no tier or manual resolution enlarges the source', () => {
  const small = {width: 640, height: 360};
  for (const tier of tiers) assert.deepEqual(videoSize(small, {tier}), {width: 640, height: 360});
  assert.deepEqual(videoSize(small, {tier: 'custom', resolution: '1440'}), {width: 640, height: 360});
  for (const fit of ['crop', 'stretch']) {
    const {width, height} = videoSize(small, {tier: 'original', aspect: '9:16', fit});
    assert.ok(width <= 640 && height <= 360, fit);
  }
  // Fitting inside adds bars around the source; the picture itself stays at or below 1:1.
  const {width, height} = videoSize(small, {tier: 'original', aspect: '1:1', fit: 'contain'});
  assert.deepEqual([width, height], [640, 640]);
});

test('odd source dimensions round down to even', () => {
  assert.deepEqual(videoSize({width: 641, height: 361}, {tier: 'original'}), {width: 640, height: 360});
});

test('GIF has no video bitrate, keeps the 30 fps cap and reports oversize before encoding', () => {
  const plan = exportPlan(fullHd, {...base, fps: 60, format: 'gif', tier: 'small'});
  assert.deepEqual([plan.fps, plan.bitrate, plan.problem], [30, 0, '']);
  assert.match(exportPlan(fullHd, {...base, format: 'gif', tier: 'original'}).problem, /too large/);
});

test('loops over 45 seconds are flagged', () => {
  assert.match(exportPlan(fullHd, {...base, repeats: 10, tier: 'small', fps: 12, speed: .5}).problem, /45 seconds/);
});

function withRecorder(supports, run) {
  const original = globalThis.MediaRecorder;
  globalThis.MediaRecorder = class { static isTypeSupported(mime) { return supports(mime); } };
  try { return run(); } finally { globalThis.MediaRecorder = original; }
}

test('MIME choice falls back to what the browser supports', () => {
  assert.equal(withRecorder(() => true, () => outputType({format: 'auto'})), 'mp4');
  assert.equal(withRecorder(m => m.startsWith('video/webm'), () => outputType({format: 'auto'})), 'webm');
  assert.equal(withRecorder(m => m.startsWith('video/webm'), () => outputType({format: 'mp4'})), '');
  assert.equal(withRecorder(() => false, () => outputType({format: 'gif'})), 'gif');
  assert.equal(videoMimeCandidates('mp4', {width: 1280, height: 720})[0], 'video/mp4;codecs=avc1.42E01E');
  assert.equal(videoMimeCandidates('mp4', {width: 1920, height: 1080})[0], 'video/mp4;codecs=avc1.640028');
  assert.equal(videoMimeCandidates('mp4', {width: 1920, height: 1440})[0], 'video/mp4;codecs=avc1.640032');
  assert.ok(videoMimeCandidates('webm').every(m => m.startsWith('video/webm')));
});

// Stands in for the DOM pieces exportVideo touches, and records what the encoder was asked for.
async function recordExport(settings, {rejects = () => false} = {}) {
  const saved = {document: globalThis.document, MediaRecorder: globalThis.MediaRecorder, createImageBitmap: globalThis.createImageBitmap};
  const asked = {};
  globalThis.createImageBitmap = async () => ({close() {}});
  globalThis.document = {createElement() {
    const canvas = {width: 0, height: 0};
    canvas.getContext = () => ({save() {}, restore() {}, setTransform() {}, fillRect() {}, translate() {}, scale() {}, rotate() {}, drawImage() {}});
    canvas.toBlob = done => done(new Blob(['frame'], {type: 'image/jpeg'}));
    canvas.captureStream = () => {
      const track = {requestFrame() {}, stop() {}};
      return {getVideoTracks: () => [track], getTracks: () => [track]};
    };
    asked.canvas = canvas;
    return canvas;
  }};
  globalThis.MediaRecorder = class {
    static isTypeSupported() { return true; }
    constructor(stream, options) {
      if (rejects(options.mimeType)) throw new Error('unsupported');
      Object.assign(asked, options);
      this.mimeType = options.mimeType;
      this.state = 'inactive';
    }
    start() { this.state = 'recording'; }
    stop() { this.state = 'inactive'; this.ondataavailable({data: new Blob(['video'])}); this.onstop(); }
  };
  const video = new EventTarget();
  let time = 0;
  Object.assign(video, {readyState: 4, seeking: false});
  Object.defineProperty(video, 'currentTime', {get: () => time, set: value => { time = value; queueMicrotask(() => video.dispatchEvent(new Event('seeked'))); }});
  try {
    const result = await exportVideo({video, width: 1920, height: 1080, duration: 4}, {...base, end: .25, fps: 12, ...settings});
    return {...asked, result};
  } finally { Object.assign(globalThis, saved); }
}

test('chosen quality reaches the canvas and MediaRecorder', async () => {
  const small = await recordExport({tier: 'small'});
  assert.deepEqual([small.canvas.width, small.canvas.height], [852, 480]);
  assert.equal(small.videoBitsPerSecond, videoBitrate({width: 852, height: 480}, 12, {tier: 'small'}));
  assert.equal(small.result.filename, 'framefold-loop.mp4');
  const manual = await recordExport({tier: 'custom', resolution: '360', bitrate: 2, format: 'webm'});
  assert.deepEqual([manual.canvas.width, manual.canvas.height], [640, 360]);
  assert.equal(manual.videoBitsPerSecond, 2000000);
  assert.equal(manual.result.filename, 'framefold-loop.webm');
  assert.equal(manual.result.blob.type, 'video/webm');
});

test('at 1080p, Original and High share a frame and differ only in target bitrate', () => {
  const [original, high] = ['original', 'high'].map(tier => exportPlan(fullHd, {...base, tier}));
  assert.deepEqual([original.width, original.height], [high.width, high.height]);
  assert.ok(original.bitrate > high.bitrate);
});

// Encoded bytes may not follow the target on simple footage, so pin what the recorder is asked for.
test('each tier hands MediaRecorder its own strictly lower bitrate', async () => {
  const asked = [];
  for (const tier of tiers) asked.push((await recordExport({tier, fps: 24})).videoBitsPerSecond);
  assert.deepEqual(asked, [9953280, 7464960, 2654208, 588902]);
});

test('the GIF fallback size fits the default ping-pong loop up to the 8 s default trim', () => {
  for (const duration of [4, 8]) {
    const clip = {...fullHd, duration};
    const gif = {...base, end: duration, mode: 'bounce', format: 'gif'};
    assert.equal(exportPlan(clip, {...gif, tier: 'small'}).problem, '');
    assert.match(exportPlan(clip, {...gif, tier: 'balanced'}).problem, /too large/);
  }
});

test('a codec the recorder refuses falls through to the next one', async () => {
  const run = await recordExport({tier: 'high'}, {rejects: mime => mime.startsWith('video/mp4')});
  assert.equal(run.mimeType, 'video/webm;codecs=vp9');
  assert.equal(run.result.filename, 'framefold-loop.webm');
});
