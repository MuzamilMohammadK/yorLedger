import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Bell,
  Check,
  CheckCheck,
  FileText,
  Info,
  Package,
  Settings,
  Wallet,
  X,
  AlertTriangle,
  Loader2,
  Eye,
  EyeOff
} from 'lucide-react';
import {
  ErpNotification,
  NotificationCategory,
  filterNotifications,
  formatRelativeTime,
  groupNotificationsByDate
} from '@yorbalance/shared';
import { todayIST } from '../../lib/data/util';
import { useBackHandler } from '../../context/BackNavigationContext';

interface Props {
  open: boolean;
  onClose: () => void;
  notifications: ErpNotification[];
  unreadCount: number;
  loading: boolean;
  error: string | null;
  onMarkRead: (id: string) => void;
  onMarkUnread: (id: string) => void;
  onMarkAllRead: () => void;
  onDismiss: (id: string) => void;
  onOpenNotification: (n: ErpNotification) => void;
}

const CATEGORIES: { id: NotificationCategory; label: string }[] = [
  { id: 'ALL', label: 'All' },
  { id: 'UNREAD', label: 'Unread' },
  { id: 'PAYMENTS', label: 'Payments' },
  { id: 'BILLS', label: 'Bills' },
  { id: 'STOCK', label: 'Stock' },
  { id: 'SYSTEM', label: 'System' }
];

const PRIORITY_STYLES: Record<ErpNotification['priority'], { iconBg: string; dot: string }> = {
  URGENT: { iconBg: 'bg-rose-100 text-rose-700', dot: 'bg-rose-600' },
  SUCCESS: { iconBg: 'bg-emerald-100 text-emerald-700', dot: 'bg-emerald-600' },
  WARNING: { iconBg: 'bg-amber-100 text-amber-800', dot: 'bg-amber-600' },
  INFO: { iconBg: 'bg-indigo-100 text-indigo-700', dot: 'bg-indigo-600' },
  NEUTRAL: { iconBg: 'bg-slate-100 text-slate-600', dot: 'bg-slate-500' }
};

function CategoryIcon({ category }: { category: ErpNotification['category'] }) {
  switch (category) {
    case 'PAYMENTS':
      return <Wallet className="w-4 h-4" />;
    case 'BILLS':
      return <FileText className="w-4 h-4" />;
    case 'STOCK':
      return <Package className="w-4 h-4" />;
    default:
      return <Info className="w-4 h-4" />;
  }
}

export const NotificationCentre: React.FC<Props> = ({
  open,
  onClose,
  notifications,
  unreadCount,
  loading,
  error,
  onMarkRead,
  onMarkUnread,
  onMarkAllRead,
  onDismiss,
  onOpenNotification
}) => {
  const [category, setCategory] = useState<NotificationCategory>('ALL');
  const panelRef = useRef<HTMLDivElement>(null);

  useBackHandler(open, onClose, 'overlay');

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    const onMouseDown = (e: MouseEvent) => {
      const target = e.target as HTMLElement | null;
      if (target?.closest('[data-notif-bell="true"]')) return;
      if (panelRef.current && !panelRef.current.contains(target)) {
        onClose();
      }
    };
    window.addEventListener('keydown', onKey);
    document.addEventListener('mousedown', onMouseDown);
    return () => {
      window.removeEventListener('keydown', onKey);
      document.removeEventListener('mousedown', onMouseDown);
    };
  }, [open, onClose]);

  const filtered = useMemo(
    () => filterNotifications(notifications, category),
    [notifications, category]
  );

  const grouped = useMemo(
    () => groupNotificationsByDate(filtered, todayIST()),
    [filtered]
  );

  if (!open) return null;

  const renderGroup = (title: string, items: ErpNotification[]) => {
    if (!items.length) return null;
    return (
      <div className="space-y-1">
        <p className="px-3.5 pt-2 pb-1 text-[10px] font-bold uppercase tracking-wider text-slate-400">
          {title}
        </p>
        <div className="divide-y divide-slate-100">
          {items.map(n => {
            const pStyle = PRIORITY_STYLES[n.priority];
            return (
              <div
                key={n.id}
                data-testid={`notif-row-${n.id}`}
                className={`group px-3.5 py-2.5 flex items-start gap-2.5 transition-colors ${
                  n.read ? 'bg-white opacity-80 hover:opacity-100 hover:bg-slate-50' : 'bg-indigo-50/35 hover:bg-indigo-50/60'
                }`}
              >
                <span className={`w-8 h-8 rounded-xl flex items-center justify-center shrink-0 mt-0.5 ${pStyle.iconBg}`}>
                  <CategoryIcon category={n.category} />
                </span>

                <button
                  type="button"
                  onClick={() => onOpenNotification(n)}
                  className="flex-1 min-w-0 text-left"
                >
                  <div className="flex items-center gap-1.5">
                    {!n.read && <span className={`w-2 h-2 rounded-full shrink-0 ${pStyle.dot}`} aria-label="Unread" />}
                    <p className={`text-xs truncate ${n.read ? 'font-semibold text-slate-700' : 'font-bold text-slate-900'}`}>
                      {n.title}
                    </p>
                  </div>
                  <p className="text-[11px] text-slate-600 line-clamp-2 mt-0.5">{n.description}</p>
                  <p className="text-[10px] text-slate-400 mt-1">{formatRelativeTime(n.timestamp)}</p>
                </button>

                <div className="flex items-center gap-1 shrink-0 opacity-80 group-hover:opacity-100">
                  <button
                    type="button"
                    title={n.read ? 'Mark as unread' : 'Mark as read'}
                    aria-label={n.read ? 'Mark as unread' : 'Mark as read'}
                    onClick={() => (n.read ? onMarkUnread(n.id) : onMarkRead(n.id))}
                    className="w-7 h-7 rounded-lg hover:bg-slate-200/70 text-slate-500 flex items-center justify-center"
                  >
                    {n.read ? <EyeOff className="w-3.5 h-3.5" /> : <Check className="w-3.5 h-3.5" />}
                  </button>
                  <button
                    type="button"
                    title="Dismiss"
                    aria-label="Dismiss notification"
                    onClick={() => onDismiss(n.id)}
                    className="w-7 h-7 rounded-lg hover:bg-rose-100 text-slate-400 hover:text-rose-700 flex items-center justify-center"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      </div>
    );
  };

  return (
    <div
      ref={panelRef}
      role="dialog"
      aria-label="Notification Centre"
      data-testid="notification-centre"
      className="fixed inset-x-2 top-16 bottom-24 md:bottom-auto md:inset-x-auto md:absolute md:right-0 md:top-full md:mt-2 md:w-[420px] md:max-h-[540px] z-50 bg-white rounded-2xl border border-slate-200 shadow-2xl flex flex-col overflow-hidden transition-all"
    >
      {/* Header */}
      <div className="shrink-0 px-4 py-3 border-b border-slate-200 flex items-center justify-between gap-2 bg-white">
        <div className="flex items-center gap-2">
          <Bell className="w-4 h-4 text-indigo-700" />
          <h2 className="text-sm font-bold text-slate-900">Notifications</h2>
          {unreadCount > 0 && (
            <span className="px-2 py-0.5 rounded-full bg-rose-100 text-rose-700 text-[11px] font-bold" data-testid="notif-unread-pill">
              {unreadCount} unread
            </span>
          )}
        </div>
        <div className="flex items-center gap-1.5">
          {unreadCount > 0 && (
            <button
              type="button"
              data-testid="mark-all-read-btn"
              onClick={onMarkAllRead}
              className="h-7 px-2 rounded-lg text-[11px] font-semibold text-indigo-700 hover:bg-indigo-50 inline-flex items-center gap-1"
            >
              <CheckCheck className="w-3.5 h-3.5" /> Mark all read
            </button>
          )}
          <button
            type="button"
            onClick={onClose}
            aria-label="Close notifications"
            className="w-7 h-7 rounded-lg hover:bg-slate-100 text-slate-500 flex items-center justify-center"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* Category Filter Tabs */}
      <div className="shrink-0 px-3 py-2 border-b border-slate-100 flex gap-1.5 overflow-x-auto bg-slate-50/60">
        {CATEGORIES.map(c => {
          const count = filterNotifications(notifications, c.id).length;
          const active = category === c.id;
          return (
            <button
              key={c.id}
              type="button"
              data-testid={`notif-cat-${c.id.toLowerCase()}`}
              onClick={() => setCategory(c.id)}
              className={`shrink-0 h-7 px-2.5 rounded-full text-[11px] font-semibold transition-colors ${
                active
                  ? 'bg-indigo-700 text-white'
                  : 'bg-white border border-slate-200 text-slate-600 hover:bg-slate-100'
              }`}
            >
              {c.label}{count > 0 ? ` (${count})` : ''}
            </button>
          );
        })}
      </div>

      {/* Body */}
      <div className="flex-1 min-h-0 overflow-y-auto pb-2">
        {loading && notifications.length === 0 && (
          <div className="py-12 flex flex-col items-center justify-center gap-2 text-xs text-slate-500">
            <Loader2 className="w-5 h-5 animate-spin text-slate-400" />
            <span>Loading notifications…</span>
          </div>
        )}

        {error && (
          <div className="m-3 p-3 rounded-xl bg-rose-50 border border-rose-200 text-xs text-rose-800 flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 shrink-0" />
            <span>{error}</span>
          </div>
        )}

        {!loading && !error && filtered.length === 0 && (
          <div className="py-12 px-4 text-center space-y-1.5">
            <Eye className="w-7 h-7 mx-auto text-slate-300" />
            <p className="text-sm font-semibold text-slate-700">No notifications</p>
            <p className="text-xs text-slate-500">
              {category === 'UNREAD'
                ? 'You are all caught up!'
                : 'New payment, bill, stock, and system updates will appear here.'}
            </p>
          </div>
        )}

        {renderGroup('Today', grouped.today)}
        {renderGroup('Yesterday', grouped.yesterday)}
        {renderGroup('Earlier', grouped.earlier)}
      </div>
    </div>
  );
};
