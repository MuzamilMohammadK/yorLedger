import React, { createContext, useContext, useEffect, useState } from 'react';
import { NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom';
import { Home, Users, Plus, Wallet, Menu, ScrollText, BarChart3, Settings, LogOut, Bell, Languages, BookOpen, Boxes, PanelLeftClose, PanelLeftOpen, Inbox } from 'lucide-react';
import { BillKind, Party, AdminAnnouncementConfig, formatPaiseToINR } from '@yorbalance/shared';
import { doc, onSnapshot } from 'firebase/firestore';
import { db } from '../../lib/firebase';
import { todayIST } from '../../lib/data/util';
import {
  initAppUpdater,
  subscribeAppUpdate,
  applyAppUpdate,
  dismissUpdateBanner,
  AppUpdateState
} from '../../lib/appUpdate';
import { useAuth } from '../../context/AuthContext';
import { useI18n, LANGUAGES } from '../../i18n';
import { api } from '../../lib/api';
import { useAlerts, useLive } from '../../lib/useLiveData';
import { NewTransactionModal, DraftBill, Sheet } from '../ledger/NewTransactionModal';
import { RecordPaymentModal } from '../dues/RecordPaymentModal';
import { ScanBillSheet } from '../scan/ScanBillSheet';
import { startReminders } from '../../lib/reminders';
import { isAndroidApp } from '../../lib/platform';
import { useFeature } from '../ui/FeatureGate';
import { useInterShop } from '../../context/InterShopContext';
import { NotificationCentre } from './NotificationCentre';
import {
  ConnectionState,
  isTransientFirestoreError,
  reportListenerConnected,
  reportListenerError,
  subscribeConnectionState
} from '../../lib/firestoreDiagnostics';

interface ShellApi {
  openNewBill: (opts?: { partyId?: string; kind?: BillKind; draft?: Partial<DraftBill> }) => void;
  openPayment: (billId: string) => void;
  openScan: () => void;
}
const ShellContext = createContext<ShellApi | null>(null);
export const useShell = () => {
  const c = useContext(ShellContext);
  if (!c) throw new Error('useShell outside AppShell');
  return c;
};

// §5 primary navigation, in the document's order.
const NAV = [
  { to: '/dashboard', key: 'nav_home', icon: Home },
  { to: '/parties', key: 'nav_parties', icon: Users },
  { to: '/ledger', key: 'nav_ledger', icon: BookOpen },
  { to: '/history', key: 'nav_history', icon: ScrollText },
  { to: '/dues', key: 'nav_dues', icon: Wallet },
  { to: '/received-bills', key: 'nav_received_bills', label: 'Received Bills', icon: Inbox },
  { to: '/stock', key: 'nav_stock', icon: Boxes },
  { to: '/reports', key: 'nav_reports', icon: BarChart3 },
  { to: '/settings', key: 'nav_settings', icon: Settings }
] as const;
// Phone bottom bar: Dashboard, Parties, Ledger (centre), Dues, More (History, Stock, Reports, Settings).
const BOTTOM_LEFT = [NAV[0], NAV[1]];
const BOTTOM_RIGHT = NAV[4];
const EXTRA = [NAV[3], NAV[5], NAV[6], NAV[7], NAV[8]];

/** Frame for every signed-in, approved shop screen. */
export const AppShell: React.FC = () => {
  const { shop, logout, isApproved } = useAuth();
  const { pendingReceivedCount } = useInterShop();
  const canAccessStock = useFeature('stock_management');
  const visibleNav = NAV.filter(item => item.to !== '/stock' || canAccessStock);
  const visibleExtra = EXTRA.filter(item => item.to !== '/stock' || canAccessStock);
  const { t, lang, setLang } = useI18n();
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const isInnerScrollPage = ['/history', '/ledger', '/dues', '/settings'].some(p => pathname.startsWith(p));
  const [billOpen, setBillOpen] = useState(false);
  const [billOpts, setBillOpts] = useState<{ partyId?: string; draft?: Partial<DraftBill> | null }>({});
  const [payBill, setPayBill] = useState<string | null>(null);
  const [moreOpen, setMoreOpen] = useState(false);
  const [scanOpen, setScanOpen] = useState(false);
  const [alertsOpen, setAlertsOpen] = useState(false);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [announcement, setAnnouncement] = useState<AdminAnnouncementConfig | null>(null);
  const [appUpdate, setAppUpdate] = useState<AppUpdateState | null>(null);
  const [connState, setConnState] = useState<ConnectionState>('online');
  const { data: partyData } = useLive(() => api.getParties(), []);

  useEffect(() => subscribeConnectionState(setConnState), []);

  useEffect(() => {
    initAppUpdater();
    return subscribeAppUpdate(setAppUpdate);
  }, []);

  useEffect(() => {
    return onSnapshot(
      doc(db, 'systemConfig', 'announcements'),
      snap => {
        reportListenerConnected();
        setAnnouncement(snap.exists() ? (snap.data() as AdminAnnouncementConfig) : null);
      },
      err => {
        reportListenerError(err, 'announcements');
        if (!isTransientFirestoreError(err)) {
          setAnnouncement(null);
        }
      }
    );
  }, []);
  const parties: Party[] = partyData?.parties ?? [];
  const {
    notifications,
    unread,
    loading: notifLoading,
    error: notifError,
    markRead,
    markUnread,
    markAllRead,
    dismissAlert
  } = useAlerts(isApproved);

  // Due reminders as phone / desktop notifications, in the chosen language.
  useEffect(() => (isApproved ? startReminders(t) : undefined), [isApproved, lang]); // eslint-disable-line react-hooks/exhaustive-deps

  // Tapping a reminder on Android opens that bill.
  useEffect(() => {
    if (!isAndroidApp) return;
    let remove: (() => void) | undefined;
    import('@capacitor/local-notifications').then(({ LocalNotifications }) =>
      LocalNotifications.addListener('localNotificationActionPerformed', a => {
        const id = a.notification.extra?.billId;
        if (id) navigate(`/history?bill=${id}`);
      }).then(h => { remove = () => h.remove(); })
    );
    return () => remove?.();
  }, [navigate]);

  const shell: ShellApi = {
    openNewBill: (o = {}) => {
      setBillOpts({ partyId: o.partyId, draft: o.draft ?? (o.kind ? { kind: o.kind } : null) });
      setBillOpen(true);
    },
    openPayment: id => setPayBill(id),
    openScan: () => { setBillOpen(false); setScanOpen(true); }
  };

  const rs = (p: number) => formatPaiseToINR(p, true);
  const navCls = ({ isActive }: { isActive: boolean }) =>
    `flex items-center ${sidebarCollapsed ? 'justify-center px-2' : 'gap-2.5 px-3'} h-10 rounded-xl text-sm font-semibold transition-colors ${isActive ? 'bg-indigo-700 text-white' : 'text-slate-700 hover:bg-slate-100'}`;

  const doLogout = async () => {
    await logout();
    navigate('/login');
  };

  const langPicker = (
    <div className="grid grid-cols-2 gap-2">
      {LANGUAGES.map(l => (
        <button key={l.code} onClick={() => setLang(l.code)}
          className={`h-12 rounded-xl border-2 text-base font-semibold ${lang === l.code ? 'border-indigo-600 bg-indigo-50 text-indigo-900' : 'border-slate-200 text-slate-700'}`}>
          {l.label}
        </button>
      ))}
    </div>
  );

  return (
    <ShellContext.Provider value={shell}>
      <div className="h-[100dvh] overflow-hidden bg-slate-50 flex flex-col md:flex-row">
        {/* Desktop sidebar (220px, constant, collapsible to icon strip) */}
        <aside className={`hidden md:flex ${sidebarCollapsed ? 'md:w-[68px] px-2' : 'md:w-[220px] px-3'} shrink-0 flex-col gap-1.5 border-r border-slate-200 bg-white py-3 h-full transition-all`}>
          <div className={`flex items-center ${sidebarCollapsed ? 'justify-center' : 'justify-between px-1'} pb-2`}>
            {!sidebarCollapsed && (
              <div className="min-w-0">
                <p className="text-lg font-extrabold text-indigo-800 leading-tight truncate">YorLedger</p>
                <p className="text-xs text-slate-500 truncate">{shop?.name}</p>
              </div>
            )}
            <button
              type="button"
              onClick={() => setSidebarCollapsed(c => !c)}
              aria-label={sidebarCollapsed ? 'Expand sidebar' : 'Collapse sidebar'}
              title={sidebarCollapsed ? 'Expand sidebar' : 'Collapse sidebar'}
              className="w-8 h-8 rounded-lg hover:bg-slate-100 text-slate-500 flex items-center justify-center shrink-0"
            >
              {sidebarCollapsed ? <PanelLeftOpen className="w-4 h-4" /> : <PanelLeftClose className="w-4 h-4" />}
            </button>
          </div>
          <button onClick={() => shell.openNewBill()}
            title={t('nav_new_bill')}
            className={`h-11 rounded-xl bg-indigo-700 hover:bg-indigo-800 text-white text-sm font-bold flex items-center justify-center gap-1.5 mb-1 ${sidebarCollapsed ? 'px-0' : 'px-3'}`}>
            <Plus className="w-5 h-5 shrink-0" />{!sidebarCollapsed && <span>{t('nav_new_bill')}</span>}
          </button>
          {visibleNav.map(item => {
            const Icon = item.icon;
            const label = 'label' in item ? item.label : t(item.key as any);
            const showBadge = item.to === '/received-bills' && pendingReceivedCount > 0;
            return (
              <NavLink key={item.to} to={item.to} title={label} className={navCls}>
                <Icon className="w-4 h-4 shrink-0" />
                {!sidebarCollapsed && <span className="truncate flex-1">{label}</span>}
                {!sidebarCollapsed && showBadge && (
                  <span data-testid="sidebar-received-badge" className="px-1.5 py-0.5 rounded-full bg-indigo-100 text-indigo-800 text-[10px] font-bold">
                    {pendingReceivedCount}
                  </span>
                )}
              </NavLink>
            );
          })}
          <div className="mt-auto space-y-2 pt-2 border-t border-slate-100">
            {!sidebarCollapsed ? (
              <label className="flex items-center gap-2 px-1 text-xs font-semibold text-slate-600">
                <Languages className="w-4 h-4 shrink-0 text-slate-400" />
                <select
                  aria-label={t('language')}
                  value={lang}
                  onChange={e => setLang(e.target.value as any)}
                  className="flex-1 h-9 px-2 rounded-lg border border-slate-200 bg-white text-xs font-semibold text-slate-800 focus:border-indigo-600 focus:outline-none"
                >
                  {LANGUAGES.map(l => <option key={l.code} value={l.code}>{l.label}</option>)}
                </select>
              </label>
            ) : (
              <button
                type="button"
                title={t('language')}
                onClick={() => setSidebarCollapsed(false)}
                className="w-full h-9 rounded-lg hover:bg-slate-100 text-slate-600 flex items-center justify-center"
              >
                <Languages className="w-4 h-4" />
              </button>
            )}
            <button onClick={doLogout} title={t('logout')} className={`w-full h-10 rounded-xl border border-slate-200 text-xs font-semibold text-rose-700 hover:bg-rose-50 flex items-center justify-center ${sidebarCollapsed ? '' : 'gap-2'}`}>
              <LogOut className="w-4 h-4 shrink-0" />{!sidebarCollapsed && <span>{t('logout')}</span>}
            </button>
          </div>
        </aside>

        <div className="flex-1 min-w-0 min-h-0 h-full flex flex-col">
          {/* Top bar (constant) */}
          <header className="z-30 shrink-0 bg-white border-b border-slate-200 h-16 px-4 flex items-center justify-between">
            <div className="min-w-0">
              <p className="md:hidden text-lg font-extrabold text-indigo-800 leading-tight">YorLedger</p>
              <p className="text-sm md:text-base text-slate-600 truncate">{shop?.name}</p>
            </div>
            <div className="flex items-center gap-1 relative">
            {connState !== 'online' && (
              <span
                role="status"
                data-testid="connection-status-pill"
                className={`px-2 py-0.5 rounded-full text-[11px] font-bold ${
                  connState === 'offline' ? 'bg-rose-100 text-rose-800' : 'bg-amber-100 text-amber-800'
                }`}
              >
                {connState === 'offline' ? 'Offline' : 'Reconnecting…'}
              </span>
            )}
            <button
              type="button"
              data-notif-bell="true"
              onClick={() => setAlertsOpen(o => !o)}
              aria-label={t('alerts')}
              aria-expanded={alertsOpen}
              className="relative w-12 h-12 rounded-full hover:bg-slate-100 flex items-center justify-center"
            >
              <Bell className="w-6 h-6 text-slate-700" />
              {unread > 0 && (
                <span className="absolute top-1 right-1 min-w-[20px] h-5 px-1 rounded-full bg-rose-600 text-white text-xs font-bold flex items-center justify-center" data-testid="notif-bell-badge">{unread}</span>
              )}
            </button>
            <NotificationCentre
              open={alertsOpen}
              onClose={() => setAlertsOpen(false)}
              notifications={notifications}
              unreadCount={unread}
              loading={notifLoading}
              error={notifError}
              onMarkRead={markRead}
              onMarkUnread={markUnread}
              onMarkAllRead={markAllRead}
              onDismiss={dismissAlert}
              onOpenNotification={n => {
                markRead(n.id);
                setAlertsOpen(false);
                if (n.actionType === 'OPEN_PAYMENT' && n.recordId) {
                  shell.openPayment(n.recordId);
                } else if (n.actionRoute) {
                  navigate(n.actionRoute);
                }
              }}
            />
            <NavLink to="/settings?section=profile" aria-label={t('profile')} title={t('profile')}
              className="w-12 h-12 rounded-full flex items-center justify-center">
              <span className="w-10 h-10 rounded-full bg-indigo-700 text-white text-lg font-bold flex items-center justify-center">
                {(shop?.owner_name ?? '?').trim().charAt(0).toUpperCase()}
              </span>
            </NavLink>
            </div>
          </header>

          <main className={
            isInnerScrollPage
              ? 'flex-1 min-h-0 w-full px-3 sm:px-4 md:px-6 pt-3 sm:pt-4 md:pt-5 pb-28 md:pb-4 flex flex-col overflow-y-auto overflow-x-hidden md:overflow-hidden'
              : 'flex-1 min-h-0 w-full px-3 sm:px-4 md:px-6 py-3 sm:py-4 md:py-5 pb-28 md:pb-8 overflow-y-auto overflow-x-hidden'
          }>
            {(appUpdate?.status === 'update_available' || appUpdate?.status === 'update_required') && !appUpdate.bannerDismissed && (
              <div
                data-testid="app-update-banner"
                className={`mb-3 rounded-xl border px-4 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs font-semibold ${
                  appUpdate.status === 'update_required'
                    ? 'border-rose-300 bg-rose-50 text-rose-950'
                    : 'border-indigo-300 bg-indigo-50 text-indigo-950'
                }`}
              >
                <div className="min-w-0">
                  <span className="font-bold">
                    {appUpdate.status === 'update_required' ? 'Required Update Available' : 'Update Available'}
                  </span>
                  {appUpdate.latestVersion && (
                    <span className="ml-2 font-normal">
                      Installed v{appUpdate.installedVersion} → Latest v{appUpdate.latestVersion}
                    </span>
                  )}
                  {appUpdate.remoteManifest?.title && (
                    <span className="hidden sm:inline ml-2 opacity-80">· {appUpdate.remoteManifest.title}</span>
                  )}
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => navigate('/settings?section=update')}
                    className="px-2.5 py-1 rounded-lg border border-indigo-300 bg-white text-indigo-800 font-semibold hover:bg-indigo-100"
                  >
                    View Changes
                  </button>
                  {(appUpdate.canApplyInBrowser || appUpdate.waitingWorker) && (
                    <button
                      type="button"
                      onClick={() => applyAppUpdate()}
                      className="px-3 py-1 rounded-lg bg-indigo-700 text-white font-bold hover:bg-indigo-800"
                    >
                      Update Now
                    </button>
                  )}
                  {appUpdate.status !== 'update_required' && (
                    <button
                      type="button"
                      onClick={dismissUpdateBanner}
                      className="px-2 py-1 rounded-lg text-indigo-700 hover:bg-indigo-100"
                    >
                      Dismiss
                    </button>
                  )}
                </div>
              </div>
            )}
            {announcement?.maintenance_mode && (
              <div className="mb-3 rounded-xl border border-rose-300 bg-rose-50 px-4 py-2.5 text-xs font-semibold text-rose-900">
                Maintenance notice: {announcement.maintenance_message}
              </div>
            )}
            {announcement?.active && announcement.message && (!announcement.start_date || todayIST() >= announcement.start_date) && (!announcement.end_date || todayIST() <= announcement.end_date) && (
              <div className={`mb-3 rounded-xl border px-4 py-2.5 text-xs font-semibold ${
                announcement.type === 'critical'
                  ? 'border-rose-300 bg-rose-50 text-rose-900'
                  : announcement.type === 'warning'
                  ? 'border-amber-300 bg-amber-50 text-amber-900'
                  : 'border-indigo-200 bg-indigo-50 text-indigo-900'
              }`}>
                {announcement.message}
              </div>
            )}
            <Outlet />
          </main>
        </div>

        {/* Phone bottom bar */}
        <nav className="md:hidden fixed bottom-0 inset-x-0 z-40 bg-white border-t border-slate-200 h-20 grid grid-cols-5 items-center pb-[env(safe-area-inset-bottom)]">
          {BOTTOM_LEFT.map(({ to, key, icon: Icon }) => (
            <NavLink key={to} to={to} className={({ isActive }) => `flex flex-col items-center gap-1 text-xs font-semibold ${isActive ? 'text-indigo-700' : 'text-slate-500'}`}>
              <Icon className="w-6 h-6" />{t(key)}
            </NavLink>
          ))}
          <NavLink to="/ledger" aria-label={t('nav_ledger')} className={({ isActive }) => `flex flex-col items-center gap-1 text-xs font-bold ${isActive ? 'text-indigo-800' : 'text-indigo-700'}`}>
            <span className="w-14 h-14 -mt-6 rounded-full bg-indigo-700 text-white shadow-lg flex items-center justify-center"><BookOpen className="w-7 h-7" /></span>
            {t('nav_ledger')}
          </NavLink>
          <NavLink to={BOTTOM_RIGHT.to} className={({ isActive }) => `flex flex-col items-center gap-1 text-xs font-semibold ${isActive ? 'text-indigo-700' : 'text-slate-500'}`}>
            <Wallet className="w-6 h-6" />{t(BOTTOM_RIGHT.key)}
          </NavLink>
          <button onClick={() => setMoreOpen(true)} className="relative flex flex-col items-center gap-1 text-xs font-semibold text-slate-500">
            <Menu className="w-6 h-6" />{t('nav_more')}
            {pendingReceivedCount > 0 && (
              <span className="absolute top-0 right-2 min-w-[18px] h-[18px] px-1 rounded-full bg-indigo-700 text-white text-[10px] font-bold flex items-center justify-center">
                {pendingReceivedCount}
              </span>
            )}
          </button>
        </nav>
      </div>

      {moreOpen && (
        <Sheet title={t('nav_more')} onClose={() => setMoreOpen(false)}>
          <div className="p-4 space-y-2">
            {visibleExtra.map(item => {
              const Icon = item.icon;
              const label = 'label' in item ? item.label : t(item.key as any);
              const showBadge = item.to === '/received-bills' && pendingReceivedCount > 0;
              return (
                <NavLink key={item.to} to={item.to} onClick={() => setMoreOpen(false)} className={navCls}>
                  <Icon className="w-5 h-5" /> <span className="flex-1">{label}</span>
                  {showBadge && (
                    <span className="px-2 py-0.5 rounded-full bg-indigo-100 text-indigo-800 text-xs font-bold">
                      {pendingReceivedCount}
                    </span>
                  )}
                </NavLink>
              );
            })}
            <p className="pt-3 text-base font-semibold text-slate-600 flex items-center gap-2"><Languages className="w-5 h-5" /> {t('language')}</p>
            {langPicker}
            <button onClick={doLogout} className="w-full mt-3 h-12 rounded-xl border-2 border-slate-200 text-base font-semibold text-rose-700 flex items-center justify-center gap-2">
              <LogOut className="w-5 h-5" /> {t('logout')}
            </button>
          </div>
        </Sheet>
      )}

      <NewTransactionModal
        isOpen={billOpen}
        onClose={() => setBillOpen(false)}
        onSuccess={() => undefined}
        parties={parties}
        preselectedPartyId={billOpts.partyId}
        draft={billOpts.draft}
        onNavigateToNewParty={() => navigate('/parties?new=1')}
        onScan={shell.openScan}
      />
      <ScanBillSheet
        isOpen={scanOpen}
        onClose={() => setScanOpen(false)}
        parties={parties}
        onContinue={(partyId, draft) => { setScanOpen(false); shell.openNewBill({ partyId, draft }); }}
      />
      <RecordPaymentModal
        isOpen={!!payBill}
        onClose={() => setPayBill(null)}
        onSuccess={() => undefined}
        initialTransactionId={payBill ?? undefined}
      />
    </ShellContext.Provider>
  );
};
