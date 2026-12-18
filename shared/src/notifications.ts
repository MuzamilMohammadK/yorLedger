export type NotificationCategory = 'ALL' | 'UNREAD' | 'PAYMENTS' | 'BILLS' | 'STOCK' | 'SYSTEM';
export type NotificationItemCategory = Exclude<NotificationCategory, 'ALL' | 'UNREAD'>;
export type NotificationPriority = 'URGENT' | 'SUCCESS' | 'WARNING' | 'INFO' | 'NEUTRAL';
export type NotificationActionType = 'OPEN_PAYMENT' | 'OPEN_BILL' | 'OPEN_STOCK' | 'OPEN_SETTINGS';

export interface ErpNotification {
  id: string;
  source: 'INBOX' | 'DUE' | 'STOCK' | 'UPDATE';
  kind: string;
  category: NotificationItemCategory;
  priority: NotificationPriority;
  title: string;
  description: string;
  timestamp: string; // ISO string or YYYY-MM-DD
  read: boolean;
  dismissed: boolean;
  recordId?: string;
  actionType?: NotificationActionType;
  actionRoute?: string;
}

export interface RawInboxNotification {
  id: string;
  kind: string;
  event_key?: string | null;
  payload?: {
    shop_id?: string | null;
    shop_name?: string | null;
    reason?: string | null;
    bill_id?: string | null;
    payment_id?: string | null;
  } | null;
  read_at?: string | null;
  dismissed_at?: string | null;
  created_at?: string | null;
}

/**
 * Deduplicates legacy repeated shop-decision notifications (e.g. multiple SHOP_APPROVED
 * docs created before deterministic IDs were introduced) while keeping all unrelated
 * historical notifications intact.
 */
export function dedupeInboxNotifications(items: RawInboxNotification[]): RawInboxNotification[] {
  const seen = new Map<string, RawInboxNotification>();
  const out: RawInboxNotification[] = [];

  for (const item of items) {
    const shopId = item.payload?.shop_id ?? '';
    const isShopDecision =
      item.kind === 'SHOP_APPROVED' || item.kind === 'SHOP_REJECTED' || item.kind === 'SHOP_SUSPENDED';
    const dedupeKey = item.event_key || (isShopDecision && shopId ? `${item.kind}:${shopId}` : null);

    if (!dedupeKey) {
      out.push(item);
      continue;
    }

    const prev = seen.get(dedupeKey);
    if (!prev) {
      seen.set(dedupeKey, item);
      out.push(item);
    } else {
      // Merge read/dismissed state if an earlier duplicate was already acted upon
      if (item.read_at && !prev.read_at) prev.read_at = item.read_at;
      if (item.dismissed_at && !prev.dismissed_at) prev.dismissed_at = item.dismissed_at;
    }
  }
  return out;
}

export function filterNotifications(
  items: ErpNotification[],
  category: NotificationCategory
): ErpNotification[] {
  const active = items.filter(i => !i.dismissed);
  if (category === 'ALL') return active;
  if (category === 'UNREAD') return active.filter(i => !i.read);
  return active.filter(i => i.category === category);
}

function toIstDateOnly(ts: string): string {
  if (!ts) return '';
  if (/^\d{4}-\d{2}-\d{2}$/.test(ts)) return ts;
  const d = new Date(ts);
  if (Number.isNaN(d.getTime())) return ts.slice(0, 10);
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(d);
}

function prevIstDay(todayIst: string): string {
  const d = new Date(`${todayIst}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() - 1);
  return d.toISOString().slice(0, 10);
}

export function groupNotificationsByDate(
  items: ErpNotification[],
  todayIst: string
): { today: ErpNotification[]; yesterday: ErpNotification[]; earlier: ErpNotification[] } {
  const yest = prevIstDay(todayIst);
  const today: ErpNotification[] = [];
  const yesterday: ErpNotification[] = [];
  const earlier: ErpNotification[] = [];

  for (const item of items) {
    const day = toIstDateOnly(item.timestamp);
    if (day === todayIst) today.push(item);
    else if (day === yest) yesterday.push(item);
    else earlier.push(item);
  }
  return { today, yesterday, earlier };
}

export function formatRelativeTime(ts: string, nowMs = Date.now()): string {
  if (!ts) return '—';
  if (/^\d{4}-\d{2}-\d{2}$/.test(ts)) {
    const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date(nowMs));
    if (ts === today) return 'Today';
    if (ts === prevIstDay(today)) return 'Yesterday';
    return ts.split('-').reverse().join('/');
  }
  const t = new Date(ts).getTime();
  if (Number.isNaN(t)) return ts;
  const diffSec = Math.max(0, Math.floor((nowMs - t) / 1000));
  if (diffSec < 60) return 'Just now';
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr}h ago`;
  const diffDays = Math.floor(diffHr / 24);
  if (diffDays === 1) return 'Yesterday';
  if (diffDays < 7) return `${diffDays}d ago`;
  return new Intl.DateTimeFormat('en-IN', {
    timeZone: 'Asia/Kolkata',
    day: '2-digit',
    month: 'short'
  }).format(new Date(t));
}
