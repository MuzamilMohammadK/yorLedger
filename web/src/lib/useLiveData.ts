import { useEffect, useMemo, useState } from 'react';
import { collection, limit, onSnapshot, orderBy, query, serverTimestamp, updateDoc, doc, writeBatch } from 'firebase/firestore';
import {
  ErpNotification,
  NotificationSettings,
  RawInboxNotification,
  Transaction,
  dedupeInboxNotifications,
  formatPaiseToINR
} from '@yorbalance/shared';
import { api } from './api';
import { auth, db } from './firebase';
import { todayIST } from './data/util';
import { AppUpdateState, subscribeAppUpdate } from './appUpdate';
import { isTransientFirestoreError, reportListenerConnected, reportListenerError } from './firestoreDiagnostics';

/**
 * Run a loader now and again whenever the shop's live data changes
 * (another device added a bill, a payment synced, ...).
 */
export function useLive<T>(load: () => Promise<T>, deps: unknown[] = []) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let alive = true;
    const run = () => load().then(d => { if (alive) { setData(d); setError(null); } })
      .catch(e => { if (alive) setError(e?.message ?? 'Error'); });
    run();
    const unsub = api.onDataChange(run);
    return () => { alive = false; unsub(); };
  }, deps); // eslint-disable-line react-hooks/exhaustive-deps
  return { data, error };
}

export interface Alert {
  id: string;
  kind: 'SHOP_APPROVED' | 'SHOP_REJECTED' | 'DUE';
  read: boolean;
  reason?: string | null;
  bill?: Transaction;
}

function addDays(iso: string, days: number) {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/** Bills whose reminder window has started and still have money due. */
export function dueReminders(bills: Transaction[], rawLead: (id: string) => number | null): Transaction[] {
  const today = todayIST();
  return bills
    .filter(b => b.due_date && b.pending_paise > 0 && addDays(b.due_date, -(rawLead(b.id) ?? 0)) <= today)
    .sort((a, b) => (a.due_date! < b.due_date! ? -1 : 1));
}

interface LocalNotifState {
  readIds: string[];
  dismissedIds: string[];
}

function loadLocalNotifState(uid: string | undefined): LocalNotifState {
  if (!uid) return { readIds: [], dismissedIds: [] };
  try {
    const raw = localStorage.getItem(`yorledger_notif_state_${uid}`);
    if (!raw) return { readIds: [], dismissedIds: [] };
    const p = JSON.parse(raw);
    return {
      readIds: Array.isArray(p?.readIds) ? p.readIds : [],
      dismissedIds: Array.isArray(p?.dismissedIds) ? p.dismissedIds : []
    };
  } catch {
    return { readIds: [], dismissedIds: [] };
  }
}

function saveLocalNotifState(uid: string | undefined, st: LocalNotifState) {
  if (!uid) return;
  try {
    localStorage.setItem(`yorledger_notif_state_${uid}`, JSON.stringify({
      readIds: st.readIds.slice(-200),
      dismissedIds: st.dismissedIds.slice(-200)
    }));
  } catch {
    // ignore storage quota errors
  }
}

function toIsoSafe(v: any): string {
  if (!v) return '';
  if (typeof v === 'string') return v;
  if (typeof v?.toDate === 'function') return v.toDate().toISOString();
  if (typeof v?.seconds === 'number') return new Date(v.seconds * 1000).toISOString();
  return '';
}

/** Unified ERP notification feed: Firestore inbox + due/overdue bills + stock alerts + app updates. */
export function useAlerts(approved: boolean) {
  const uid = auth.currentUser?.uid;
  const [inboxRaw, setInboxRaw] = useState<RawInboxNotification[]>([]);
  const [inboxLoading, setInboxLoading] = useState(true);
  const [inboxError, setInboxError] = useState<string | null>(null);
  const [localState, setLocalState] = useState<LocalNotifState>(() => loadLocalNotifState(uid));
  const [appUpdate, setAppUpdate] = useState<AppUpdateState | null>(null);

  useEffect(() => {
    setLocalState(loadLocalNotifState(uid));
  }, [uid]);

  useEffect(() => subscribeAppUpdate(setAppUpdate), []);

  useEffect(() => {
    if (!uid) {
      setInboxRaw([]);
      setInboxLoading(false);
      return;
    }
    setInboxLoading(true);
    setInboxError(null);
    return onSnapshot(
      query(collection(db, 'users', uid, 'notifications'), orderBy('created_at', 'desc'), limit(30)),
      snap => {
        reportListenerConnected();
        const docs: RawInboxNotification[] = snap.docs.map(d => {
          const data = d.data();
          return {
            id: d.id,
            kind: String(data.kind ?? ''),
            event_key: data.event_key ?? null,
            payload: data.payload ?? null,
            read_at: toIsoSafe(data.read_at) || null,
            dismissed_at: toIsoSafe(data.dismissed_at) || null,
            created_at: toIsoSafe(data.created_at) || null
          };
        });
        setInboxRaw(dedupeInboxNotifications(docs));
        setInboxLoading(false);
        setInboxError(null);
      },
      err => {
        reportListenerError(err, 'userNotifications');
        if (!isTransientFirestoreError(err)) {
          setInboxError(err?.message ?? 'Could not load notifications');
        }
        setInboxLoading(false);
      }
    );
  }, [uid]);

  const { data: liveBundle, error: liveError } = useLive(async () => {
    if (!approved) return { dues: [] as Transaction[], stock: [] as any[], settings: null as NotificationSettings | null };
    const [settingsData, dues, stock] = await Promise.all([
      api.getShopSettings().catch(() => null),
      api.getRemindersDue().catch(() => []),
      api.getStockTally().catch(() => [])
    ]);
    return {
      dues,
      stock,
      settings: settingsData?.notification_settings ?? null
    };
  }, [approved]);

  const notifications = useMemo<ErpNotification[]>(() => {
    const readSet = new Set(localState.readIds);
    const dismissedSet = new Set(localState.dismissedIds);
    const today = todayIST();
    const nSet = liveBundle?.settings;
    const inAppOn = nSet?.in_app_notifications ?? true;
    const duesOn = inAppOn && (nSet?.due_reminders ?? true) && (nSet?.overdue_alerts ?? true);
    const stockOn = inAppOn && (nSet?.stock_alerts ?? true);
    const updateOn = inAppOn && (nSet?.app_update_alerts ?? true);
    const jobOn = inAppOn && (nSet?.job_work_alerts ?? true);

    const out: ErpNotification[] = [];

    // 1. Firestore inbox notifications (always keep shop approval / rejection / security)
    for (const d of inboxRaw) {
      if (d.dismissed_at) continue;
      const isApproved = d.kind === 'SHOP_APPROVED';
      const isRejected = d.kind === 'SHOP_REJECTED';
      const isSuspended = d.kind === 'SHOP_SUSPENDED';
      const isFeedback = d.kind === 'FEEDBACK_UPDATED';
      out.push({
        id: d.id,
        source: 'INBOX',
        kind: d.kind,
        category: 'SYSTEM',
        priority: isApproved ? 'SUCCESS' : isRejected || isSuspended ? 'URGENT' : 'INFO',
        title: isApproved
          ? 'Shop Approved'
          : isRejected
            ? 'Shop Verification Rejected'
            : isSuspended
              ? 'Shop Suspended'
              : isFeedback
                ? 'Feedback Update'
                : 'System Notice',
        description: isApproved
          ? 'Your shop is approved. You can start billing.'
          : d.payload?.reason
            ? String(d.payload.reason)
            : 'Check your shop status in Settings.',
        timestamp: d.created_at || today,
        read: Boolean(d.read_at),
        dismissed: false,
        recordId: d.payload?.shop_id ?? undefined,
        actionType: 'OPEN_SETTINGS',
        actionRoute: isFeedback ? '/settings?section=feedback' : '/settings'
      });
    }

    // 2. Due & overdue bills
    if (duesOn) {
      for (const b of liveBundle?.dues ?? []) {
        if (b.type === 'JOB_WORK' && !jobOn) continue;
        const id = `due-${b.id}`;
        if (dismissedSet.has(id)) continue;
        const isOverdue = Boolean(b.due_date && b.due_date < today);
        const isCollect = b.type === 'SALE';
        const amt = formatPaiseToINR(b.pending_paise, true);
        out.push({
          id,
          source: 'DUE',
          kind: isOverdue ? 'PAYMENT_OVERDUE' : 'PAYMENT_DUE',
          category: 'PAYMENTS',
          priority: isOverdue ? 'URGENT' : 'WARNING',
          title: isCollect
            ? (isOverdue ? `Overdue from ${b.party_name}` : `Payment due from ${b.party_name}`)
            : (isOverdue ? `Overdue to ${b.party_name}` : `Payment due to ${b.party_name}`),
          description: `${amt} · Bill #${b.invoice_number}${b.due_date ? ` · Due ${b.due_date.split('-').reverse().join('/')}` : ''}`,
          timestamp: b.due_date || b.invoice_date || today,
          read: readSet.has(id),
          dismissed: false,
          recordId: b.id,
          actionType: 'OPEN_PAYMENT',
          actionRoute: `/history?bill=${b.id}`
        });
      }
    }

    // 3. Low / Out-of-stock alerts
    if (stockOn) {
      for (const s of liveBundle?.stock ?? []) {
        if (s.status !== 'LOW' && s.status !== 'OUT' && s.status !== 'NEGATIVE') continue;
        const id = `stock-${String(s.item_name).toLowerCase().replace(/\s+/g, '_')}`;
        if (dismissedSet.has(id)) continue;
        const isOut = s.status === 'OUT' || s.status === 'NEGATIVE';
        out.push({
          id,
          source: 'STOCK',
          kind: isOut ? 'OUT_OF_STOCK' : 'LOW_STOCK',
          category: 'STOCK',
          priority: isOut ? 'URGENT' : 'WARNING',
          title: isOut ? `Out of stock: ${s.item_name}` : `Low stock: ${s.item_name}`,
          description: `Available quantity: ${s.available_qty} sarees`,
          timestamp: today,
          read: readSet.has(id),
          dismissed: false,
          recordId: s.item_name,
          actionType: 'OPEN_STOCK',
          actionRoute: '/stock'
        });
      }
    }

    // 4. Application update available
    if (updateOn && (appUpdate?.status === 'update_available' || appUpdate?.status === 'update_required')) {
      const ver = appUpdate.latestVersion || 'new';
      const id = `update-${ver}`;
      if (!dismissedSet.has(id)) {
        out.push({
          id,
          source: 'UPDATE',
          kind: 'APP_UPDATE',
          category: 'SYSTEM',
          priority: appUpdate.status === 'update_required' ? 'URGENT' : 'INFO',
          title: `App Update Available (v${ver})`,
          description: appUpdate.remoteManifest?.title || 'A new version of YorLedger is ready.',
          timestamp: appUpdate.remoteManifest?.releaseDate || today,
          read: readSet.has(id),
          dismissed: false,
          recordId: ver,
          actionType: 'OPEN_SETTINGS',
          actionRoute: '/settings?section=update'
        });
      }
    }

    return out.sort((a, b) => b.timestamp.localeCompare(a.timestamp));
  }, [inboxRaw, liveBundle, localState, appUpdate]);

  const updateLocal = (updater: (prev: LocalNotifState) => LocalNotifState) => {
    setLocalState(prev => {
      const next = updater(prev);
      saveLocalNotifState(uid, next);
      return next;
    });
  };

  const markRead = async (id: string) => {
    const target = notifications.find(n => n.id === id);
    if (!target || target.read) return;
    if (target.source === 'INBOX' && uid) {
      await updateDoc(doc(db, 'users', uid, 'notifications', id), { read_at: serverTimestamp() });
      return;
    }
    updateLocal(prev => ({
      ...prev,
      readIds: prev.readIds.includes(id) ? prev.readIds : [...prev.readIds, id]
    }));
  };

  const markUnread = async (id: string) => {
    const target = notifications.find(n => n.id === id);
    if (!target || !target.read) return;
    if (target.source === 'INBOX' && uid) {
      await updateDoc(doc(db, 'users', uid, 'notifications', id), { read_at: null });
      return;
    }
    updateLocal(prev => ({
      ...prev,
      readIds: prev.readIds.filter(x => x !== id)
    }));
  };

  const dismissAlert = async (id: string) => {
    const target = notifications.find(n => n.id === id);
    if (!target) return;
    if (target.source === 'INBOX' && uid) {
      await updateDoc(doc(db, 'users', uid, 'notifications', id), {
        dismissed_at: serverTimestamp(),
        read_at: serverTimestamp()
      });
      return;
    }
    updateLocal(prev => ({
      readIds: prev.readIds.includes(id) ? prev.readIds : [...prev.readIds, id],
      dismissedIds: prev.dismissedIds.includes(id) ? prev.dismissedIds : [...prev.dismissedIds, id]
    }));
  };

  const markAllRead = async () => {
    const unreadItems = notifications.filter(n => !n.read);
    if (!unreadItems.length) return;
    const inboxIds = unreadItems.filter(n => n.source === 'INBOX').map(n => n.id);
    if (inboxIds.length && uid) {
      const batch = writeBatch(db);
      for (const id of inboxIds) {
        batch.update(doc(db, 'users', uid, 'notifications', id), { read_at: serverTimestamp() });
      }
      await batch.commit();
    }
    const localIds = unreadItems.filter(n => n.source !== 'INBOX').map(n => n.id);
    if (localIds.length) {
      updateLocal(prev => ({
        ...prev,
        readIds: Array.from(new Set([...prev.readIds, ...localIds]))
      }));
    }
  };

  const unread = notifications.filter(n => !n.read && !n.dismissed).length;

  // Legacy Alert[] shape preserved if needed
  const alerts: Alert[] = notifications.map(n => ({
    id: n.id,
    kind: n.source === 'DUE' ? 'DUE' : n.kind === 'SHOP_REJECTED' ? 'SHOP_REJECTED' : 'SHOP_APPROVED',
    read: n.read,
    reason: n.description
  }));

  return {
    notifications,
    alerts,
    unread,
    loading: inboxLoading,
    error: inboxError || liveError,
    markRead,
    markUnread,
    markAllRead,
    dismissAlert
  };
}
