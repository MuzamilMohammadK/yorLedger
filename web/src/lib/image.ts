import { getDownloadURL, ref as storageRef, uploadBytes } from 'firebase/storage';
import { validateProfileImageMeta } from '@yorbalance/shared';
import { storage } from './firebase';

// Compress a photo on the device before storing it (Firestore documents are capped at 1 MiB).

export const MAX_DOC_INPUT_BYTES = 15 * 1024 * 1024;   // reject anything bigger than a normal phone photo
const TARGET_DATA_URL_CHARS = 650_000;                   // ~480 KB of JPEG once base64 encoded

export function isJpeg(file: File): boolean {
  return file.type === 'image/jpeg' || /\.jpe?g$/i.test(file.name);
}

/** Resize (long side ≤ 1800 px) and lower JPEG quality until it fits. */
export async function compressJpeg(file: Blob): Promise<string> {
  const bmp = await createImageBitmap(file);
  let maxSide = 1800;
  for (let attempt = 0; attempt < 6; attempt++) {
    const scale = Math.min(1, maxSide / Math.max(bmp.width, bmp.height));
    const c = document.createElement('canvas');
    c.width = Math.round(bmp.width * scale);
    c.height = Math.round(bmp.height * scale);
    const ctx = c.getContext('2d')!;
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, c.width, c.height);
    ctx.drawImage(bmp, 0, 0, c.width, c.height);
    for (const q of [0.85, 0.75, 0.65, 0.55]) {
      const url = c.toDataURL('image/jpeg', q);
      if (url.length <= TARGET_DATA_URL_CHARS) return url;
    }
    maxSide = Math.round(maxSide * 0.75);
  }
  throw new Error('This photo is too large even after compressing. Please take a smaller photo.');
}

/** Small square-ish logo for bills (≤ 256 px, ~60 KB as data URL). */
export async function compressLogo(file: Blob): Promise<string> {
  const bmp = await createImageBitmap(file);
  const scale = Math.min(1, 256 / Math.max(bmp.width, bmp.height));
  const c = document.createElement('canvas');
  c.width = Math.round(bmp.width * scale);
  c.height = Math.round(bmp.height * scale);
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, c.width, c.height);
  ctx.drawImage(bmp, 0, 0, c.width, c.height);
  for (const q of [0.9, 0.8, 0.7, 0.6]) {
    const url = c.toDataURL('image/jpeg', q);
    if (url.length <= 80_000) return url;
  }
  throw new Error('Logo is too large. Please choose a smaller image.');
}

export async function readImageMagicBytes(file: Blob): Promise<Uint8Array> {
  const buf = await file.slice(0, 8).arrayBuffer();
  return new Uint8Array(buf);
}

export async function compressProfilePhoto(file: Blob, maxSide = 1200, maxChars = 220_000): Promise<string> {
  const bmp = await createImageBitmap(file);
  const scale = Math.min(1, maxSide / Math.max(bmp.width, bmp.height));
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.round(bmp.width * scale));
  c.height = Math.max(1, Math.round(bmp.height * scale));
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, c.width, c.height);
  ctx.drawImage(bmp, 0, 0, c.width, c.height);
  for (const q of [0.85, 0.75, 0.65, 0.55]) {
    const url = c.toDataURL('image/jpeg', q);
    if (url.length <= maxChars) return url;
  }
  throw new Error('Image is too large even after compressing. Please choose a smaller photo.');
}

/**
 * Validates MIME type, size, and magic bytes, then uploads to a shop-scoped Firebase Storage path
 * (`shops/{shopId}/profile/...` or `shops/{shopId}/gallery/...`) with compressed JPEG fallback
 * when Storage is unavailable (e.g. offline/emulator without Storage).
 */
export async function uploadShopProfileImage(
  shopId: string,
  file: File,
  folder: 'profile' | 'gallery',
  kind: 'logo' | 'cover' | 'gallery'
): Promise<string> {
  const magic = await readImageMagicBytes(file);
  const err = validateProfileImageMeta(file, magic);
  if (err) throw new Error(err);

  const dataUrl = kind === 'logo' ? await compressLogo(file) : await compressProfilePhoto(file);
  try {
    const res = await fetch(dataUrl);
    const blob = await res.blob();
    const safeName = `${kind}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}.jpg`;
    const objRef = storageRef(storage, `shops/${shopId}/${folder}/${safeName}`);
    await uploadBytes(objRef, blob, { contentType: 'image/jpeg' });
    return await getDownloadURL(objRef);
  } catch {
    return dataUrl;
  }
}
