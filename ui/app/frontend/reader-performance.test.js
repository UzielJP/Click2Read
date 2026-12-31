'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
const path = require('node:path');

function loadViewer(extra = {}) {
  const context = { window: {}, AbortController, ...extra };
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, 'viewers.js'), 'utf8'), context);
  return context.window.Click2ReadViewers;
}

test('PDF y comic localizan paginas de distinto alto sin recorrer el documento', () => {
  const { pageAtOffset } = loadViewer();
  let reads = 0;
  const cards = Array.from({ length: 10000 }, (_, i) => ({
    get offsetTop() { reads++; return i * 100 + (i % 2) * 25; }
  }));
  for (const [offset, index] of [[0, 0], [124, 0], [125, 1], [201, 2], [980199, 9801], [9999999, 9999]]) {
    reads = 0;
    assert.equal(pageAtOffset(cards, offset), index);
    assert.ok(reads <= 14);
  }
});

test('cerrar un visor cancela la lectura antes de reintentar en Android', async () => {
  const controller = new AbortController();
  let calls = 0;
  const api = loadViewer({
    window: { Click2ReadNative: {} },
    fetch: async (_, { signal }) => {
      calls++;
      assert.equal(signal, controller.signal);
      controller.abort();
      signal.throwIfAborted();
    }
  });
  await assert.rejects(api.fetchFileBuffer({ url: '/local' }, { signal: controller.signal }), { name: 'AbortError' });
  assert.equal(calls, 1);
});
