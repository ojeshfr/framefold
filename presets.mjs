export const PRESET_KEY = 'framefold.presets.v1';
export const MAX_PRESET_BYTES = 64 * 1024;
const MAX_PRESETS = 20;
const FORMAT = 'framefold-preset';
const VERSION = 1;
const encoder = new TextEncoder();

const choices = (...values) => value => values.includes(value);
const range = (min, max, stepsPerUnit = 1) => value =>
  Number.isFinite(value) && value >= min && value <= max &&
  Math.abs(value * stepsPerUnit - Math.round(value * stepsPerUnit)) < 1e-8;

const shared = {
  vhs: choices('off', 'camcorder', 'gym', 'night', 'grain', 'tape'),
  exposure: range(-2, 2, 10),
  brightness: range(25, 175),
  contrast: range(25, 175),
  saturation: range(0, 200),
  warmth: range(-100, 100),
  aspect: choices('original', '1:1', '9:16', '4:5', '16:9', '3:2', '4:3'),
  fit: choices('crop', 'contain', 'stretch'),
  stretch: range(0, 100),
  rotation: choices(0, 90, 180, 270),
  mirror: choices(false, true)
};

const rules = {
  photo: { ...shared, filmEdges: choices('off','blue'), vignette: range(0, 100), sepia: range(0, 100), blur: range(0, 12, 4) },
  video: {
    ...shared,
    mode: choices('bounce', 'reverse', 'forward', 'back'),
    speed: range(.5, 3, 20),
    feel: choices('linear', 'smooth', 'snap'),
    pause: range(0, 1000, .05)
  }
};

function settingsRules(mode) {
  if (typeof mode !== 'string' || !Object.hasOwn(rules, mode)) {
    throw new Error('Choose a Photo or Video preset.');
  }
  return rules[mode];
}

function hasExactKeys(value, keys) {
  return value !== null && typeof value === 'object' &&
    Object.getPrototypeOf(value) === Object.prototype &&
    Object.keys(value).length === keys.length &&
    keys.every(key => Object.hasOwn(value, key));
}

function presetName(name) {
  if (typeof name !== 'string' || !/^[\p{L}\p{N}\p{M} ._&()'’-]{1,48}$/u.test(name.trim()) ||
      !/[\p{L}\p{N}]/u.test(name)) {
    throw new Error('Use 1–48 characters for the preset name, including a letter or number. Spaces, apostrophes, periods, hyphens, underscores, ampersands and parentheses are allowed.');
  }
  return name.trim();
}

function validatePreset(value) {
  if (!hasExactKeys(value, ['format', 'version', 'mode', 'name', 'settings']) || value.format !== FORMAT) {
    throw new Error('This file is not a Framefold preset.');
  }
  if (value.version !== VERSION) throw new Error('This preset version is unsupported.');
  const entries = Object.entries(settingsRules(value.mode));
  const expected=entries.map(([key]) => key);
  const settings=value.mode==='photo' && hasExactKeys(value.settings,expected.filter(key=>key!=='filmEdges'))
    ? {...value.settings,filmEdges:'off'} : value.settings;
  if (!hasExactKeys(settings, expected)) {
    throw new Error('This preset has missing or unsupported settings.');
  }
  for (const [key, accepts] of entries) {
    if (!accepts(settings[key])) throw new Error('This preset contains an invalid setting.');
  }
  return {
    format: FORMAT,
    version: VERSION,
    mode: value.mode,
    name: presetName(value.name),
    settings: Object.fromEntries(entries.map(([key]) => [key, settings[key]]))
  };
}

export function capturePreset(mode, name, settings) {
  const keys = Object.keys(settingsRules(mode));
  return validatePreset({
    format: FORMAT,
    version: VERSION,
    mode,
    name,
    settings: Object.fromEntries(keys.map(key => [key, key==='filmEdges' ? (settings[key]??'off') : settings[key]]))
  });
}

function parseBoundedJSON(text) {
  if (typeof text !== 'string' || text.length > MAX_PRESET_BYTES ||
      encoder.encode(text).length > MAX_PRESET_BYTES) {
    throw new Error('Preset data must be 64 KiB or smaller.');
  }
  try {
    return JSON.parse(text);
  } catch {
    throw new Error('The preset could not be read as JSON.');
  }
}

export function parsePreset(text) {
  return validatePreset(parseBoundedJSON(text));
}

export async function readPresetFile(file) {
  const jsonTypes = ['', 'application/json', 'text/json', 'text/plain', 'application/octet-stream'];
  if (!/\.json$/i.test(file.name) || !jsonTypes.includes(file.type.toLowerCase())) {
    throw new Error('Choose a Framefold preset JSON file.');
  }
  if (file.size > MAX_PRESET_BYTES) throw new Error('Preset files must be 64 KiB or smaller.');
  const bytes = await file.arrayBuffer();
  let text;
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    throw new Error('The preset file must use UTF-8.');
  }
  return parsePreset(text);
}

export function serializePreset(preset) {
  return JSON.stringify(validatePreset(preset), null, 2) + '\n';
}

export function applyPreset(mode, settings, preset) {
  const validated = validatePreset(preset);
  if (validated.mode !== mode) throw new Error('Open the matching Photo or Video workspace.');
  return { ...settings, ...validated.settings };
}

export function readPresetLibrary(storage) {
  const text = storage.getItem(PRESET_KEY);
  if (text === null) return [];
  const records = parseBoundedJSON(text);
  if (!Array.isArray(records) || records.length > MAX_PRESETS) {
    throw new Error('The saved preset library is invalid.');
  }
  const presets = records.map(validatePreset);
  if (new Set(presets.map(({ mode, name }) => mode + ':' + name)).size !== presets.length) {
    throw new Error('The saved preset library contains duplicate names.');
  }
  return presets;
}

export function addPreset(storage, preset) {
  const record = validatePreset(preset);
  const presets = readPresetLibrary(storage);
  if (presets.some(({ mode, name }) => mode === record.mode && name === record.name)) {
    throw new Error('A preset with this name already exists in that workspace.');
  }
  if (presets.length >= MAX_PRESETS) {
    throw new Error('Your library holds 20 presets. Delete one to make room.');
  }
  const next = [...presets, record];
  storage.setItem(PRESET_KEY, JSON.stringify(next));
  return next;
}

export function deletePreset(storage, mode, name) {
  const presets = readPresetLibrary(storage);
  const next = presets.filter(record => record.mode !== mode || record.name !== name);
  if (next.length !== presets.length) storage.setItem(PRESET_KEY, JSON.stringify(next));
  return next;
}
