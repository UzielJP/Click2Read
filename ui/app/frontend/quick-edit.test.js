'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { decode, indent } = require('./quick-edit.js');

test('edición rápida conserva BOM, acentos, saltos y fin de archivo', () => {
  for (const eol of ['\n', '\r', '\r\n']) {
    for (const prefix of ['', '\uFEFF']) {
      const initial = prefix + '☀' + eol + 'línea';
      const source = decode(Buffer.from(initial));
      assert.equal(source.normalized, '☀\nlínea');
      assert.equal(source.encode(source.normalized + '\n'), initial + eol);
    }
  }
});

test('bloquea binarios, UTF-8 inválido, saltos mezclados y tamaños excesivos', () => {
  for (const data of [Buffer.from([0]), Buffer.from([255]), Buffer.from('a\nb\r\n'), Buffer.alloc(1048577)]) {
    assert.throws(() => decode(data));
  }
  assert.equal(decode(Buffer.alloc(1048576, 65)).normalized.length, 1048576);
  assert.equal(decode(Buffer.alloc(0)).normalized, '');
});

test('la sangría respeta el cursor y la línea actual', () => {
  assert.equal(indent('a\n  if ok:', 10), '\n    ');
  assert.equal(indent('\tcode();', 8), '\n\t');
  assert.equal(indent('if () {}', 7), '\n  ');
});

test('perfiles de edición separan prosa, marcado, configuración y código', () => {
  const { profile } = require('./quick-edit.js');
  assert.deepEqual(profile('notas.txt').keys, []);
  assert.equal(profile('LEEME.MD').kind, 'prose');
  assert.ok(profile('LEEME.MD').keys.includes('**'));
  assert.ok(profile('web.html').keys.includes('<'));
  assert.ok(profile('config.json').keys.includes(':'));
  assert.equal(profile('ejemplo.py').kind, 'code');
});