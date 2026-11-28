import { FieldValue } from 'firebase-admin/firestore';
import { getAuth } from 'firebase-admin/auth';
import { getStorage } from 'firebase-admin/storage';
import { onRequest } from 'firebase-functions/v2/https';
import { db } from './auth';
import { ALLOWED_CORS_ORIGINS, safeHttpError, validateImageMagicBytes } from './security';

const MAX_BYTES = 2 * 1024 * 1024; // 2 MB

/**
 * HTTP endpoint for /settings/watermark (POST upload, PUT options, DELETE remove).
 * Verifies Firebase ID token and ensures only the shop owner can modify watermark settings.
 */
export const settingsWatermark = onRequest({ cors: ALLOWED_CORS_ORIGINS }, async (req, res) => {
  try {
    const authHeader = req.headers.authorization ?? '';
    const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
    if (!token) {
      res.status(401).json({ error: 'Authentication required' });
      return;
    }
    const decoded = await getAuth().verifyIdToken(token);
    const userSnap = await db.doc(`users/${decoded.uid}`).get();
    if (!userSnap.exists) {
      res.status(403).json({ error: 'Shop user record not found' });
      return;
    }
    const u = userSnap.data()!;
    if (u.role !== 'OWNER' || !u.shop_id) {
      res.status(403).json({ error: 'Only the shop owner can change watermark settings' });
      return;
    }
    const shopId = String(u.shop_id);
    const shopSnap = await db.doc(`shops/${shopId}`).get();
    if (!shopSnap.exists || shopSnap.data()?.owner_uid !== decoded.uid) {
      res.status(403).json({ error: 'Shop ownership verification failed' });
      return;
    }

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
      if (buf.byteLength === 0 || buf.byteLength > MAX_BYTES) {
        res.status(400).json({ error: 'Logo file must be <= 2 MB' });
        return;
      }
      const check = validateImageMagicBytes(buf, content_type);
      if (!check.valid) {
        res.status(400).json({ error: check.error });
        return;
      }

      const safeName = (file_name ?? `watermark.${check.ext}`).replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 80);
      const objectPath = `shops/${shopId}/watermark/${Date.now()}_${safeName}`;
      const bucket = getStorage().bucket();
      await bucket.file(objectPath).save(buf, {
        contentType: check.normalizedMime,
        metadata: { cacheControl: 'private, max-age=3600' }
      });
      const [signedUrl] = await bucket.file(objectPath).getSignedUrl({
        action: 'read',
        expires: Date.now() + 7 * 24 * 60 * 60 * 1000
      });

      const cur = (await invRef.get()).data() ?? {};
      const nextVersion = Number(cur.watermark_version ?? 0) + 1;
      await invRef.set(
        {
          watermark_url: signedUrl,
          watermark_storage_path: objectPath,
          watermark_version: nextVersion,
          updated_at: FieldValue.serverTimestamp()
        },
        { merge: true }
      );
      res.status(200).json({ watermark_url: signedUrl, watermark_version: nextVersion });
      return;
    }

    if (req.method === 'PUT') {
      const { watermark_enabled, watermark_opacity, watermark_size, watermark_position } = (req.body ?? {}) as {
        watermark_enabled?: boolean;
        watermark_opacity?: number;
        watermark_size?: 'SMALL' | 'MEDIUM' | 'LARGE';
        watermark_position?: 'CENTER' | 'DIAGONAL' | 'BOTTOM_RIGHT';
      };
      const patch: Record<string, unknown> = { updated_at: FieldValue.serverTimestamp() };
      if (typeof watermark_enabled === 'boolean') patch.watermark_enabled = watermark_enabled;
      if (typeof watermark_opacity === 'number' && Number.isFinite(watermark_opacity)) {
        patch.watermark_opacity = Math.min(0.3, Math.max(0.05, watermark_opacity));
      }
      if (watermark_size && ['SMALL', 'MEDIUM', 'LARGE'].includes(watermark_size)) {
        patch.watermark_size = watermark_size;
      }
      if (watermark_position && ['CENTER', 'DIAGONAL', 'BOTTOM_RIGHT'].includes(watermark_position)) {
        patch.watermark_position = watermark_position;
      }
      await invRef.set(patch, { merge: true });
      res.status(200).json({ ok: true });
      return;
    }

    if (req.method === 'DELETE') {
      await invRef.set(
        {
          watermark_enabled: false,
          watermark_url: null,
          watermark_data_url: null,
          watermark_storage_path: null,
          updated_at: FieldValue.serverTimestamp()
        },
        { merge: true }
      );
      res.status(200).json({ ok: true });
      return;
    }

    res.status(405).json({ error: 'Method not allowed' });
  } catch (e: unknown) {
    console.error('settingsWatermark error:', e);
    const { status, message } = safeHttpError(e, 'Watermark request failed');
    res.status(status).json({ error: message });
  }
});
