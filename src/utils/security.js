'use strict';

const crypto = require('crypto');

/**
 * Constant-time string comparison. Returns false for non-strings or
 * different lengths without leaking timing about the matching prefix.
 */
function safeEqual(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string') return false;
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

/**
 * Serialise a value for embedding inside an inline <script> block.
 * Escapes "<" so a value can never close the script element.
 */
function jsonForScript(value) {
  return JSON.stringify(value === undefined ? null : value)
    .replace(/</g, '\\u003c')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029');
}

module.exports = { safeEqual, jsonForScript };
