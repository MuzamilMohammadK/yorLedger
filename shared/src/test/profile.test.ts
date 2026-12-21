import { test } from 'node:test';
import assert from 'node:assert';
import {
  hasValidImageMagicBytes,
  isValidWebsiteUrl,
  validateProfileImageMeta,
  validateShopProfileUpdate
} from '../profile.js';

test('validateShopProfileUpdate accepts valid business identity and contact fields', () => {
  const res = validateShopProfileUpdate({
    display_name: 'Krishna Silk Emporium',
    business_username: 'krishna_silks',
    business_category: 'Silk & Sarees',
    business_type: 'Partnership',
    description: 'Handwoven pure silk sarees since 1995.',
    established_year: 1995,
    locations_count: 2,
    owner_name: 'Krishna Rao',
    phone: '9848022331',
    alternate_phone: '9848022332',
    email: 'owner@krishnasilks.in',
    website: 'https://krishnasilks.in',
    address: '14 Silk Market Road',
    city: 'Dharmavaram',
    pin_code: '515671',
    country: 'India'
  });
  assert.strictEqual(res.valid, true);
  assert.deepStrictEqual(res.errors, {});
});

test('validateShopProfileUpdate rejects invalid phone, email, website, PIN, username, and year', () => {
  const res = validateShopProfileUpdate({
    business_username: 'Bad User!',
    established_year: 1850,
    locations_count: 0,
    phone: '12345',
    email: 'not-an-email',
    website: 'javascript:alert(1)',
    pin_code: '5156'
  });
  assert.strictEqual(res.valid, false);
  assert.ok(res.errors.business_username);
  assert.ok(res.errors.established_year);
  assert.ok(res.errors.locations_count);
  assert.ok(res.errors.phone);
  assert.ok(res.errors.email);
  assert.ok(res.errors.website);
  assert.ok(res.errors.pin_code);
  assert.strictEqual(isValidWebsiteUrl('ftp://example.com'), false);
});

test('validateProfileImageMeta checks MIME type, size limit, and PNG/JPEG magic bytes', () => {
  const jpegMagic = new Uint8Array([0xff, 0xd8, 0xff, 0xe0]);
  const pngMagic = new Uint8Array([0x89, 0x50, 0x4e, 0x47]);
  const svgMagic = new Uint8Array([0x3c, 0x73, 0x76, 0x67]);

  assert.strictEqual(hasValidImageMagicBytes(jpegMagic), true);
  assert.strictEqual(hasValidImageMagicBytes(pngMagic), true);
  assert.strictEqual(hasValidImageMagicBytes(svgMagic), false);

  assert.strictEqual(validateProfileImageMeta({ type: 'image/jpeg', size: 100_000 }, jpegMagic), null);
  assert.ok(validateProfileImageMeta({ type: 'image/svg+xml', size: 1000 }, svgMagic));
  assert.ok(validateProfileImageMeta({ type: 'image/jpeg', size: 1000 }, svgMagic));
  assert.ok(validateProfileImageMeta({ type: 'image/png', size: 3 * 1024 * 1024 }, pngMagic));
});
