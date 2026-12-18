import {
  collection,
  doc,
  getDocs,
  orderBy,
  query,
  serverTimestamp,
  where,
  writeBatch
} from 'firebase/firestore';
import {
  AdminFeedbackItem,
  FeedbackCategory,
  FeedbackInternalNote,
  FeedbackPriority,
  FeedbackReply,
  FeedbackStatus
} from '@yorbalance/shared';
import { auth, db } from './firebase';
import { INSTALLED_VERSION } from './appUpdate';
import { isAndroidApp, isDesktopApp } from './platform';

const toIso = (v: any): string => {
  if (!v) return '';
  if (typeof v === 'string') return v;
  if (typeof v?.toDate === 'function') return v.toDate().toISOString();
  if (typeof v?.seconds === 'number') return new Date(v.seconds * 1000).toISOString();
  return '';
};

export function currentPlatformLabel(): 'Web' | 'Android' | 'Windows' {
  if (isAndroidApp) return 'Android';
  if (isDesktopApp) return 'Windows';
  return 'Web';
}

export async function compressFeedbackAttachment(file: File): Promise<{ dataUrl: string; name: string }> {
  const allowed = ['image/png', 'image/jpeg', 'image/webp'];
  if (!allowed.includes(file.type)) {
    throw new Error('Only PNG, JPG, or WebP screenshots are supported.');
  }
  if (file.size > 5 * 1024 * 1024) {
    throw new Error('Attachment must be 5 MB or smaller.');
  }
  const dataUrl = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Failed to read attachment'));
    reader.onload = () => {
      const img = new Image();
      img.onerror = () => reject(new Error('Invalid image file'));
      img.onload = () => {
        const maxDim = 960;
        const scale = Math.min(1, maxDim / Math.max(img.width || 1, img.height || 1));
        const w = Math.max(1, Math.round((img.width || maxDim) * scale));
        const h = Math.max(1, Math.round((img.height || maxDim) * scale));
        const canvas = document.createElement('canvas');
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext('2d');
        if (!ctx) return reject(new Error('Canvas unavailable'));
        ctx.drawImage(img, 0, 0, w, h);
        resolve(canvas.toDataURL('image/jpeg', 0.78));
      };
      img.src = String(reader.result);
    };
    reader.readAsDataURL(file);
  });
  if (dataUrl.length > 420000) {
    throw new Error('Compressed screenshot is still too large. Please crop or use a smaller image.');
  }
  return { dataUrl, name: file.name };
}

export function mapFeedbackDoc(id: string, x: Record<string, any>): AdminFeedbackItem {
  const rawStatus = String(x.status ?? 'SUBMITTED');
  const status: FeedbackStatus =
    rawStatus === 'NEW' ? 'SUBMITTED' : rawStatus === 'DONE' ? 'RESOLVED' : (rawStatus as FeedbackStatus);
  return {
    id,
    uid: String(x.uid ?? ''),
    user_email: String(x.user_email ?? x.email ?? ''),
    shop_id: x.shop_id ?? null,
    shop_name: x.shop_name ?? null,
    email: String(x.user_email ?? x.email ?? ''),
    category: String(x.category ?? 'GENERAL'),
    subject: String(x.subject ?? x.category ?? 'Feedback'),
    message: String(x.description ?? x.message ?? ''),
    description: String(x.description ?? x.message ?? ''),
    priority: (x.priority ?? 'MEDIUM') as FeedbackPriority,
    status,
    app_version: x.app_version ? String(x.app_version) : undefined,
    platform: x.platform ? String(x.platform) : undefined,
    assigned_admin: x.assigned_admin ?? null,
    admin_response: x.admin_response ?? null,
    attachment_data_url: x.attachment_data_url ?? null,
    attachment_name: x.attachment_name ?? null,
    created_at: toIso(x.created_at),
    updated_at: toIso(x.updated_at) || undefined,
    resolved_at: toIso(x.resolved_at) || null
  };
}

export async function submitFeedback(input: {
  shopId: string;
  shopName: string;
  category: FeedbackCategory;
  subject: string;
  description: string;
  priority: FeedbackPriority;
  attachment?: { dataUrl: string; name: string } | null;
}): Promise<string> {
  const u = auth.currentUser;
  if (!u) throw new Error('You must be signed in to submit feedback.');
  const subject = input.subject.trim();
  const description = input.description.trim();
  if (!subject) throw new Error('Subject is required.');
  if (!description) throw new Error('Detailed description is required.');

  const fbRef = doc(collection(db, 'feedback'));
  const batch = writeBatch(db);
  batch.set(fbRef, {
    uid: u.uid,
    user_email: u.email ?? '',
    shop_id: input.shopId,
    shop_name: input.shopName,
    category: input.category,
    subject,
    description,
    message: description,
    priority: input.priority,
    status: 'SUBMITTED',
    app_version: INSTALLED_VERSION,
    platform: currentPlatformLabel(),
    attachment_data_url: input.attachment?.dataUrl ?? null,
    attachment_name: input.attachment?.name ?? null,
    assigned_admin: null,
    admin_response: null,
    created_at: serverTimestamp(),
    updated_at: serverTimestamp(),
    resolved_at: null
  });

  // Notify admins without duplicates
  batch.set(doc(db, 'adminNotifications', `fb_${fbRef.id}_SUBMITTED`), {
    kind: 'FEEDBACK_SUBMITTED',
    shop_id: input.shopId,
    shop_name: input.shopName,
    owner_uid: u.uid,
    read_at: null,
    created_at: serverTimestamp()
  });

  await batch.commit();
  return fbRef.id;
}

export async function listMyFeedback(): Promise<AdminFeedbackItem[]> {
  const u = auth.currentUser;
  if (!u) return [];
  const snap = await getDocs(query(collection(db, 'feedback'), where('uid', '==', u.uid)));
  return snap.docs
    .map(d => mapFeedbackDoc(d.id, d.data()))
    .sort((a, b) => b.created_at.localeCompare(a.created_at));
}

export async function listFeedbackReplies(feedbackId: string): Promise<FeedbackReply[]> {
  const snap = await getDocs(query(collection(db, 'feedback', feedbackId, 'replies'), orderBy('created_at', 'asc')));
  return snap.docs.map(d => {
    const x = d.data();
    return {
      id: d.id,
      author_uid: String(x.author_uid ?? ''),
      author_email: String(x.author_email ?? ''),
      author_role: x.author_role === 'ADMIN' ? 'ADMIN' : 'OWNER',
      message: String(x.message ?? ''),
      created_at: toIso(x.created_at)
    };
  });
}

export async function addFeedbackReply(feedbackId: string, message: string, role: 'OWNER' | 'ADMIN') {
  const u = auth.currentUser;
  if (!u) throw new Error('Not signed in');
  const clean = message.trim();
  if (!clean) throw new Error('Reply message cannot be empty.');
  const batch = writeBatch(db);
  batch.set(doc(collection(db, 'feedback', feedbackId, 'replies')), {
    author_uid: u.uid,
    author_email: u.email ?? '',
    author_role: role,
    message: clean,
    created_at: serverTimestamp()
  });
  batch.update(doc(db, 'feedback', feedbackId), {
    updated_at: serverTimestamp()
  });
  await batch.commit();
}

export async function listFeedbackInternalNotes(feedbackId: string): Promise<FeedbackInternalNote[]> {
  const snap = await getDocs(query(collection(db, 'feedback', feedbackId, 'internalNotes'), orderBy('created_at', 'asc')));
  return snap.docs.map(d => {
    const x = d.data();
    return {
      id: d.id,
      author_uid: String(x.author_uid ?? ''),
      author_email: String(x.author_email ?? ''),
      note: String(x.note ?? ''),
      created_at: toIso(x.created_at)
    };
  });
}

export async function addFeedbackInternalNote(feedbackId: string, note: string) {
  const u = auth.currentUser;
  if (!u) throw new Error('Not signed in');
  const clean = note.trim();
  if (!clean) throw new Error('Internal note cannot be empty.');
  const batch = writeBatch(db);
  batch.set(doc(collection(db, 'feedback', feedbackId, 'internalNotes')), {
    author_uid: u.uid,
    author_email: u.email ?? '',
    note: clean,
    created_at: serverTimestamp()
  });
  await batch.commit();
}
