import test from 'node:test';
import assert from 'node:assert/strict';
import {photoSize, glitchLayout} from '../photo.mjs';
import {videoSize, loopTimes, effectiveVideoFps, gifFrameDelay} from '../video.mjs';

const landscape = {width: 1920, height: 1080};

test('photo preserves original dimensions, rotates, and crops to the smaller edge', () => {
  assert.deepEqual(photoSize(landscape), landscape);
  assert.deepEqual(photoSize(landscape, {rotation: 90}), {width: 1080, height: 1920});
  assert.deepEqual(photoSize(landscape, {aspect: '1:1', fit: 'crop'}), {width: 1080, height: 1080});
});

test('large photos stay inside the documented canvas bounds', () => {
  for (const image of [{width: 12000, height: 12000}, {width: 40000, height: 1000}]) {
    const {width, height} = photoSize(image);
    assert.ok(Math.max(width, height) <= 8192);
    assert.ok(width * height <= 16 * 1024 * 1024);
    assert.ok(Math.min(width, height) > 0);
  }
});

test('video preserves the output aspect and constrains the long edge for encoding', () => {
  // A 9:16 crop of 1080p footage is only 607 px wide, so 720p must not enlarge it.
  assert.deepEqual(videoSize(landscape, {aspect: '9:16', resolution: 720}), {width: 606, height: 1080});
  assert.deepEqual(videoSize(landscape, {rotation: 90, resolution: 720}), {width: 720, height: 1280});
  const {width, height} = videoSize({width: 4000, height: 240}, {resolution: 1440});
  assert.equal(width, 1920);
  assert.equal(height % 2, 0);
});

test('ping-pong reflects without doubling the endpoints and repeats predictably', () => {
  const options = {mode: 'bounce', start: 0.5, end: 1.5, fps: 3};
  const one = [0.5, 1, 1.5, 1];
  assert.deepEqual(loopTimes(options, 2), one);
  assert.deepEqual(loopTimes({...options, repeats: 2}, 2), [...one, ...one]);
  assert.deepEqual(loopTimes({...options, mode: 'reverse'}, 2), [1.5, 1, 0.5]);
  assert.deepEqual(loopTimes({...options, end: 0.5}, 2), []);
});

test('GIF requested at 60 fps exports 30 frames in one second, not a slowed loop', () => {
  const options = {fps: 60, start: 0, end: 1, mode: 'forward'};
  const gif = {...options, format: 'gif'};
  assert.equal(effectiveVideoFps(gif), 30);
  assert.equal(effectiveVideoFps({...options, format: 'webm'}), 60);
  const frames = loopTimes(gif, 2);
  assert.equal(frames.length, 30);
  const delays = frames.map((_, i) => gifFrameDelay(i, gif));
  assert.ok(delays.every(delay => Number.isInteger(delay) && delay >= 2));
  assert.equal(delays.reduce((sum, delay) => sum + delay, 0), 100); // GIF clock: centiseconds
});

test('reroll changes the poster and revisiting the original seed restores the composition', () => {
  const first = glitchLayout(19);
  const reroll = glitchLayout(20);
  assert.notDeepEqual(first, reroll);
  assert.notDeepEqual(first.bands, reroll.bands);
  assert.deepEqual(glitchLayout(19), first);
  for (const band of first.bands) {
    assert.ok(band.y >= 0 && band.y <= 1);
    assert.ok(band.height > 0 && band.height <= 1);
  }
});
