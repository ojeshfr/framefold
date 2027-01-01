import test from 'node:test';
import assert from 'node:assert/strict';
import { effectiveVideoFps, exportPlan, loopTimes } from '../video.mjs';

test('manual frame rates reach preview timing and export plans across quality tiers', () => {
  const source = { width: 640, height: 480, duration: 2 };
  for (const fps of [12, 15, 18, 24, 25, 30, 50, 60]) {
    for (const tier of ['original', 'high', 'balanced', 'small', 'custom']) {
      const settings = {
        start: 0, end: 1, mode: 'forward', speed: 1,
        fps, tier, format: 'webm', aspect: '4:3', fit: 'crop'
      };
      const plan = exportPlan(source, settings);
      assert.equal(effectiveVideoFps(settings), fps);
      assert.equal(loopTimes(settings, source.duration).length, fps);
      assert.equal(plan.fps, fps);
      assert.equal(plan.times.length, fps);
    }
  }
});

test('GIF scheduling caps high frame rates at 30', () => {
  const source = { width: 640, height: 480, duration: 2 };
  for (const fps of [50, 60]) {
    const settings = {
      start: 0, end: 1, mode: 'forward', speed: 1,
      fps, tier: 'balanced', format: 'gif', aspect: '4:3', fit: 'crop'
    };
    assert.equal(effectiveVideoFps(settings), 30);
    assert.equal(loopTimes(settings, source.duration).length, 30);
    assert.equal(exportPlan(source, settings).fps, 30);
  }
});