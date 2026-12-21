import { normalizePhone, validatePinCode } from './gst.js';
import type { UpdateShopProfilePayload } from './types.js';

export const BUSINESS_CATEGORIES = [
  'Silk & Sarees',
  'Textiles & Apparel',
  'Handloom & Weaving',
  'Wholesale & Trading',
  'Retail Store',
  'Manufacturing & Job Work',
  'Other'
] as const;

export const BUSINESS_TYPES = [
  'Sole Proprietorship',
  'Partnership',
  'LLP',
  'Private Limited',
  'HUF',
  'Other'
] as const;

export const MAX_PROFILE_IMAGE_BYTES = 2 * 1024 * 1024; // 2 MB
export const MAX_GALLERY_ITEMS = 6;

const USERNAME_RE = /^[a-z0-9_.-]{3,30}$/;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

export function isValidWebsiteUrl(raw: string): boolean {
  const s = raw.trim();
  if (!s) return true;
  if (s.length > 200) return false;
  try {
    const u = new URL(s);
    return u.protocol === 'http:' || u.protocol === 'https:';
  } catch {
    return false;
  }
}

export function hasValidImageMagicBytes(bytes: Uint8Array): boolean {
  if (bytes.length < 4) return false;
  const isPng = bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47;
  const isJpeg = bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
  return isPng || isJpeg;
}

export function validateProfileImageMeta(
  file: { type: string; size: number; name?: string },
  bytesPrefix?: Uint8Array
): string | null {
  const mime = String(file.type ?? '').toLowerCase();
  const allowedMime = mime === 'image/png' || mime === 'image/jpeg' || mime === 'image/jpg';
  if (!allowedMime) {
    return 'Only PNG and JPEG images are allowed.';
  }
  if (file.size <= 0 || file.size > MAX_PROFILE_IMAGE_BYTES) {
    return 'Image size must be 2 MB or smaller.';
  }
  if (bytesPrefix && !hasValidImageMagicBytes(bytesPrefix)) {
    return 'Invalid image file content. Upload a genuine PNG or JPEG image.';
  }
  return null;
}

export function validateShopProfileUpdate(payload: UpdateShopProfilePayload): {
  valid: boolean;
  errors: Record<string, string>;
} {
  const errors: Record<string, string> = {};
  const nowYear = new Date().getFullYear();

  if (payload.display_name !== undefined && payload.display_name !== null && payload.display_name.trim()) {
    const d = payload.display_name.trim();
    if (d.length < 2 || d.length > 120) {
      errors.display_name = 'Display name must be 2 to 120 characters.';
    }
  }

  if (payload.business_username !== undefined && payload.business_username !== null && payload.business_username.trim()) {
    const u = payload.business_username.trim().toLowerCase().replace(/^@/, '');
    if (!USERNAME_RE.test(u)) {
      errors.business_username = 'Username must be 3–30 lowercase letters, numbers, ".", "_", or "-".';
    }
  }

  if (payload.business_category !== undefined && payload.business_category !== null && payload.business_category.trim().length > 80) {
    errors.business_category = 'Business category must be 80 characters or fewer.';
  }

  if (payload.business_type !== undefined && payload.business_type !== null && payload.business_type.trim().length > 60) {
    errors.business_type = 'Business type must be 60 characters or fewer.';
  }

  if (payload.description !== undefined && payload.description !== null && payload.description.trim().length > 500) {
    errors.description = 'Description must be 500 characters or fewer.';
  }

  if (payload.established_year !== undefined && payload.established_year !== null) {
    const yr = Number(payload.established_year);
    if (!Number.isInteger(yr) || yr < 1900 || yr > nowYear) {
      errors.established_year = `Year of establishment must be between 1900 and ${nowYear}.`;
    }
  }

  if (payload.locations_count !== undefined && payload.locations_count !== null) {
    const loc = Number(payload.locations_count);
    if (!Number.isInteger(loc) || loc < 1 || loc > 500) {
      errors.locations_count = 'Number of locations must be between 1 and 500.';
    }
  }

  if (payload.owner_name !== undefined) {
    const o = payload.owner_name.trim();
    if (o.length < 2 || o.length > 100) {
      errors.owner_name = 'Owner name must be 2 to 100 characters.';
    }
  }

  if (payload.phone !== undefined) {
    if (!normalizePhone(payload.phone)) {
      errors.phone = 'Enter a valid 10-digit Indian mobile number.';
    }
  }

  if (payload.alternate_phone !== undefined && payload.alternate_phone !== null && payload.alternate_phone.trim()) {
    if (!normalizePhone(payload.alternate_phone)) {
      errors.alternate_phone = 'Enter a valid 10-digit alternate mobile number.';
    }
  }

  if (payload.email !== undefined) {
    const em = payload.email.trim().toLowerCase();
    if (!EMAIL_RE.test(em) || em.length > 120) {
      errors.email = 'Enter a valid business email address.';
    }
  }

  if (payload.website !== undefined && payload.website !== null && payload.website.trim()) {
    if (!isValidWebsiteUrl(payload.website)) {
      errors.website = 'Enter a valid http:// or https:// website URL.';
    }
  }

  if (payload.address !== undefined) {
    const addr = payload.address.trim();
    if (addr.length < 3 || addr.length > 300) {
      errors.address = 'Business address must be 3 to 300 characters.';
    }
  }

  if (payload.city !== undefined && payload.city !== null && payload.city.trim().length > 80) {
    errors.city = 'City must be 80 characters or fewer.';
  }

  if (payload.pin_code !== undefined && payload.pin_code.trim()) {
    if (!validatePinCode(payload.pin_code)) {
      errors.pin_code = 'Enter a valid 6-digit Indian PIN code.';
    }
  }

  if (payload.country !== undefined && payload.country !== null && payload.country.trim().length > 60) {
    errors.country = 'Country must be 60 characters or fewer.';
  }

  if (payload.gallery !== undefined && payload.gallery.length > MAX_GALLERY_ITEMS) {
    errors.gallery = `You can upload up to ${MAX_GALLERY_ITEMS} gallery images.`;
  }

  return { valid: Object.keys(errors).length === 0, errors };
}
