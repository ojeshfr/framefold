import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const app = await readFile(new URL('../app.mjs', import.meta.url), 'utf8');
const start = app.indexOf('    // An in-flight preview seek uses the same video queue.');
const end = app.indexOf('    const result=selectedMode', start);

assert.ok(start >= 0 && end > start, 'Export wait block must exist');

const waitBlock = app.slice(start, end);
const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor;
const waitForExport = new AsyncFunction(
  'preview',
  'controller',
  'exportWork',
  waitBlock + '\nreturn exportWork();'
);

function stalledPreview() {
  let release;
  const pending = new Promise(resolve => { release = resolve; });
  return { idle: () => pending, release };
}

test('cancel settles while preview remains stalled', async () => {
  const preview = stalledPreview();
  const controller = new AbortController();
  let exports = 0;
  const work = waitForExport(preview, controller, () => ++exports);
  const outcome = work.then(
    () => 'exported',
    error => error.name
  );

  controller.abort();

  // Flush promise reactions without waiting for the stalled preview.
  const observed = await Promise.race([
    outcome,
    new Promise(resolve => setImmediate(() => resolve('still waiting')))
  ]);

  try {
    assert.equal(observed, 'AbortError');
    assert.equal(exports, 0);
  } finally {
    preview.release();
    await outcome;
  }
  assert.equal(exports, 0);
});

test('export waits for preview completion', async () => {
  const preview = stalledPreview();
  let exports = 0;
  const work = waitForExport(preview, new AbortController(), () => ++exports);

  await new Promise(resolve => setImmediate(resolve));
  assert.equal(exports, 0);

  preview.release();
  assert.equal(await work, 1);
});

test('already canceled export never starts', async () => {
  const preview = stalledPreview();
  const controller = new AbortController();
  controller.abort();
  let exports = 0;
  const work = waitForExport(preview, controller, () => ++exports);

  const outcome = work.then(
    () => 'exported',
    error => error.name
  );
  const observed = await Promise.race([
    outcome,
    new Promise(resolve => setImmediate(() => resolve('still waiting')))
  ]);

  try {
    assert.equal(observed, 'AbortError');
    assert.equal(exports, 0);
  } finally {
    preview.release();
    await outcome;
  }
});
