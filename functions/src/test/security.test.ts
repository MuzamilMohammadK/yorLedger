import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  BoundedRateLimiter,
  isValidDocId,
  safeHttpError,
  sanitizeInvoiceDesignPatch,
  validateImageMagicBytes
} from '../security.js';

test('validateImageMagicBytes accepts valid PNG and JPEG and blocks SVG / spoofed payloads', () => {
  const validPng = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00]);
  const validJpg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46]);
  const svgPayload = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"></svg>');

  assert.equal(validateImageMagicBytes(validPng, 'image/png').valid, true);
  assert.equal(validateImageMagicBytes(validJpg, 'image/jpeg').valid, true);
  assert.equal(validateImageMagicBytes(validJpg, 'image/jpg').valid, true);

  // SVG must be rejected even if declared as svg+xml or spoofed as png
  assert.equal(validateImageMagicBytes(svgPayload, 'image/svg+xml').valid, false);
  assert.equal(validateImageMagicBytes(svgPayload, 'image/png').valid, false);
  assert.equal(validateImageMagicBytes(validPng, 'image/jpeg').valid, false);
  assert.equal(validateImageMagicBytes(Buffer.alloc(0), 'image/png').valid, false);
});

test('sanitizeInvoiceDesignPatch enforces types, ranges, enums, and max lengths', () => {
  const patch = sanitizeInvoiceDesignPatch({
    watermark_enabled: true,
    signature_enabled: 'yes', // invalid type -> dropped
    watermark_opacity: 0.99, // clamped to 0.3
    watermark_size: 'GIANT', // invalid enum -> dropped
    watermark_position: 'CENTER',
    invoice_footer: 'x'.repeat(600), // truncated to 500
    terms_and_conditions: 'y'.repeat(2500), // truncated to 2000
    injected_admin_flag: true // unknown key -> dropped
  });

  assert.equal(patch.watermark_enabled, true);
  assert.equal('signature_enabled' in patch, false);
  assert.equal(patch.watermark_opacity, 0.3);
  assert.equal('watermark_size' in patch, false);
  assert.equal(patch.watermark_position, 'CENTER');
  assert.equal((patch.invoice_footer as string).length, 500);
  assert.equal((patch.terms_and_conditions as string).length, 2000);
  assert.equal('injected_admin_flag' in patch, false);
});

test('isValidDocId blocks path traversal and oversized IDs', () => {
  assert.equal(isValidDocId('bill_123-abc'), true);
  assert.equal(isValidDocId('../admin'), false);
  assert.equal(isValidDocId('a/b'), false);
  assert.equal(isValidDocId(''), false);
  assert.equal(isValidDocId('a'.repeat(129)), false);
});

test('BoundedRateLimiter enforces limit, resets after window, and bounds memory', () => {
  const limiter = new BoundedRateLimiter(3);
  const t0 = 1_000_000;
  assert.equal(limiter.allow('1.2.3.4', 2, 60_000, t0), true);
  assert.equal(limiter.allow('1.2.3.4', 2, 60_000, t0 + 100), true);
  assert.equal(limiter.allow('1.2.3.4', 2, 60_000, t0 + 200), false);
  assert.equal(limiter.allow('1.2.3.4', 2, 60_000, t0 + 61_000), true);

  limiter.allow('2.2.2.2', 2, 60_000, t0);
  limiter.allow('3.3.3.3', 2, 60_000, t0);
  limiter.allow('4.4.4.4', 2, 60_000, t0);
  assert.ok(limiter.size <= 3);
});

test('safeHttpError hides internal 500 error details while preserving 4xx messages', () => {
  assert.deepEqual(safeHttpError(Object.assign(new Error('Invalid bill_id'), { status: 400 })), {
    status: 400,
    message: 'Invalid bill_id'
  });
  assert.deepEqual(safeHttpError(new Error('ECONNREFUSED 10.0.0.1:5432')), {
    status: 500,
    message: 'Internal server error'
  });
});
