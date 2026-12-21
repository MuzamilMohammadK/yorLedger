import * as crypto from 'node:crypto';
import { FieldValue } from 'firebase-admin/firestore';
import { getAuth } from 'firebase-admin/auth';
import { getStorage } from 'firebase-admin/storage';
import { onRequest } from 'firebase-functions/v2/https';
import { db } from './auth';

function getIndianFinancialYear(dateIso: string): string {
  const m = /^(\d{4})-(\d{2})/.exec(dateIso || '');
  const now = new Date();
  const y = m ? Number(m[1]) : now.getFullYear();
  const mo = m ? Number(m[2]) : now.getMonth() + 1;
  const startYear = mo >= 4 ? y : y - 1;
  const endShort = String((startYear + 1) % 100).padStart(2, '0');
  return `${startYear}-${endShort}`;
}

function getReturnSeriesPrefix(kind: string): 'SR' | 'PR' | 'JW' {
  if (kind === 'PURCHASE') return 'PR';
  if (kind === 'JOB_WORK') return 'JW';
  return 'SR';
}

function formatReturnNo(prefix: 'SR' | 'PR' | 'JW', fy: string, seq: number): string {
  return `${prefix}/${fy}/${String(Math.max(1, seq)).padStart(4, '0')}`;
}

function backfillReturnNumbers(
  returns: Array<{ id: string; return_date: string; created_at?: string; kind: string; return_no?: string | null }>
): Array<{ id: string; return_no: string }> {
  const maxSeqByBucket = new Map<string, number>();
  for (const r of returns) {
    if (!r.return_no) continue;
    const m = /^(SR|PR|JW)\/(\d{4}-\d{2})\/(\d+)$/.exec(r.return_no);
    if (m) {
      const bucket = `${m[1]}_${m[2]}`;
      maxSeqByBucket.set(bucket, Math.max(maxSeqByBucket.get(bucket) ?? 0, Number(m[3])));
    }
  }
  const sorted = [...returns].sort((a, b) =>
    (a.return_date || '').localeCompare(b.return_date || '') ||
    (a.created_at || '').localeCompare(b.created_at || '') ||
    a.id.localeCompare(b.id)
  );
  const updates: Array<{ id: string; return_no: string }> = [];
  for (const r of sorted) {
    if (r.return_no) continue;
    const prefix = getReturnSeriesPrefix(r.kind);
    const fy = getIndianFinancialYear(r.return_date);
    const bucket = `${prefix}_${fy}`;
    const nextSeq = (maxSeqByBucket.get(bucket) ?? 0) + 1;
    maxSeqByBucket.set(bucket, nextSeq);
    updates.push({ id: r.id, return_no: formatReturnNo(prefix, fy, nextSeq) });
  }
  return updates;
}
import {
  ALLOWED_CORS_ORIGINS,
  BoundedRateLimiter,
  isValidDocId,
  safeHttpError,
  sanitizeInvoiceDesignPatch,
  validateImageMagicBytes
} from './security';

const SIG_MAX_BYTES = 1 * 1024 * 1024; // 1 MB
const publicViewLimiter = new BoundedRateLimiter(5000);

function sha256Hex(token: string): string {
  return crypto.createHash('sha256').update(token).digest('hex');
}

async function verifyOwner(req: { headers: { authorization?: string } }): Promise<{ uid: string; shopId: string }> {
  const authHeader = req.headers.authorization ?? '';
  const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
  if (!token) throw Object.assign(new Error('Authentication required'), { status: 401 });

  const decoded = await getAuth().verifyIdToken(token);
  const userSnap = await db.doc(`users/${decoded.uid}`).get();
  if (!userSnap.exists) throw Object.assign(new Error('Shop user record not found'), { status: 403 });

  const u = userSnap.data()!;
  if (u.role !== 'OWNER' || !u.shop_id) {
    throw Object.assign(new Error('Only the shop owner can perform this action'), { status: 403 });
  }
  const shopId = String(u.shop_id);
  const shopSnap = await db.doc(`shops/${shopId}`).get();
  if (!shopSnap.exists || shopSnap.data()?.owner_uid !== decoded.uid) {
    throw Object.assign(new Error('Shop ownership verification failed'), { status: 403 });
  }
  return { uid: decoded.uid, shopId };
}

/** GET/PUT /settings/invoice-design */
export const settingsInvoiceDesign = onRequest({ cors: ALLOWED_CORS_ORIGINS }, async (req, res) => {
  try {
    const { shopId } = await verifyOwner(req);
    const invRef = db.doc(`shops/${shopId}/settings/invoice`);

    if (req.method === 'GET') {
      const snap = await invRef.get();
      res.status(200).json({ invoice_settings: snap.exists ? snap.data() : {} });
      return;
    }

    if (req.method === 'PUT') {
      const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
      const patch: Record<string, unknown> = {
        ...sanitizeInvoiceDesignPatch(body),
        updated_at: FieldValue.serverTimestamp()
      };
      await invRef.set(patch, { merge: true });
      const updated = await invRef.get();
      res.status(200).json({ invoice_settings: updated.data() ?? {} });
      return;
    }

    res.status(405).json({ error: 'Method not allowed' });
  } catch (err: unknown) {
    console.error('settingsInvoiceDesign error:', err);
    const { status, message } = safeHttpError(err);
    res.status(status).json({ error: message });
  }
});

/** POST/DELETE /settings/signature */
export const settingsSignature = onRequest({ cors: ALLOWED_CORS_ORIGINS }, async (req, res) => {
  try {
    const { shopId } = await verifyOwner(req);
    const invRef = db.doc(`shops/${shopId}/settings/invoice`);

    if (req.method === 'POST') {
      const { data_url, content_type, file_name } = (req.body ?? {}) as {
        data_url?: string;
        content_type?: string;
        file_name?: string;
      };
      if (!data_url || !content_type) {
        res.status(400).json({ error: 'Allowed formats: PNG, JPG' });
        return;
      }
      const b64 = data_url.includes(',') ? data_url.split(',')[1] : data_url;
      const buf = Buffer.from(b64, 'base64');
      if (buf.byteLength === 0 || buf.byteLength > SIG_MAX_BYTES) {
        res.status(400).json({ error: 'Signature image must be <= 1 MB' });
        return;
      }
      const check = validateImageMagicBytes(buf, content_type);
      if (!check.valid) {
        res.status(400).json({ error: check.error });
        return;
      }

      const safeName = (file_name ?? `signature.${check.ext}`).replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 80);
      const objectPath = `shops/${shopId}/signature/${Date.now()}_${safeName}`;
      const bucket = getStorage().bucket();
      await bucket.file(objectPath).save(buf, {
        contentType: check.normalizedMime,
        metadata: { cacheControl: 'private, max-age=3600' }
      });
      const [signedUrl] = await bucket.file(objectPath).getSignedUrl({
        action: 'read',
        expires: Date.now() + 7 * 24 * 60 * 60 * 1000
      });

      await invRef.set(
        {
          signature_url: signedUrl,
          signature_storage_path: objectPath,
          updated_at: FieldValue.serverTimestamp()
        },
        { merge: true }
      );
      res.status(200).json({ signature_url: signedUrl });
      return;
    }

    if (req.method === 'DELETE') {
      await invRef.set(
        {
          signature_enabled: false,
          signature_url: null,
          signature_data_url: null,
          signature_storage_path: null,
          updated_at: FieldValue.serverTimestamp()
        },
        { merge: true }
      );
      res.status(200).json({ ok: true });
      return;
    }

    res.status(405).json({ error: 'Method not allowed' });
  } catch (err: unknown) {
    console.error('settingsSignature error:', err);
    const { status, message } = safeHttpError(err);
    res.status(status).json({ error: message });
  }
});

/**
 * Authenticated owner endpoint for invoice links & pdf-data:
 * - POST { action: 'ensure' | 'regenerate' | 'disable', bill_id }
 * - GET ?bill_id=... (returns pdf-data for the bill)
 */
export const billLinkManage = onRequest({ cors: ALLOWED_CORS_ORIGINS }, async (req, res) => {
  try {
    const { shopId } = await verifyOwner(req);

    if (req.method === 'GET') {
      const billId = String(req.query.bill_id ?? '').trim();
      if (!isValidDocId(billId)) {
        res.status(400).json({ error: 'Valid bill_id is required' });
        return;
      }
      const data = await loadSingleBillPdfData(shopId, billId);
      if (!data) {
        res.status(404).json({ error: 'Invoice not found' });
        return;
      }
      res.status(200).json(data);
      return;
    }

    if (req.method !== 'POST') {
      res.status(405).json({ error: 'Method not allowed' });
      return;
    }

    const { action, bill_id } = (req.body ?? {}) as {
      action?: string;
      bill_id?: string;
    };
    if (!action || !['ensure', 'regenerate', 'disable'].includes(action)) {
      res.status(400).json({ error: 'Valid action (ensure, regenerate, disable) is required' });
      return;
    }
    if (!isValidDocId(bill_id)) {
      res.status(400).json({ error: 'Valid bill_id is required' });
      return;
    }

    const billSnap = await db.doc(`shops/${shopId}/bills/${bill_id}`).get();
    if (!billSnap.exists || billSnap.data()?.deleted_at) {
      res.status(404).json({ error: 'Invoice not found' });
      return;
    }

    const existingSnap = await db
      .collection('invoice_links')
      .where('shop_id', '==', shopId)
      .where('bill_id', '==', bill_id)
      .where('status', '==', 'ACTIVE')
      .get();

    if (action === 'disable') {
      const batch = db.batch();
      existingSnap.docs.forEach(d => {
        batch.update(d.ref, { status: 'DISABLED', updated_at: FieldValue.serverTimestamp() });
      });
      await batch.commit();
      res.status(200).json({ status: 'DISABLED' });
      return;
    }

    // Revoke previous active links if regenerating
    if (action === 'regenerate' && !existingSnap.empty) {
      const batch = db.batch();
      existingSnap.docs.forEach(d => {
        batch.update(d.ref, { status: 'DISABLED', updated_at: FieldValue.serverTimestamp() });
      });
      await batch.commit();
    }

    const invSnap = await db.doc(`shops/${shopId}/settings/invoice`).get();
    const expiryDays = invSnap.data()?.qr_expiry_days;
    const expiresAt = typeof expiryDays === 'number' && expiryDays > 0
      ? new Date(Date.now() + expiryDays * 86_400_000).toISOString()
      : null;

    const rawToken = crypto.randomBytes(16).toString('base64url');
    const tokenHash = sha256Hex(rawToken);
    const linkRef = db.collection('invoice_links').doc();
    await linkRef.set({
      id: linkRef.id,
      shop_id: shopId,
      bill_id,
      token_hash: tokenHash,
      status: 'ACTIVE',
      expires_at: expiresAt,
      open_count: 0,
      first_opened_at: null,
      created_at: new Date().toISOString()
    });

    res.status(200).json({
      id: linkRef.id,
      token: rawToken,
      status: 'ACTIVE',
      expires_at: expiresAt
    });
  } catch (err: unknown) {
    console.error('billLinkManage error:', err);
    const { status, message } = safeHttpError(err);
    res.status(status).json({ error: message });
  }
});

/**
 * Public unauthenticated endpoint: GET /i/:token (or ?token=...)
 * Rate limited, noindex, no directory listing, returns only the single invoice's PDF data.
 */
export const publicInvoiceView = onRequest({ cors: ALLOWED_CORS_ORIGINS }, async (req, res) => {
  res.setHeader('X-Robots-Tag', 'noindex, nofollow, noarchive');
  res.setHeader('Cache-Control', 'no-store');

  if (req.method !== 'GET') {
    res.status(405).json({ error: 'Method not allowed' });
    return;
  }

  const ip = String(req.ip ?? req.headers['x-forwarded-for'] ?? 'unknown').split(',')[0].trim();
  if (!publicViewLimiter.allow(ip)) {
    res.status(429).json({ error: 'Too many requests. Please try again in a minute.' });
    return;
  }

  const pathParts = (req.path || '').split('/').filter(Boolean);
  const rawToken = String(req.query.token ?? (pathParts.length > 0 ? pathParts[pathParts.length - 1] : '')).trim();
  if (!rawToken || rawToken.length < 16) {
    res.status(404).json({ error: 'Invalid invoice link' });
    return;
  }

  try {
    const tokenHash = sha256Hex(rawToken);
    const linkSnap = await db
      .collection('invoice_links')
      .where('token_hash', '==', tokenHash)
      .limit(1)
      .get();

    if (linkSnap.empty) {
      res.status(404).json({ error: 'Invoice link not found', status: 'NOT_FOUND' });
      return;
    }

    const linkDoc = linkSnap.docs[0];
    const link = linkDoc.data();

    if (link.status === 'DISABLED') {
      res.status(410).json({ error: 'This invoice link has been disabled by the shop owner.', status: 'DISABLED' });
      return;
    }

    if (link.status === 'EXPIRED' || (link.expires_at && new Date(link.expires_at).getTime() < Date.now())) {
      if (link.status !== 'EXPIRED') {
        await linkDoc.ref.update({ status: 'EXPIRED' });
      }
      res.status(410).json({ error: 'This invoice link has expired.', status: 'EXPIRED' });
      return;
    }

    const data = await loadSingleBillPdfData(String(link.shop_id), String(link.bill_id));
    if (!data) {
      res.status(404).json({ error: 'Invoice not found', status: 'NOT_FOUND' });
      return;
    }

    await linkDoc.ref.update({
      open_count: FieldValue.increment(1),
      ...(link.first_opened_at ? {} : { first_opened_at: new Date().toISOString() })
    });

    res.status(200).json(data);
  } catch (err: unknown) {
    console.error('publicInvoiceView error:', err);
    res.status(500).json({ error: 'Failed to load invoice' });
  }
});

/** Owner endpoint to back-fill sequential return_no for existing returns in date order. */
export const backfillShopReturns = onRequest({ cors: ALLOWED_CORS_ORIGINS }, async (req, res) => {
  try {
    if (req.method !== 'POST') {
      res.status(405).json({ error: 'Method not allowed' });
      return;
    }
    const { shopId } = await verifyOwner(req);
    const [retSnap, billSnap] = await Promise.all([
      db.collection(`shops/${shopId}/returns`).get(),
      db.collection(`shops/${shopId}/bills`).get()
    ]);
    const billKinds = new Map<string, string>();
    billSnap.docs.forEach(d => billKinds.set(d.id, String(d.data().kind ?? 'SALE')));

    const input = retSnap.docs.map(d => {
      const r = d.data();
      return {
        id: d.id,
        return_date: String(r.returned_on ?? ''),
        created_at: r.created_at?.toDate?.()?.toISOString?.() ?? '',
        kind: billKinds.get(String(r.bill_id)) ?? 'SALE',
        return_no: r.return_no ?? null
      };
    });

    const updates = backfillReturnNumbers(input);
    const batch = db.batch();
    updates.forEach(u => {
      batch.update(db.doc(`shops/${shopId}/returns/${u.id}`), { return_no: u.return_no });
    });
    if (updates.length > 0) await batch.commit();

    res.status(200).json({ updated: updates.length });
  } catch (err: unknown) {
    console.error('backfillShopReturns error:', err);
    const { status, message } = safeHttpError(err, 'Back-fill failed');
    res.status(status).json({ error: message });
  }
});

async function loadSingleBillPdfData(shopId: string, billId: string) {
  const [shopSnap, invSnap, billSnap, retSnap, paySnap] = await Promise.all([
    db.doc(`shops/${shopId}`).get(),
    db.doc(`shops/${shopId}/settings/invoice`).get(),
    db.doc(`shops/${shopId}/bills/${billId}`).get(),
    db.collection(`shops/${shopId}/returns`).where('bill_id', '==', billId).get(),
    db.collection(`shops/${shopId}/payments`).where('bill_id', '==', billId).get()
  ]);
  if (!shopSnap.exists || !billSnap.exists || billSnap.data()?.deleted_at) return null;

  const shopData = shopSnap.data()!;
  const billData = billSnap.data()!;
  const partySnap = billData.party_id ? await db.doc(`shops/${shopId}/parties/${billData.party_id}`).get() : null;
  const partyData = partySnap?.exists ? partySnap.data()! : null;

  const invData = { ...(invSnap.exists ? invSnap.data()! : {}) };
  // Short-lived signed URLs for Storage assets if storage paths exist
  const bucket = getStorage().bucket();
  for (const [pathKey, urlKey] of [
    ['signature_storage_path', 'signature_url'],
    ['watermark_storage_path', 'watermark_url']
  ] as const) {
    if (invData[pathKey]) {
      try {
        const [u] = await bucket.file(String(invData[pathKey])).getSignedUrl({
          action: 'read',
          expires: Date.now() + 15 * 60 * 1000
        });
        invData[urlKey] = u;
      } catch { /* fallback to existing URL/data_url */ }
    }
  }

  return {
    shop: {
      id: shopId,
      name: shopData.name ?? '',
      address: shopData.address ?? '',
      gstin: shopData.gstin ?? '',
      phone: shopData.phone ?? '',
      state_code: shopData.state_code ?? ''
    },
    party: partyData
      ? {
          id: partySnap!.id,
          name: partyData.name ?? billData.party_name ?? '',
          address: partyData.address ?? '',
          phone: partyData.phone ?? '',
          gstin: partyData.gstin ?? null,
          state_code: partyData.state_code ?? ''
        }
      : null,
    invoice_settings: invData,
    bill: { id: billSnap.id, ...billData },
    returns: retSnap.docs.map(d => ({ id: d.id, ...d.data() })),
    payments: paySnap.docs.map(d => ({ id: d.id, ...d.data() }))
  };
}
