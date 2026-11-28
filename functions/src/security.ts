/**
 * Shared server-side security helpers for Cloud Functions:
 * - Strict CORS origin allowlist
 * - Image magic-byte validation (PNG/JPEG only; blocks SVG XSS)
 * - Schema/type/length sanitization for settings & IDs
 * - Bounded in-memory rate limiter
 */

export const ALLOWED_CORS_ORIGINS: (string | RegExp)[] = [
  'https://yorledger-fbb71.web.app',
  'https://yorledger-fbb71.firebaseapp.com',
  ...(process.env.FUNCTIONS_EMULATOR === 'true'
    ? ['http://localhost:5173', 'http://127.0.0.1:5173']
    : [])
];

export const ALLOWED_RASTER_MIME = new Set(['image/png', 'image/jpeg', 'image/jpg']);

const PNG_MAGIC = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

/**
 * Validates that a decoded image buffer matches PNG or JPEG magic bytes
 * and matches the declared MIME type. Blocks SVG and spoofed files.
 */
export function validateImageMagicBytes(
  buf: Buffer,
  declaredMime: string
): { valid: true; normalizedMime: 'image/png' | 'image/jpeg'; ext: 'png' | 'jpg' } | { valid: false; error: string } {
  const mime = declaredMime.trim().toLowerCase();
  if (!ALLOWED_RASTER_MIME.has(mime)) {
    return { valid: false, error: 'Allowed formats: PNG, JPG' };
  }
  if (buf.byteLength < 8) {
    return { valid: false, error: 'Invalid or empty image file' };
  }

  const isPng = buf.subarray(0, 8).equals(PNG_MAGIC);
  const isJpeg = buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff;

  if (mime === 'image/png') {
    if (!isPng) return { valid: false, error: 'File contents do not match PNG signature' };
    return { valid: true, normalizedMime: 'image/png', ext: 'png' };
  }

  if (!isJpeg) return { valid: false, error: 'File contents do not match JPEG signature' };
  return { valid: true, normalizedMime: 'image/jpeg', ext: 'jpg' };
}

const DOC_ID_RE = /^[a-zA-Z0-9_-]{1,128}$/;

export function isValidDocId(id: unknown): id is string {
  return typeof id === 'string' && DOC_ID_RE.test(id);
}

const VALID_WM_SIZES = new Set(['SMALL', 'MEDIUM', 'LARGE']);
const VALID_WM_POSITIONS = new Set(['CENTER', 'DIAGONAL', 'BOTTOM_RIGHT']);
const VALID_QR_EXPIRY = new Set([0, 7, 30, 90, 365]);

function clampStr(v: unknown, maxLen: number): string | null {
  if (v === null || v === undefined) return null;
  if (typeof v !== 'string') return null;
  return v.trim().slice(0, maxLen);
}

/**
 * Validates and sanitizes PUT /settings/invoice-design payloads.
 * Drops unknown keys and enforces types, enums, and string length limits.
 */
export function sanitizeInvoiceDesignPatch(body: Record<string, unknown>): Record<string, unknown> {
  const patch: Record<string, unknown> = {};

  const boolKeys = [
    'watermark_enabled',
    'signature_enabled',
    'qr_enabled',
    'show_returns_on_pdf',
    'show_payments_on_pdf',
    'show_logo',
    'show_gstin',
    'show_tax_breakdown'
  ] as const;

  for (const k of boolKeys) {
    if (k in body && typeof body[k] === 'boolean') {
      patch[k] = body[k];
    }
  }

  if (typeof body.watermark_opacity === 'number' && Number.isFinite(body.watermark_opacity)) {
    patch.watermark_opacity = Math.min(0.3, Math.max(0.05, body.watermark_opacity));
  }
  if (typeof body.watermark_size === 'string' && VALID_WM_SIZES.has(body.watermark_size)) {
    patch.watermark_size = body.watermark_size;
  }
  if (typeof body.watermark_position === 'string' && VALID_WM_POSITIONS.has(body.watermark_position)) {
    patch.watermark_position = body.watermark_position;
  }
  if ('signature_name' in body) {
    patch.signature_name = clampStr(body.signature_name, 100);
  }
  if ('signature_designation' in body) {
    patch.signature_designation = clampStr(body.signature_designation, 100);
  }
  if ('qr_expiry_days' in body) {
    if (body.qr_expiry_days === null) {
      patch.qr_expiry_days = null;
    } else if (typeof body.qr_expiry_days === 'number' && Number.isInteger(body.qr_expiry_days)) {
      patch.qr_expiry_days = VALID_QR_EXPIRY.has(body.qr_expiry_days)
        ? body.qr_expiry_days
        : Math.min(3650, Math.max(1, body.qr_expiry_days));
    }
  }
  if ('invoice_footer' in body) {
    patch.invoice_footer = clampStr(body.invoice_footer, 500);
  }
  if ('terms_and_conditions' in body) {
    patch.terms_and_conditions = clampStr(body.terms_and_conditions, 2000);
  }

  return patch;
}

/**
 * Bounded per-instance IP rate limiter with expired-entry eviction.
 */
export class BoundedRateLimiter {
  private hits = new Map<string, { count: number; resetAt: number }>();

  constructor(private readonly maxEntries = 5000) {}

  allow(ip: string, limit = 60, windowMs = 60_000, now = Date.now()): boolean {
    const cur = this.hits.get(ip);
    if (!cur || now > cur.resetAt) {
      if (this.hits.size >= this.maxEntries) {
        for (const [k, v] of this.hits) {
          if (now > v.resetAt) this.hits.delete(k);
          if (this.hits.size < this.maxEntries) break;
        }
        if (this.hits.size >= this.maxEntries) {
          const oldestKey = this.hits.keys().next().value;
          if (oldestKey !== undefined) this.hits.delete(oldestKey);
        }
      }
      this.hits.set(ip, { count: 1, resetAt: now + windowMs });
      return true;
    }
    if (cur.count >= limit) return false;
    cur.count += 1;
    return true;
  }

  get size(): number {
    return this.hits.size;
  }
}

export function safeHttpError(err: unknown, fallback = 'Internal server error'): { status: number; message: string } {
  const e = err as { status?: unknown; message?: unknown } | null;
  const status = typeof e?.status === 'number' && e.status >= 400 && e.status < 600 ? e.status : 500;
  if (status >= 500) {
    return { status, message: fallback };
  }
  const msg = typeof e?.message === 'string' && e.message.trim() ? e.message : 'Request failed';
  return { status, message: msg };
}
