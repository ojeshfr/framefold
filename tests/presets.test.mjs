import test from 'node:test';
import assert from 'node:assert/strict';
import {
  PRESET_KEY, MAX_PRESET_BYTES, capturePreset, serializePreset, parsePreset, readPresetFile,
  applyPreset, readPresetLibrary, addPreset, deletePreset
} from '../presets.mjs';

const shared = {
  vhs: 'gym', exposure: -.6, brightness: 112, contrast: 132, saturation: 84, warmth: 23,
  aspect: '4:3', fit: 'stretch', stretch: 63, rotation: 90, mirror: true
};
const photo = { ...shared, filmEdges:'off', blur: 1.25, sepia: 12, vignette: 10, format: 'jpeg', resolution: '720', quality: .75 };
const video = { ...shared, mode: 'back', speed: 1.35, feel: 'smooth', pause: 220, start: 2, end: 5, fps: 30, format: 'mp4' };
const make = (mode = 'photo', name = 'Warm gym') => capturePreset(mode, name, mode === 'photo' ? photo : video);

function memoryStorage() {
  const items = new Map();
  return {
    getItem: key => items.get(key) ?? null,
    setItem: (key, value) => items.set(key, value)
  };
}

test('Photo and Video serialize only reusable fields and round-trip', () => {
  for (const mode of ['photo', 'video']) {
    const preset = make(mode, 'Ojesh’s warm gym');
    const json = serializePreset(preset);
    assert.deepEqual(parsePreset(json), preset);
    assert.equal(preset.version, 1);
    assert.deepEqual(preset.settings, mode === 'photo' ?
      { ...shared, filmEdges:'off', blur: 1.25, sepia: 12, vignette: 10 } :
      { ...shared, mode: 'back', speed: 1.35, feel: 'smooth', pause: 220 });
  }
});

test('applying a preset changes only its own session and preserves originals and per-file settings', () => {
  const original = Object.freeze({ pixels: Object.freeze([17, 89, 100, 255]) });
  const photoSettings = Object.freeze({ ...photo, warmth: -50, background: 'transparent' });
  const videoSettings = Object.freeze({ ...video, warmth: -75, start: 11, end: 15, fps: 60, tier: 'custom', bitrate: 5 });
  let photoSession = { source: original, settings: photoSettings };
  let videoSession = { source: original, settings: videoSettings };

  photoSession = { ...photoSession, settings: applyPreset('photo', photoSession.settings, make()) };
  assert.equal(videoSession.settings, videoSettings);
  videoSession = { ...videoSession, settings: applyPreset('video', videoSession.settings, make('video')) };
  assert.equal(photoSession.settings.warmth, 23);
  assert.equal(videoSession.settings.warmth, 23);
  assert.throws(() => applyPreset('video', videoSettings, make()), /matching/);
  assert.throws(() => applyPreset('photo', photoSettings, make('video')), /matching/);
  assert.deepEqual(photoSession.settings, { ...photoSettings, warmth: 23 });
  assert.deepEqual(videoSession.settings, { ...videoSettings, warmth: 23 });
  assert.deepEqual([photoSettings.warmth, videoSettings.warmth], [-50, -75]);
  assert.equal(photoSession.source, original);
  assert.equal(videoSession.source, original);
  assert.deepEqual(original.pixels, [17, 89, 100, 255]);
});

test('invalid versions, values, missing fields and unknown keys leave library and settings untouched', () => {
  const store = memoryStorage();
  addPreset(store, make());
  const saved = store.getItem(PRESET_KEY);
  const settings = Object.freeze({ ...photo });
  const preset = make();
  const invalid = [
    { ...preset, version: 2 }, { ...preset, mode: ['photo'] },
    { ...preset, mode: 'constructor' }, { ...preset, name: 'https://example.test' },
    { ...preset, name: '   ' }, { ...preset, name: 'a'.repeat(49) },
    { ...preset, source: 'blob:private' }, { ...preset, settings: {} },
    { ...preset, settings: { ...preset.settings, start: 23 } },
    { ...preset, settings: { ...preset.settings, brightness: '100' } },
    { ...preset, settings: { ...preset.settings, exposure: 2.1 } },
    { ...preset, settings: { ...preset.settings, blur: .3 } },
    { ...preset, settings: { ...preset.settings, mirror: 1 } },
    { ...preset, settings: { ...preset.settings, vhs: 'auto' } },
    JSON.parse(serializePreset(preset).replace('"blur": 1.25', '"blur": 1.25, "__proto__": {"polluted":true}'))
  ];
  for (const value of invalid) {
    assert.throws(() => parsePreset(JSON.stringify(value)));
    assert.throws(() => addPreset(store, value));
    assert.throws(() => applyPreset('photo', settings, value));
  }
  assert.throws(() => parsePreset(serializePreset(preset).replace('"blur": 1.25', '"blur": 1e999')));
  assert.equal(store.getItem(PRESET_KEY), saved);
  assert.deepEqual(settings, photo);
  assert.equal({}.polluted, undefined);
});

test('file validation accepts a bounded JSON preset and checks metadata before reading', async () => {
  const json = serializePreset(make());
  const exact = json.padEnd(MAX_PRESET_BYTES, ' ');
  assert.deepEqual(await readPresetFile(new File([exact], 'look.framefold.json')), make());
  assert.deepEqual(await readPresetFile(new File([json], 'look.JSON', { type: 'application/json' })), make());
  let reads = 0;
  const file = { size: MAX_PRESET_BYTES + 1, name: 'look.json', type: '', arrayBuffer: () => { reads++; } };
  await assert.rejects(readPresetFile(file), /64 KiB/);
  await assert.rejects(readPresetFile({ ...file, name: 'look.mov', size: 20 }), /JSON file/);
  await assert.rejects(readPresetFile({ ...file, type: 'video/mp4', size: 20 }), /JSON file/);
  assert.equal(reads, 0);
  assert.throws(() => parsePreset('é'.repeat(MAX_PRESET_BYTES / 2 + 1)), /64 KiB/);
  await assert.rejects(readPresetFile(new File([Uint8Array.of(255)], 'look.json')), /UTF-8/);
});

test('library bounds, duplicate handling, mode-specific deletion and reload', () => {
  const store = memoryStorage();
  addPreset(store, make());
  addPreset(store, make('video'));
  const beforeDuplicate = store.getItem(PRESET_KEY);
  assert.throws(() => addPreset(store, make()), /already exists/);
  assert.equal(store.getItem(PRESET_KEY), beforeDuplicate);
  for (let i = 0; i < 18; i++) addPreset(store, make('photo', 'Look ' + i));
  const full = store.getItem(PRESET_KEY);
  assert.throws(() => addPreset(store, make('video', 'Overflow')), /20 presets/);
  assert.equal(store.getItem(PRESET_KEY), full);
  deletePreset(store, 'photo', 'Warm gym');
  assert.equal(readPresetLibrary(store).length, 19);
  assert.deepEqual(readPresetLibrary(store)[0], make('video'));
  assert.equal(addPreset(store, make()).length, 20);
});

test('unreadable or unwritable local storage does not replace the saved library', () => {
  const store = memoryStorage();
  store.setItem(PRESET_KEY, '[{}]');
  assert.throws(() => addPreset(store, make()));
  assert.equal(store.getItem(PRESET_KEY), '[{}]');
  store.setItem(PRESET_KEY, JSON.stringify([make()]));
  const blocked = { ...store, setItem() { throw new Error('Quota exceeded'); } };
  assert.throws(() => addPreset(blocked, make('video')), /Quota/);
  assert.throws(() => deletePreset(blocked, 'photo', 'Warm gym'), /Quota/);
  assert.deepEqual(readPresetLibrary(store), [make()]);
});
