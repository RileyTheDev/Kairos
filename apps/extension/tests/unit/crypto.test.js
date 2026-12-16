'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { createHash } = require('node:crypto');

require(path.join(__dirname, '../../src/utils/crypto.js'));
const C = globalThis.KairosCrypto;

test('hash + verify round trip with random salt', async () => {
  const a = await C.hashPassword('hunter22');
  const b = await C.hashPassword('hunter22');
  assert.notEqual(a, b);
  assert.ok(C.isValidHash(a));
  assert.equal(await C.verifyPassword('hunter22', a), true);
  assert.equal(await C.verifyPassword('hunter23', a), false);
  assert.equal(C.needsRehash(a), false);
});

test('legacy v0.1 SHA-256 hashes still verify and are flagged for rehash', async () => {
  const legacy = createHash('sha256').update('oldpass').digest('hex');
  assert.ok(C.isValidHash(legacy));
  assert.equal(await C.verifyPassword('oldpass', legacy), true);
  assert.equal(await C.verifyPassword('nope', legacy), false);
  assert.equal(C.needsRehash(legacy), true);
});

test('rejects garbage', async () => {
  assert.equal(await C.verifyPassword('x', null), false);
  assert.equal(await C.verifyPassword('', 'pbkdf2$1$00$00'), false);
  assert.equal(C.isValidHash('nope'), false);
});

test('recovery codes: 25 unambiguous characters in groups of five; typed loosely, they still verify', async () => {
  const C = globalThis.KairosCrypto;
  const code = C.recoveryCode();
  assert.match(code, /^[A-HJ-NP-Z2-9]{5}(-[A-HJ-NP-Z2-9]{5}){4}$/);
  assert.notEqual(code, C.recoveryCode());
  const hash = await C.hashPassword(C.normalizeRecoveryCode(code));
  assert.ok(await C.verifyPassword(C.normalizeRecoveryCode(' ' + code.toLowerCase().replace(/-/g, ' ') + ' '), hash));
  assert.ok(!(await C.verifyPassword(C.normalizeRecoveryCode(C.recoveryCode()), hash)));
});
