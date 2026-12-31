/**
 * Password hashing for the settings lock.
 *
 * New hashes: "pbkdf2$<iterations>$<saltHex>$<hashHex>" (PBKDF2-SHA-256, random salt).
 * Legacy v0.1 hashes (bare 64-char SHA-256 hex) still verify; callers should
 * re-hash with hashPassword() after a successful legacy verification
 * (see needsRehash()).
 *
 * Classic script: exposes globalThis.KairosCrypto.
 */

'use strict';

(function (root) {
  const ITERATIONS = 600000; // OWASP's figure for PBKDF2 with SHA-256
  const enc = new TextEncoder();

  const toHex = buf => Array.from(new Uint8Array(buf), b => b.toString(16).padStart(2, '0')).join('');
  const fromHex = hex => new Uint8Array(hex.match(/../g).map(h => parseInt(h, 16)));

  async function pbkdf2(password, salt, iterations) {
    const key = await crypto.subtle.importKey('raw', enc.encode(password), 'PBKDF2', false, ['deriveBits']);
    const bits = await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations }, key, 256);
    return toHex(bits);
  }

  async function sha256Hex(text) {
    return toHex(await crypto.subtle.digest('SHA-256', enc.encode(text)));
  }

  function constantTimeEqual(a, b) {
    if (a.length !== b.length) return false;
    let diff = 0;
    for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
    return diff === 0;
  }

  async function hashPassword(password) {
    const salt = crypto.getRandomValues(new Uint8Array(16));
    const hash = await pbkdf2(password, salt, ITERATIONS);
    return `pbkdf2$${ITERATIONS}$${toHex(salt)}$${hash}`;
  }

  async function verifyPassword(password, stored) {
    if (typeof stored !== 'string' || !password) return false;
    if (/^[a-f0-9]{64}$/.test(stored)) {
      return constantTimeEqual(await sha256Hex(password), stored);
    }
    const parts = stored.split('$');
    if (parts.length !== 4 || parts[0] !== 'pbkdf2') return false;
    const iterations = parseInt(parts[1], 10);
    const hash = await pbkdf2(password, fromHex(parts[2]), iterations);
    return constantTimeEqual(hash, parts[3]);
  }

  function isValidHash(stored) {
    return typeof stored === 'string' &&
      (/^[a-f0-9]{64}$/.test(stored) || /^pbkdf2\$\d+\$[a-f0-9]+\$[a-f0-9]{64}$/.test(stored));
  }

  function needsRehash(stored) {
    return typeof stored === 'string' && !stored.startsWith(`pbkdf2$${ITERATIONS}$`);
  }

  // Recovery codes: 25 characters in groups of five, from 32 letters and
  // digits that can't be mistaken for each other (no I, O, 0 or 1): 125 bits.
  const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

  function recoveryCode() {
    const bytes = crypto.getRandomValues(new Uint8Array(25));
    const chars = Array.from(bytes, b => CODE_ALPHABET[b % 32]).join(''); // 256 is a multiple of 32: no bias
    return chars.match(/.{5}/g).join('-');
  }

  /** A typed code as it's hashed: capitals, no spaces or dashes. */
  function normalizeRecoveryCode(input) {
    return String(input || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
  }

  root.KairosCrypto = { hashPassword, verifyPassword, isValidHash, needsRehash, recoveryCode, normalizeRecoveryCode };
})(globalThis);
