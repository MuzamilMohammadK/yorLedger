import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import {
  Store,
  Receipt,
  FileText,
  Bell,
  KeyRound,
  SlidersHorizontal,
  Database,
  Info,
  CheckCircle2,
  Loader2,
  ImagePlus,
  Trash2,
  Download,
  LogOut,
  Stamp,
  RefreshCw,
  ShieldCheck,
  AlertTriangle,
  ChevronDown,
  ChevronUp,
  Upload,
  Sparkles,
  Users,
  Plus,
  Edit2,
  MessageSquare,
  Landmark,
  Eye,
  EyeOff,
  Lock,
  ArrowLeft
} from 'lucide-react';
import {
  AppPreferences,
  BankDetails,
  InvoiceSettings,
  NotificationSettings,
  ShopPartner,
  ShopPartnerRole,
  ShopSettingsData,
  WatermarkPosition,
  WatermarkSize,
  getStateByCode,
  hasConfiguredBankDetails,
  maskBankAccountNumber,
  normalizeIfscCode,
  validateBankDetails
} from '@yorbalance/shared';
import {
  INSTALLED_BUILD_DATE,
  INSTALLED_BUILD_ID,
  INSTALLED_CHANNEL,
  INSTALLED_VERSION,
  AppUpdateState,
  ReleaseEntry,
  VersionManifest,
  applyAppUpdate,
  checkForAppUpdates,
  clearAppCacheAndReload,
  fetchLatestVersionManifest,
  remindMeLater,
  subscribeAppUpdate
} from '../lib/appUpdate';
import { useAuth } from '../context/AuthContext';
import { useI18n, LANGUAGES, Lang, DATE_FORMATS, DateFormat, Theme, LANDING_PAGES, formatDate } from '../i18n';
import { api } from '../lib/api';
import { useLive } from '../lib/useLiveData';
import { FeedbackSection } from '../components/settings/FeedbackSection';
import { AppLockSettingsSection } from '../components/settings/AppLockSettingsSection';
import { ShopProfileSection } from '../components/settings/ShopProfileSection';
import { auth } from '../lib/firebase';
import { friendlyAuthError } from '../lib/authErrors';
import { compressLogo } from '../lib/image';
import { shareFile } from '../lib/platform';

type Section =
  | 'profile'
  | 'bank'
  | 'partners'
  | 'gst'
  | 'invoice'
  | 'watermark'
  | 'notifications'
  | 'applock'
  | 'account'
  | 'prefs'
  | 'backup'
  | 'update'
  | 'feedback'
  | 'about';

interface SectionDef {
  id: Section;
  group: string;
  key: string;
  label?: string;
  icon: typeof Store;
}

const SECTION_GROUPS: { group: string; title: string; items: SectionDef[] }[] = [
  {
    group: 'A',
    title: 'Business Configuration',
    items: [
      { id: 'profile', group: 'A', key: 'set_profile', icon: Store },
      { id: 'bank', group: 'A', key: 'set_bank', label: 'Bank Details', icon: Landmark },
      { id: 'partners', group: 'A', key: 'set_partners', label: 'Partners', icon: Users },
      { id: 'gst', group: 'A', key: 'set_gst', icon: Receipt },
      { id: 'invoice', group: 'A', key: 'set_invoice', icon: FileText },
      { id: 'watermark', group: 'A', key: 'set_watermark', label: 'Invoice watermark', icon: Stamp }
    ]
  },
  {
    group: 'B',
    title: 'Account & Security',
    items: [
      { id: 'applock', group: 'B', key: 'set_applock', label: 'App Lock', icon: Lock },
      { id: 'account', group: 'B', key: 'set_account', icon: KeyRound }
    ]
  },
  {
    group: 'C',
    title: 'Application Preferences',
    items: [
      { id: 'prefs', group: 'C', key: 'set_prefs', icon: SlidersHorizontal },
      { id: 'notifications', group: 'C', key: 'set_notifications', icon: Bell }
    ]
  },
  {
    group: 'D',
    title: 'Data Management',
    items: [{ id: 'backup', group: 'D', key: 'set_backup', icon: Database }]
  },
  {
    group: 'E',
    title: 'System Information',
    items: [
      { id: 'update', group: 'E', key: 'set_update', label: 'App Update & Releases', icon: RefreshCw },
      { id: 'feedback', group: 'E', key: 'set_feedback', label: 'Feedback & Support', icon: MessageSquare },
      { id: 'about', group: 'E', key: 'set_about', icon: Info }
    ]
  }
];

const ALL_SECTIONS = SECTION_GROUPS.flatMap(g => g.items);
const REPO = 'https://github.com/MuzamilMohammadK/yorLedger';
const SUPPORT_PHONES = ['7893178596', '9381870544'];
const BACKUP_HISTORY_KEY = 'yorledger_backup_history';

interface BackupHistoryEntry {
  id: string;
  createdAt: string;
  kind: 'CSV_TX' | 'CSV_PARTIES' | 'JSON_SNAPSHOT';
  status: 'SUCCESS';
  summary: string;
}

function loadBackupHistory(): BackupHistoryEntry[] {
  try {
    const raw = localStorage.getItem(BACKUP_HISTORY_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function recordBackupHistory(entry: BackupHistoryEntry) {
  try {
    const prev = loadBackupHistory();
    localStorage.setItem(BACKUP_HISTORY_KEY, JSON.stringify([entry, ...prev].slice(0, 10)));
  } catch {
    // ignore storage quota errors
  }
}

function computeChecksum(text: string): string {
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0).toString(16).padStart(8, '0');
}

/** §12 Settings: ERP Administration Centre organized into 5 groups. */
export const SettingsPage: React.FC = () => {
  const { t, lang, setLang, theme, setTheme, dateFormat, setDateFormat, landing, setLanding, fmtDate } = useI18n();
  const { shop, user, logout, sendResetEmail, refreshSession } = useAuth();
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const initialSec = searchParams.get('section') as Section | null;
  const fromProfile = searchParams.get('from') === 'profile';
  const [section, setSection] = useState<Section>(
    initialSec && ALL_SECTIONS.some(s => s.id === initialSec) ? initialSec : 'bank'
  );
  const [data, setData] = useState<ShopSettingsData | null>(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [profile, setProfile] = useState({ owner_name: '', phone: '', email: '', address: '', pin_code: '' });
  const [gstRate, setGstRate] = useState('5');
  const [inv, setInv] = useState<InvoiceSettings | null>(null);
  const [bankDraft, setBankDraft] = useState<BankDetails>({
    bank_name: '',
    branch: '',
    account_holder_name: '',
    account_number: '',
    ifsc_code: ''
  });
  const [bankEditing, setBankEditing] = useState(true);
  const [bankRevealed, setBankRevealed] = useState(false);
  const [bankErrors, setBankErrors] = useState<Record<string, string>>({});
  const [notif, setNotif] = useState<NotificationSettings | null>(null);
  const [appUpdate, setAppUpdate] = useState<AppUpdateState | null>(null);
  const [manifest, setManifest] = useState<VersionManifest | null>(null);
  const [expandedRelease, setExpandedRelease] = useState<string | null>(null);
  const [backupHistory, setBackupHistory] = useState<BackupHistoryEntry[]>(() => loadBackupHistory());
  const [verifyReport, setVerifyReport] = useState<{ ok: boolean; text: string } | null>(null);
  const { data: partners } = useLive(() => api.getShopPartners(true), []);
  const [partnerFormOpen, setPartnerFormOpen] = useState(false);
  const [editingPartner, setEditingPartner] = useState<ShopPartner | null>(null);
  const [partnerDraft, setPartnerDraft] = useState<{ name: string; phone: string; role: ShopPartnerRole }>({
    name: '',
    phone: '',
    role: 'PARTNER'
  });
  const seededPartnersRef = useRef(false);
  const logoInput = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (section === 'partners' && partners && partners.length === 0 && !seededPartnersRef.current) {
      seededPartnersRef.current = true;
      api.ensureDefaultShopPartners().catch(() => {});
    }
  }, [section, partners]);
  const watermarkInput = useRef<HTMLInputElement>(null);
  const verifyInput = useRef<HTMLInputElement>(null);
  const releaseNotesRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const qSec = searchParams.get('section') as Section | null;
    if (qSec && ALL_SECTIONS.some(s => s.id === qSec)) {
      setSection(qSec);
    } else if (!qSec) {
      setSection('bank');
    }
  }, [searchParams]);

  useEffect(() => {
    fetchLatestVersionManifest()
      .then(m => {
        setManifest(m);
        if (m.releases[0]) setExpandedRelease(m.releases[0].version);
      })
      .catch(() => {});
    return subscribeAppUpdate(state => {
      setAppUpdate(state);
      if (state.remoteManifest) {
        setManifest(state.remoteManifest);
        if (!expandedRelease && state.remoteManifest.releases[0]) {
          setExpandedRelease(state.remoteManifest.releases[0].version);
        }
      }
    });
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // Automatically check for updates whenever the user opens App Update & Releases
  useEffect(() => {
    if (section === 'update') {
      checkForAppUpdates().catch(() => {});
    }
  }, [section]);

  useEffect(() => {
    api.getShopSettings().then(d => {
      setData(d);
      setProfile({
        owner_name: d.shop.owner_name,
        phone: d.shop.phone,
        email: d.shop.email,
        address: d.shop.address,
        pin_code: d.shop.pin_code ?? ''
      });
      setGstRate(String(d.shop.default_gst_bp / 100));
      setInv(d.invoice_settings);
      const savedBank = d.invoice_settings.bank_details;
      if (hasConfiguredBankDetails(savedBank)) {
        setBankDraft({
          bank_name: savedBank.bank_name,
          branch: savedBank.branch,
          account_holder_name: savedBank.account_holder_name,
          account_number: savedBank.account_number,
          ifsc_code: savedBank.ifsc_code
        });
        setBankEditing(false);
      } else {
        setBankEditing(true);
      }
      setNotif(d.notification_settings);
    }).catch(e => setMsg({ ok: false, text: e.message }));
  }, []);

  const selectSection = (id: Section) => {
    setSection(id);
    setMsg(null);
    if (id === 'profile') {
      setSearchParams({ section: 'profile' });
    } else if (fromProfile) {
      setSearchParams({ section: id, from: 'profile' }, { replace: true });
    } else if (searchParams.get('section')) {
      setSearchParams({ section: id }, { replace: true });
    }
  };

  const run = async (fn: () => Promise<unknown>) => {
    setBusy(true);
    setMsg(null);
    try {
      await fn();
      setMsg({ ok: true, text: t('saved') });
    } catch (e: any) {
      setMsg({ ok: false, text: friendlyAuthError(e, t('error_generic')) });
    } finally {
      setBusy(false);
    }
  };

  const savePrefs = (patch: Partial<AppPreferences>) => api.updateAppPreferences(patch).catch(() => undefined);
  const field = 'w-full h-11 px-3 rounded-xl border border-slate-300 bg-white text-sm text-slate-900 focus:border-indigo-600 focus:outline-none';
  const lbl = 'block text-xs font-bold text-slate-700';
  const saveBtn = (onClick: () => void) => (
    <button
      type="button"
      onClick={onClick}
      disabled={busy}
      className="w-full sm:w-auto h-11 px-6 rounded-xl bg-indigo-700 hover:bg-indigo-800 text-white text-sm font-bold flex items-center justify-center gap-2 disabled:opacity-60 transition-colors"
    >
      {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : null}
      {t('save')}
    </button>
  );
  const toggle = (label: string, on: boolean, set: (v: boolean) => void) => (
    <label className="flex items-center justify-between gap-4 min-h-11 py-2 border-b border-slate-100 last:border-0 cursor-pointer">
      <span className="text-sm text-slate-800">{label}</span>
      <input type="checkbox" checked={on} onChange={e => set(e.target.checked)} className="w-5 h-5 accent-indigo-700" />
    </label>
  );
  const info = (label: string, value?: React.ReactNode) => (
    <div className="flex justify-between items-center gap-4 py-2 border-b border-slate-100 last:border-0 text-sm">
      <span className="text-slate-500">{label}</span>
      <span className="font-semibold text-slate-900 text-right break-all">{value || '—'}</span>
    </div>
  );

  const exportCsv = (type: 'transactions' | 'parties') => run(async () => {
    const csv = await api.exportShopData(type);
    const filename = `yorledger-${type}-${new Date().toISOString().slice(0, 10)}.csv`;
    await shareFile(new Blob(['\ufeff' + csv], { type: 'text/csv;charset=utf-8' }), filename, type);
    const entry: BackupHistoryEntry = {
      id: `bk_${Date.now()}`,
      createdAt: new Date().toISOString(),
      kind: type === 'transactions' ? 'CSV_TX' : 'CSV_PARTIES',
      status: 'SUCCESS',
      summary: `Exported ${filename}`
    };
    recordBackupHistory(entry);
    setBackupHistory(loadBackupHistory());
  });

  const exportJsonSnapshot = () => run(async () => {
    const [bills, partyData] = await Promise.all([api.getAllBills(), api.getParties()]);
    const payload = {
      format: 'yorledger-backup-v1',
      exportedAt: new Date().toISOString(),
      appVersion: INSTALLED_VERSION,
      shopId: shop?.id ?? '',
      shopName: shop?.name ?? '',
      billsCount: bills.length,
      partiesCount: partyData.parties.length,
      parties: partyData.parties,
      bills
    };
    const body = JSON.stringify(payload);
    const envelope = JSON.stringify({ ...payload, checksum: computeChecksum(body) }, null, 2);
    const filename = `yorledger-backup-${new Date().toISOString().slice(0, 10)}.json`;
    await shareFile(new Blob([envelope], { type: 'application/json;charset=utf-8' }), filename, 'backup');
    const entry: BackupHistoryEntry = {
      id: `bk_${Date.now()}`,
      createdAt: new Date().toISOString(),
      kind: 'JSON_SNAPSHOT',
      status: 'SUCCESS',
      summary: `${bills.length} bills, ${partyData.parties.length} parties`
    };
    recordBackupHistory(entry);
    setBackupHistory(loadBackupHistory());
  });

  const handleVerifyBackupFile = async (file: File) => {
    setVerifyReport(null);
    try {
      const text = await file.text();
      const parsed = JSON.parse(text);
      if (parsed?.format !== 'yorledger-backup-v1' || !Array.isArray(parsed.bills) || !Array.isArray(parsed.parties)) {
        setVerifyReport({ ok: false, text: 'Unrecognized backup file format. Expected yorledger-backup-v1 JSON.' });
        return;
      }
      const { checksum, ...rest } = parsed;
      const expected = computeChecksum(JSON.stringify(rest));
      if (checksum !== expected) {
        setVerifyReport({ ok: false, text: 'Integrity check failed: file checksum mismatch (file may be modified or corrupted).' });
        return;
      }
      setVerifyReport({
        ok: true,
        text: `Verified backup (${parsed.shopName || 'Shop'}): ${parsed.bills.length} bills, ${parsed.parties.length} parties, exported ${new Date(parsed.exportedAt).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' })}. Existing live data was not modified.`
      });
    } catch {
      setVerifyReport({ ok: false, text: 'Could not parse backup file as valid JSON.' });
    }
  };

  const statusCls = shop?.status === 'APPROVED'
    ? 'bg-emerald-100 text-emerald-800'
    : shop?.status === 'REJECTED'
      ? 'bg-rose-100 text-rose-800'
      : 'bg-amber-100 text-amber-900';

  const currentSectionDef = useMemo(
    () => ALL_SECTIONS.find(s => s.id === section) ?? ALL_SECTIONS[0],
    [section]
  );

  const releases: ReleaseEntry[] = manifest?.releases ?? [];
  const updateAvailable = appUpdate?.status === 'update_available' || appUpdate?.status === 'update_required';

  const renderUpdateStatusBadge = () => {
    if (!appUpdate) return null;
    switch (appUpdate.status) {
      case 'offline':
        return <span className="px-2.5 py-0.5 rounded-full bg-amber-100 text-amber-900 text-xs font-bold">Offline</span>;
      case 'checking':
        return <span className="px-2.5 py-0.5 rounded-full bg-slate-100 text-slate-700 text-xs font-bold">Checking…</span>;
      case 'update_required':
        return <span className="px-2.5 py-0.5 rounded-full bg-rose-100 text-rose-800 text-xs font-bold">Update required</span>;
      case 'update_available':
        return <span className="px-2.5 py-0.5 rounded-full bg-indigo-100 text-indigo-800 text-xs font-bold">Update available</span>;
      case 'error':
        return <span className="px-2.5 py-0.5 rounded-full bg-rose-100 text-rose-800 text-xs font-bold">Update check failed</span>;
      default:
        return <span className="px-2.5 py-0.5 rounded-full bg-emerald-100 text-emerald-800 text-xs font-bold">Up to date</span>;
    }
  };

  // View A: Standalone Shop Profile (hides Settings sidebar and Settings heading)
  if (section === 'profile') {
    return (
      <div className="md:flex-1 md:min-h-0 md:overflow-y-auto pr-0.5">
        {!data ? (
          <div className="p-8 flex justify-center">
            <Loader2 className="w-7 h-7 animate-spin text-slate-400" />
          </div>
        ) : (
          <ShopProfileSection
            shop={data.shop}
            fallbackLogoUrl={inv?.logo_data_url}
            onOpenSettings={() => navigate('/settings?section=bank&from=profile')}
            onProfileSaved={async updated => {
              setData(d => (d ? { ...d, shop: updated } : d));
              await refreshSession();
            }}
            onLogoSynced={async logoUrl => {
              if (!logoUrl && inv?.logo_data_url) {
                const r = await api.updateInvoiceSettings({ logo_data_url: null });
                setInv(r.invoice_settings);
              }
            }}
          />
        )}
      </div>
    );
  }

  // View B: Complete Settings with sidebar
  return (
    <div className="md:flex-1 md:min-h-0 flex flex-col gap-3 md:overflow-hidden">
      <div className="shrink-0 flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-3">
          {fromProfile && (
            <button
              type="button"
              data-testid="back-to-profile-btn"
              onClick={() => navigate('/settings?section=profile')}
              className="h-9 px-3 rounded-xl border border-slate-300 bg-white hover:bg-slate-50 text-xs font-bold text-slate-700 inline-flex items-center gap-1.5"
            >
              <ArrowLeft className="w-3.5 h-3.5" /> Profile
            </button>
          )}
          <div>
            <h1 className="text-xl sm:text-2xl font-bold text-slate-900">{t('nav_settings')}</h1>
            <p className="text-xs text-slate-500">ERP administration, business rules, data management &amp; release updates</p>
          </div>
        </div>
        <span className="text-xs font-mono px-2.5 py-1 rounded-lg bg-slate-100 border border-slate-200 text-slate-700">
          v{INSTALLED_VERSION} · {INSTALLED_CHANNEL}
        </span>
      </div>

      <div className="md:flex-1 md:min-h-0 flex flex-col md:grid md:grid-cols-[17rem_1fr] md:gap-5 md:overflow-hidden">
        {/* Grouped ERP Sidebar Navigation */}
        <nav className="shrink-0 flex md:flex-col gap-2 overflow-x-auto md:overflow-y-auto pb-2 md:pb-4 -mx-1 px-1" aria-label="Settings sections">
          {SECTION_GROUPS.map(g => (
            <div key={g.group} className="flex md:flex-col gap-1 shrink-0">
              <p className="hidden md:block px-2.5 pt-2 pb-1 text-[10px] font-bold uppercase tracking-wider text-slate-400">
                {g.group}. {g.title}
              </p>
              {g.items.map(s => (
                <button
                  key={s.id}
                  type="button"
                  data-testid={`settings-nav-${s.id}`}
                  onClick={() => selectSection(s.id)}
                  className={`shrink-0 h-10 px-3 rounded-xl text-xs sm:text-sm font-semibold flex items-center justify-between gap-2 text-left transition-colors ${
                    section === s.id
                      ? 'bg-indigo-700 text-white shadow-sm'
                      : 'bg-white border border-slate-200 text-slate-700 hover:bg-slate-50'
                  }`}
                >
                  <span className="flex items-center gap-2 truncate">
                    <s.icon className="w-4 h-4 shrink-0" />
                    <span className="truncate">{s.label ?? t(s.key as any)}</span>
                  </span>
                  {s.id === 'update' && updateAvailable && (
                    <span className="w-2 h-2 rounded-full bg-amber-400 shrink-0" title="Update available" />
                  )}
                </button>
              ))}
            </div>
          ))}
        </nav>

        <div className="md:flex-1 md:min-h-0 md:overflow-y-auto mt-1 md:mt-0 rounded-2xl bg-white border border-slate-200 p-4 sm:p-6 space-y-5">
          <div className="flex items-center justify-between gap-2 pb-3 border-b border-slate-100">
            <div>
              <p className="text-[11px] font-bold uppercase tracking-wider text-indigo-600">
                {SECTION_GROUPS.find(g => g.group === currentSectionDef.group)?.title}
              </p>
              <h2 className="text-lg sm:text-xl font-bold text-slate-900">
                {currentSectionDef.label ?? t(currentSectionDef.key as any)}
              </h2>
            </div>
          </div>

          {msg && (
            <p className={`p-3 rounded-xl text-sm flex items-center gap-2 ${msg.ok ? 'bg-emerald-50 text-emerald-800 border border-emerald-200' : 'bg-rose-50 text-rose-800 border border-rose-200'}`}>
              {msg.ok && <CheckCircle2 className="w-4 h-4 shrink-0" />} {msg.text}
            </p>
          )}
          {!data && <Loader2 className="w-7 h-7 animate-spin text-slate-400" />}

          {/* A1a. Bank Details */}
          {data && inv && section === 'bank' && (
            <div className="space-y-4" data-testid="bank-details-section">
              <p className="text-xs text-slate-600">
                Configure your shop&apos;s bank account details. Saved details appear automatically in the Bank Details box on generated sales invoice PDFs.
              </p>

              {hasConfiguredBankDetails(inv.bank_details) && !bankEditing ? (
                <div className="rounded-2xl border border-slate-200 bg-slate-50/70 p-4 space-y-3" data-testid="saved-bank-details-card">
                  <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-slate-200">
                    <span className="text-xs font-bold uppercase tracking-wider text-indigo-700">Saved Bank Details</span>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        data-testid="toggle-reveal-bank-account-btn"
                        onClick={() => setBankRevealed(r => !r)}
                        className="h-8 px-3 rounded-lg border border-slate-300 bg-white text-xs font-semibold text-slate-700 hover:bg-slate-50 inline-flex items-center gap-1.5"
                      >
                        {bankRevealed ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                        {bankRevealed ? 'Hide Account' : 'Reveal Account'}
                      </button>
                      <button
                        type="button"
                        data-testid="edit-bank-details-btn"
                        onClick={() => {
                          setBankDraft({
                            bank_name: inv.bank_details!.bank_name,
                            branch: inv.bank_details!.branch,
                            account_holder_name: inv.bank_details!.account_holder_name,
                            account_number: inv.bank_details!.account_number,
                            ifsc_code: inv.bank_details!.ifsc_code
                          });
                          setBankErrors({});
                          setBankEditing(true);
                        }}
                        className="h-8 px-3 rounded-lg bg-indigo-700 text-white text-xs font-bold hover:bg-indigo-800 inline-flex items-center gap-1.5"
                      >
                        <Edit2 className="w-3.5 h-3.5" /> Edit
                      </button>
                    </div>
                  </div>
                  <div className="divide-y divide-slate-200/80">
                    {info('Bank Name', inv.bank_details.bank_name)}
                    {info('Branch', inv.bank_details.branch)}
                    {info('Account Holder Name', inv.bank_details.account_holder_name)}
                    {info(
                      'Bank Account Number',
                      <span className="font-mono" data-testid="saved-bank-account-display">
                        {bankRevealed ? inv.bank_details.account_number : maskBankAccountNumber(inv.bank_details.account_number)}
                      </span>
                    )}
                    {info('IFSC Code', <span className="font-mono">{inv.bank_details.ifsc_code}</span>)}
                  </div>
                </div>
              ) : (
                <div className="space-y-4">
                  <div className="grid sm:grid-cols-2 gap-4">
                    <label className={lbl}>
                      Bank Name
                      <input
                        type="text"
                        data-testid="bank-name-input"
                        value={bankDraft.bank_name}
                        maxLength={120}
                        placeholder="e.g. State Bank of India"
                        onChange={e => {
                          setBankDraft({ ...bankDraft, bank_name: e.target.value });
                          if (bankErrors.bank_name) setBankErrors({ ...bankErrors, bank_name: '' });
                        }}
                        className={`${field} mt-1 ${bankErrors.bank_name ? 'border-rose-500' : ''}`}
                      />
                      {bankErrors.bank_name && <span className="block mt-1 text-xs font-medium text-rose-600">{bankErrors.bank_name}</span>}
                    </label>
                    <label className={lbl}>
                      Branch
                      <input
                        type="text"
                        data-testid="bank-branch-input"
                        value={bankDraft.branch}
                        maxLength={120}
                        placeholder="e.g. Dharmavaram Main"
                        onChange={e => {
                          setBankDraft({ ...bankDraft, branch: e.target.value });
                          if (bankErrors.branch) setBankErrors({ ...bankErrors, branch: '' });
                        }}
                        className={`${field} mt-1 ${bankErrors.branch ? 'border-rose-500' : ''}`}
                      />
                      {bankErrors.branch && <span className="block mt-1 text-xs font-medium text-rose-600">{bankErrors.branch}</span>}
                    </label>
                  </div>

                  <label className={lbl}>
                    Account Holder Name
                    <input
                      type="text"
                      data-testid="bank-holder-input"
                      value={bankDraft.account_holder_name}
                      maxLength={120}
                      placeholder="e.g. Sri Lakshmi Silks"
                      onChange={e => {
                        setBankDraft({ ...bankDraft, account_holder_name: e.target.value });
                        if (bankErrors.account_holder_name) setBankErrors({ ...bankErrors, account_holder_name: '' });
                      }}
                      className={`${field} mt-1 ${bankErrors.account_holder_name ? 'border-rose-500' : ''}`}
                    />
                    {bankErrors.account_holder_name && <span className="block mt-1 text-xs font-medium text-rose-600">{bankErrors.account_holder_name}</span>}
                  </label>

                  <div className="grid sm:grid-cols-2 gap-4">
                    <label className={lbl}>
                      Bank Account Number
                      <input
                        type="text"
                        inputMode="numeric"
                        data-testid="bank-account-input"
                        value={bankDraft.account_number}
                        maxLength={18}
                        placeholder="9 to 18 digit account number"
                        onChange={e => {
                          setBankDraft({ ...bankDraft, account_number: e.target.value.replace(/\s+/g, '') });
                          if (bankErrors.account_number) setBankErrors({ ...bankErrors, account_number: '' });
                        }}
                        className={`${field} mt-1 font-mono ${bankErrors.account_number ? 'border-rose-500' : ''}`}
                      />
                      {bankErrors.account_number && <span className="block mt-1 text-xs font-medium text-rose-600">{bankErrors.account_number}</span>}
                    </label>
                    <label className={lbl}>
                      IFSC Code
                      <input
                        type="text"
                        data-testid="bank-ifsc-input"
                        value={bankDraft.ifsc_code}
                        maxLength={11}
                        placeholder="e.g. SBIN0001234"
                        onChange={e => {
                          setBankDraft({ ...bankDraft, ifsc_code: normalizeIfscCode(e.target.value) });
                          if (bankErrors.ifsc_code) setBankErrors({ ...bankErrors, ifsc_code: '' });
                        }}
                        className={`${field} mt-1 font-mono uppercase ${bankErrors.ifsc_code ? 'border-rose-500' : ''}`}
                      />
                      {bankErrors.ifsc_code && <span className="block mt-1 text-xs font-medium text-rose-600">{bankErrors.ifsc_code}</span>}
                    </label>
                  </div>

                  <div className="flex flex-wrap items-center gap-3">
                    <button
                      type="button"
                      data-testid="save-bank-details-btn"
                      disabled={busy}
                      onClick={() => {
                        const res = validateBankDetails(bankDraft);
                        if (!res.valid || !res.normalized) {
                          setBankErrors(res.errors);
                          setMsg({ ok: false, text: 'Please fix the highlighted bank detail fields.' });
                          return;
                        }
                        setBankErrors({});
                        run(async () => {
                          const payload: BankDetails = {
                            ...res.normalized!,
                            updated_at: new Date().toISOString()
                          };
                          const updated = await api.updateInvoiceSettings({ bank_details: payload });
                          setInv(updated.invoice_settings);
                          setBankDraft(payload);
                          setBankEditing(false);
                          setBankRevealed(false);
                        });
                      }}
                      className="w-full sm:w-auto h-11 px-6 rounded-xl bg-indigo-700 hover:bg-indigo-800 text-white text-sm font-bold flex items-center justify-center gap-2 disabled:opacity-60 transition-colors"
                    >
                      {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : null}
                      Save Bank Details
                    </button>
                    {hasConfiguredBankDetails(inv.bank_details) && (
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => {
                          setBankErrors({});
                          setBankEditing(false);
                          setMsg(null);
                        }}
                        className="w-full sm:w-auto h-11 px-5 rounded-xl border border-slate-300 bg-white text-sm font-semibold text-slate-700 hover:bg-slate-50"
                      >
                        Cancel
                      </button>
                    )}
                  </div>
                </div>
              )}
            </div>
          )}

          {/* A1b. Partners (Transaction Collectors & Payers) */}
          {section === 'partners' && (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-xs text-slate-600">
                  Manage shop partners and authorized collectors for Got Money / Paid Money dropdowns. Adding a partner does not grant app login or admin permissions.
                </p>
                <div className="flex gap-2">
                  {partners && partners.length === 0 && (
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => run(() => api.ensureDefaultShopPartners())}
                      className="h-9 px-3 rounded-xl border border-indigo-300 bg-indigo-50 text-indigo-800 text-xs font-bold"
                    >
                      Add Default Partners
                    </button>
                  )}
                  <button
                    type="button"
                    data-testid="add-partner-btn"
                    onClick={() => {
                      setEditingPartner(null);
                      setPartnerDraft({ name: '', phone: '', role: 'PARTNER' });
                      setPartnerFormOpen(true);
                    }}
                    className="h-9 px-3.5 rounded-xl bg-indigo-700 hover:bg-indigo-800 text-white text-xs font-bold inline-flex items-center gap-1.5"
                  >
                    <Plus className="w-4 h-4" /> Add Partner
                  </button>
                </div>
              </div>

              {partnerFormOpen && (
                <div className="rounded-xl border border-indigo-200 bg-indigo-50/40 p-4 space-y-3" data-testid="partner-form">
                  <p className="text-sm font-bold text-slate-900">
                    {editingPartner ? `Edit Partner: ${editingPartner.name}` : 'Add New Partner'}
                  </p>
                  <div className="grid sm:grid-cols-3 gap-3">
                    <label className={lbl}>
                      Partner Name *
                      <input
                        data-testid="partner-name-input"
                        value={partnerDraft.name}
                        onChange={e => setPartnerDraft({ ...partnerDraft, name: e.target.value })}
                        placeholder="e.g. Madhu"
                        className={`${field} mt-1`}
                      />
                    </label>
                    <label className={lbl}>
                      Contact Number (optional)
                      <input
                        data-testid="partner-phone-input"
                        inputMode="tel"
                        value={partnerDraft.phone}
                        onChange={e => setPartnerDraft({ ...partnerDraft, phone: e.target.value.replace(/\D/g, '').slice(0, 10) })}
                        placeholder="10-digit mobile"
                        className={`${field} mt-1`}
                      />
                    </label>
                    <label className={lbl}>
                      Role
                      <select
                        data-testid="partner-role-select"
                        value={partnerDraft.role}
                        onChange={e => setPartnerDraft({ ...partnerDraft, role: e.target.value as ShopPartnerRole })}
                        className={`${field} mt-1`}
                      >
                        <option value="OWNER">Owner</option>
                        <option value="PARTNER">Partner</option>
                        <option value="AUTHORIZED_COLLECTOR">Authorized Collector</option>
                      </select>
                    </label>
                  </div>
                  <div className="flex gap-2 justify-end">
                    <button
                      type="button"
                      onClick={() => { setPartnerFormOpen(false); setEditingPartner(null); }}
                      className="h-9 px-3 rounded-xl border border-slate-300 bg-white text-xs font-semibold text-slate-700"
                    >
                      Cancel
                    </button>
                    <button
                      type="button"
                      data-testid="save-partner-btn"
                      disabled={busy}
                      onClick={() =>
                        run(async () => {
                          if (editingPartner) {
                            await api.updateShopPartner(editingPartner.id, {
                              name: partnerDraft.name,
                              phone: partnerDraft.phone || null,
                              role: partnerDraft.role
                            });
                          } else {
                            await api.createShopPartner({
                              name: partnerDraft.name,
                              phone: partnerDraft.phone || null,
                              role: partnerDraft.role
                            });
                          }
                          setPartnerFormOpen(false);
                          setEditingPartner(null);
                        })
                      }
                      className="h-9 px-4 rounded-xl bg-indigo-700 text-white text-xs font-bold"
                    >
                      {editingPartner ? 'Save Changes' : 'Save Partner'}
                    </button>
                  </div>
                </div>
              )}

              <div className="rounded-xl border border-slate-200 overflow-x-auto">
                <table className="w-full text-left border-collapse text-xs" data-testid="partners-table">
                  <thead className="bg-slate-50 border-b border-slate-200 text-[11px] font-bold uppercase text-slate-500">
                    <tr>
                      <th className="px-3 py-2.5">Partner Name</th>
                      <th className="px-3 py-2.5">Contact</th>
                      <th className="px-3 py-2.5">Role</th>
                      <th className="px-3 py-2.5">Status</th>
                      <th className="px-3 py-2.5">Date Added</th>
                      <th className="px-3 py-2.5 text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200 text-slate-800">
                    {(partners ?? []).map(p => (
                      <tr key={p.id} className="hover:bg-slate-50/70">
                        <td className="px-3 py-2.5 font-semibold text-slate-900">{p.name}</td>
                        <td className="px-3 py-2.5 text-slate-600">{p.phone || '—'}</td>
                        <td className="px-3 py-2.5 text-slate-600">
                          {p.role === 'OWNER' ? 'Owner' : p.role === 'AUTHORIZED_COLLECTOR' ? 'Authorized Collector' : 'Partner'}
                        </td>
                        <td className="px-3 py-2.5">
                          <span className={`px-2 py-0.5 rounded-full text-[11px] font-bold ${p.active ? 'bg-emerald-100 text-emerald-800' : 'bg-slate-100 text-slate-600'}`}>
                            {p.active ? 'Active' : 'Inactive'}
                          </span>
                        </td>
                        <td className="px-3 py-2.5 text-slate-500">{p.created_at ? fmtDate(p.created_at.slice(0, 10)) : '—'}</td>
                        <td className="px-3 py-2.5 text-right whitespace-nowrap">
                          <div className="inline-flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => {
                                setEditingPartner(p);
                                setPartnerDraft({ name: p.name, phone: p.phone ?? '', role: p.role });
                                setPartnerFormOpen(true);
                              }}
                              className="h-7 px-2 rounded-lg border border-slate-200 bg-white text-slate-700 font-semibold hover:bg-slate-50 inline-flex items-center gap-1"
                            >
                              <Edit2 className="w-3 h-3" /> Edit
                            </button>
                            <button
                              type="button"
                              onClick={() => run(() => api.setShopPartnerActive(p.id, !p.active))}
                              className={`h-7 px-2 rounded-lg font-semibold border ${
                                p.active
                                  ? 'border-amber-200 bg-amber-50 text-amber-800 hover:bg-amber-100'
                                  : 'border-emerald-200 bg-emerald-50 text-emerald-800 hover:bg-emerald-100'
                              }`}
                            >
                              {p.active ? 'Deactivate' : 'Activate'}
                            </button>
                            <button
                              type="button"
                              onClick={() => navigate(`/reports?r=partners&partner=${p.id}`)}
                              className="h-7 px-2 rounded-lg border border-indigo-200 bg-indigo-50 text-indigo-700 font-semibold hover:bg-indigo-100"
                            >
                              History
                            </button>
                          </div>
                        </td>
                      </tr>
                    ))}
                    {partners && partners.length === 0 && (
                      <tr>
                        <td colSpan={6} className="px-3 py-6 text-center text-slate-500">
                          No partners configured yet.
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* A2. GST & Tax */}
          {data && section === 'gst' && (
            <div className="space-y-4">
              {info(t('gst_registration'), t('gst_registered'))}
              {info(t('gstin'), <span className="font-mono">{data.shop.gstin}</span>)}
              {info(t('registered_name'), data.shop.name)}
              {info(t('state'), `${getStateByCode(data.shop.state_code)?.name ?? ''} (${data.shop.state_code})`)}
              <p className="text-xs text-slate-500">{t('name_needs_review')}</p>
              <label className={lbl}>{t('default_gst')}
                <select value={gstRate} onChange={e => setGstRate(e.target.value)} className={`${field} mt-1`}>
                  {['0', '5', '12', '18', '28'].map(r => <option key={r} value={r}>{r}%</option>)}
                </select>
              </label>
              <p className="text-xs text-slate-600">{t('default_gst_hint')}</p>
              <p className="p-3 rounded-xl bg-slate-50 border border-slate-200 text-xs text-slate-700">{t('tax_rule_hint')}</p>
              {saveBtn(() => run(async () => { await api.updateGSTSettings({ default_gst_bp: Math.round(Number(gstRate) * 100) }); await refreshSession(); }))}
            </div>
          )}

          {/* A3. Invoice Settings */}
          {inv && section === 'invoice' && (
            <div className="space-y-4">
              <div className="grid sm:grid-cols-2 gap-4">
                <label className={lbl}>{t('invoice_prefix')}<input value={inv.invoice_prefix} maxLength={10} onChange={e => setInv({ ...inv, invoice_prefix: e.target.value })} className={`${field} mt-1`} /></label>
                <label className={lbl}>{t('next_number')}<input inputMode="numeric" value={inv.suggested_next_number || ''} onChange={e => setInv({ ...inv, suggested_next_number: Number(e.target.value.replace(/\D/g, '')) || 1 })} className={`${field} mt-1`} /></label>
              </div>
              <p className="text-xs text-slate-500">{t('prefix_hint')}</p>
              <label className={lbl}>{t('date_display')}
                <select value={inv.date_format} onChange={e => setInv({ ...inv, date_format: e.target.value })} className={`${field} mt-1`}>
                  {DATE_FORMATS.map(f => <option key={f} value={f}>{f}</option>)}
                </select>
              </label>
              <div>
                {toggle(t('show_logo'), inv.show_logo, v => setInv({ ...inv, show_logo: v }))}
                {toggle(t('show_gstin'), inv.show_gstin, v => setInv({ ...inv, show_gstin: v }))}
                {toggle(t('show_tax_breakdown'), inv.show_tax_breakdown, v => setInv({ ...inv, show_tax_breakdown: v }))}
              </div>
              <label className={lbl}>{t('footer_text')}<textarea rows={2} value={inv.invoice_footer} onChange={e => setInv({ ...inv, invoice_footer: e.target.value })} className={`${field} mt-1 h-auto py-2`} /></label>
              <label className={lbl}>{t('terms')}<textarea rows={3} value={inv.terms_and_conditions} onChange={e => setInv({ ...inv, terms_and_conditions: e.target.value })} className={`${field} mt-1 h-auto py-2`} /></label>
              {saveBtn(() => run(async () => { const { logo_data_url: _l, ...rest } = inv; setInv((await api.updateInvoiceSettings(rest)).invoice_settings); }))}
            </div>
          )}

          {/* A4. Invoice Watermark */}
          {inv && section === 'watermark' && (
            <div className="space-y-4">
              <p className="text-xs text-slate-600">
                Upload your shop logo (PNG, JPG, or SVG, max 2 MB) to print a subtle watermark behind every page of invoice PDFs.
              </p>
              <input
                ref={watermarkInput}
                type="file"
                accept="image/png,image/jpeg,image/svg+xml"
                className="hidden"
                onChange={e => {
                  const f = e.target.files?.[0];
                  e.target.value = '';
                  if (f) run(async () => setInv((await api.uploadWatermark(f)).invoice_settings));
                }}
              />
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => watermarkInput.current?.click()}
                  className="h-10 px-4 rounded-xl bg-indigo-700 text-white text-xs font-bold inline-flex items-center gap-2"
                >
                  <ImagePlus className="w-4 h-4" />
                  {inv.watermark_data_url || inv.watermark_url ? 'Replace logo' : 'Upload logo'}
                </button>
                {(inv.watermark_data_url || inv.watermark_url) && (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => run(async () => setInv((await api.removeWatermark()).invoice_settings))}
                    className="h-10 px-4 rounded-xl border border-rose-200 bg-rose-50 text-rose-700 text-xs font-semibold inline-flex items-center gap-1.5"
                  >
                    <Trash2 className="w-4 h-4" /> Remove logo
                  </button>
                )}
              </div>

              {toggle(
                'Show watermark on invoices',
                Boolean(inv.watermark_enabled),
                v => setInv({ ...inv, watermark_enabled: v })
              )}

              <div className="grid sm:grid-cols-3 gap-4">
                <label className={lbl}>
                  Opacity ({Math.round((inv.watermark_opacity ?? 0.1) * 100)}%)
                  <input
                    type="range"
                    min={5}
                    max={30}
                    step={1}
                    value={Math.round((inv.watermark_opacity ?? 0.1) * 100)}
                    onChange={e => setInv({ ...inv, watermark_opacity: Number(e.target.value) / 100 })}
                    className="mt-2 w-full accent-indigo-700"
                  />
                </label>
                <label className={lbl}>
                  Size
                  <select
                    value={inv.watermark_size ?? 'MEDIUM'}
                    onChange={e => setInv({ ...inv, watermark_size: e.target.value as WatermarkSize })}
                    className={`${field} mt-1`}
                  >
                    <option value="SMALL">Small</option>
                    <option value="MEDIUM">Medium</option>
                    <option value="LARGE">Large</option>
                  </select>
                </label>
                <label className={lbl}>
                  Position
                  <select
                    value={inv.watermark_position ?? 'CENTER'}
                    onChange={e => setInv({ ...inv, watermark_position: e.target.value as WatermarkPosition })}
                    className={`${field} mt-1`}
                  >
                    <option value="CENTER">Center</option>
                    <option value="DIAGONAL">Diagonal</option>
                    <option value="BOTTOM_RIGHT">Bottom-right</option>
                  </select>
                </label>
              </div>

              <div className="space-y-1.5">
                <p className="text-xs font-bold text-slate-500">Live invoice preview</p>
                <div className="relative h-60 rounded-2xl border border-slate-300 bg-white p-4 overflow-hidden select-none">
                  {inv.watermark_enabled && (inv.watermark_data_url || inv.watermark_url) && (
                    <img
                      src={(inv.watermark_data_url || inv.watermark_url)!}
                      alt="Watermark preview"
                      style={{
                        opacity: inv.watermark_opacity ?? 0.1,
                        transform: inv.watermark_position === 'DIAGONAL' ? 'rotate(-35deg)' : undefined
                      }}
                      className={`pointer-events-none object-contain absolute ${
                        inv.watermark_size === 'SMALL' ? 'w-20 h-20' : inv.watermark_size === 'LARGE' ? 'w-44 h-44' : 'w-32 h-32'
                      } ${
                        inv.watermark_position === 'BOTTOM_RIGHT'
                          ? 'right-4 bottom-4'
                          : 'left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2'
                      }`}
                    />
                  )}
                  <div className="relative z-10 text-xs text-slate-700 space-y-2">
                    <p className="text-center font-bold text-slate-900">TAX INVOICE</p>
                    <div className="flex justify-between border-b border-slate-200 pb-2">
                      <div>
                        <p className="font-bold text-slate-900">{shop?.name ?? 'Your Shop'}</p>
                        <p className="text-[11px] text-slate-500">GSTIN: {shop?.gstin}</p>
                      </div>
                      <div className="text-right text-[11px]">
                        <p>Invoice No: 101</p>
                        <p>Date: {fmtDate(INSTALLED_BUILD_DATE || '2026-12-19')}</p>
                      </div>
                    </div>
                    <div className="pt-2 space-y-1">
                      <div className="flex justify-between bg-indigo-50 px-2 py-1 font-bold">
                        <span>Item</span><span>Total</span>
                      </div>
                      <div className="flex justify-between px-2">
                        <span>Kanchipuram Pure Silk Saree × 2</span><span>Rs. 25,000.00</span>
                      </div>
                    </div>
                  </div>
                </div>
              </div>

              <div className="p-3.5 rounded-2xl border border-indigo-200 bg-indigo-50/60 flex flex-wrap items-center justify-between gap-3">
                <div>
                  <p className="text-sm font-bold text-slate-900">Invoice designer</p>
                  <p className="text-xs text-slate-600">Customize watermark, authorised signature, QR code, and live A4 PDF layout.</p>
                </div>
                <a
                  href="#/settings/invoice-designer"
                  className="h-9 px-4 rounded-xl bg-indigo-600 text-white text-xs font-bold hover:bg-indigo-700 inline-flex items-center"
                >
                  Customize PDF
                </a>
              </div>

              {saveBtn(() =>
                run(async () => {
                  const res = await api.updateInvoiceSettings({
                    watermark_enabled: Boolean(inv.watermark_enabled),
                    watermark_opacity: inv.watermark_opacity ?? 0.1,
                    watermark_size: inv.watermark_size ?? 'MEDIUM',
                    watermark_position: inv.watermark_position ?? 'CENTER'
                  });
                  setInv(res.invoice_settings);
                })
              )}
            </div>
          )}

          {/* B. Account & Security */}
          {section === 'applock' && <AppLockSettingsSection />}

          {section === 'account' && (
            <div className="space-y-4">
              <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-3 space-y-1">
                {info(t('owner_name'), shop?.owner_name)}
                {info(t('login_email'), user?.email)}
                {info('Role', user?.role ?? 'OWNER')}
                {info('Email verified', auth.currentUser?.emailVerified ? 'Verified' : 'Pending verification')}
                {info(
                  t('last_sign_in'),
                  auth.currentUser?.metadata.lastSignInTime
                    ? new Date(auth.currentUser.metadata.lastSignInTime).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' })
                    : '—'
                )}
              </div>
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() =>
                    run(async () => {
                      if (!user?.email) throw new Error('No email address is linked to this account.');
                      await sendResetEmail(user.email);
                      setMsg({ ok: true, text: t('reset_sent') });
                    })
                  }
                  className="h-10 px-4 rounded-xl border border-indigo-300 text-indigo-800 text-xs font-bold hover:bg-indigo-50"
                >
                  {t('send_reset')}
                </button>
                <button
                  type="button"
                  onClick={async () => { await logout(); navigate('/login'); }}
                  className="h-10 px-4 rounded-xl border border-rose-200 bg-rose-50 text-rose-700 text-xs font-bold inline-flex items-center gap-1.5"
                >
                  <LogOut className="w-4 h-4" /> {t('logout')}
                </button>
              </div>
            </div>
          )}

          {/* C1. Application Preferences */}
          {section === 'prefs' && (
            <div className="space-y-4">
              {info(t('currency'), 'INR (₹) — Indian numbering (Lakhs / Crores)')}
              {info(t('time_zone'), 'Asia/Kolkata (IST)')}
              <label className={lbl}>{t('language')}
                <select value={lang} onChange={e => { setLang(e.target.value as Lang); savePrefs({ language: e.target.value }); }} className={`${field} mt-1`}>
                  {LANGUAGES.map(l => <option key={l.code} value={l.code}>{l.label}</option>)}
                </select>
              </label>
              <label className={lbl}>{t('date_display')}
                <select value={dateFormat} onChange={e => { setDateFormat(e.target.value as DateFormat); savePrefs({ date_format: e.target.value }); }} className={`${field} mt-1`}>
                  {DATE_FORMATS.map(f => <option key={f} value={f}>{f} · {formatDate('2026-11-07', f)}</option>)}
                </select>
              </label>
              <label className={lbl}>{t('theme')}
                <select value={theme} onChange={e => { setTheme(e.target.value as Theme); savePrefs({ theme: e.target.value as Theme }); }} className={`${field} mt-1`}>
                  <option value="light">{t('theme_light')}</option><option value="dark">{t('theme_dark')}</option><option value="system">{t('theme_system')}</option>
                </select>
              </label>
              <label className={lbl}>{t('landing_page')}
                <select value={landing} onChange={e => { setLanding(e.target.value); savePrefs({ default_landing_page: e.target.value }); }} className={`${field} mt-1`}>
                  {LANDING_PAGES.map(p => <option key={p} value={p}>{t(({ '/dashboard': 'nav_home', '/ledger': 'nav_ledger', '/dues': 'nav_dues', '/history': 'nav_history', '/parties': 'nav_parties' } as const)[p])}</option>)}
                </select>
              </label>
            </div>
          )}

          {/* C2. Notifications */}
          {notif && section === 'notifications' && (
            <div className="space-y-4">
              <div>
                {toggle(t('due_reminders_on'), notif.due_reminders, v => setNotif({ ...notif, due_reminders: v }))}
                {toggle('Overdue bill alerts', notif.overdue_alerts ?? true, v => setNotif({ ...notif, overdue_alerts: v }))}
                {toggle('Low & out-of-stock alerts', notif.stock_alerts ?? true, v => setNotif({ ...notif, stock_alerts: v }))}
                {toggle('Job Work due alerts', notif.job_work_alerts ?? true, v => setNotif({ ...notif, job_work_alerts: v }))}
                {toggle('Application update alerts', notif.app_update_alerts ?? true, v => setNotif({ ...notif, app_update_alerts: v }))}
                {toggle(t('device_notifications'), notif.push_notifications, v => setNotif({ ...notif, push_notifications: v }))}
                {toggle(t('in_app_notices'), notif.in_app_notifications, v => setNotif({ ...notif, in_app_notifications: v }))}
              </div>
              <p className="text-[11px] text-slate-500">
                Critical shop verification and security notices remain active regardless of preference toggles.
              </p>
              <label className={lbl}>{t('default_lead')}
                <select value={notif.reminder_lead_time_days} onChange={e => setNotif({ ...notif, reminder_lead_time_days: Number(e.target.value) as 0 | 1 | 3 | 7 })} className={`${field} mt-1`}>
                  <option value={0}>{t('on_the_day')}</option><option value={1}>{t('one_day_before')}</option>
                  <option value={3}>{t('days_before', { n: 3 })}</option><option value={7}>{t('days_before', { n: 7 })}</option>
                </select>
              </label>
              <p className="text-xs text-slate-600">{t('reminder_time')}</p>
              {saveBtn(() => run(async () => setNotif((await api.updateNotificationSettings(notif)).notification_settings)))}
            </div>
          )}

          {/* D. Data Management */}
          {section === 'backup' && (
            <div className="space-y-4">
              <div className="grid sm:grid-cols-3 gap-2">
                <button
                  type="button"
                  onClick={exportJsonSnapshot}
                  disabled={busy}
                  className="h-11 px-3 rounded-xl bg-indigo-700 hover:bg-indigo-800 text-white text-xs font-bold flex items-center justify-center gap-1.5"
                >
                  <Download className="w-4 h-4" /> Full JSON Backup
                </button>
                <button
                  type="button"
                  onClick={() => exportCsv('transactions')}
                  disabled={busy}
                  className="h-11 px-3 rounded-xl border border-indigo-300 bg-indigo-50 text-indigo-800 text-xs font-bold flex items-center justify-center gap-1.5"
                >
                  <Download className="w-4 h-4" /> {t('export_transactions')}
                </button>
                <button
                  type="button"
                  onClick={() => exportCsv('parties')}
                  disabled={busy}
                  className="h-11 px-3 rounded-xl border border-indigo-300 bg-indigo-50 text-indigo-800 text-xs font-bold flex items-center justify-center gap-1.5"
                >
                  <Download className="w-4 h-4" /> {t('export_parties')}
                </button>
              </div>

              <div className="rounded-xl border border-slate-200 p-3.5 space-y-2 bg-slate-50/70">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <p className="text-xs font-bold text-slate-800 flex items-center gap-1.5">
                      <ShieldCheck className="w-4 h-4 text-emerald-700" /> Backup Integrity Verification
                    </p>
                    <p className="text-[11px] text-slate-500">
                      Verify checksum and structure of an exported JSON backup without modifying live Firestore data.
                    </p>
                  </div>
                  <input
                    ref={verifyInput}
                    type="file"
                    accept="application/json,.json"
                    className="hidden"
                    onChange={e => {
                      const f = e.target.files?.[0];
                      e.target.value = '';
                      if (f) handleVerifyBackupFile(f);
                    }}
                  />
                  <button
                    type="button"
                    onClick={() => verifyInput.current?.click()}
                    className="h-9 px-3 rounded-lg border border-slate-300 bg-white text-xs font-semibold text-slate-700 hover:bg-slate-50 inline-flex items-center gap-1.5"
                  >
                    <Upload className="w-3.5 h-3.5" /> Verify Backup File
                  </button>
                </div>
                {verifyReport && (
                  <p className={`p-2.5 rounded-lg text-xs ${verifyReport.ok ? 'bg-emerald-50 text-emerald-800 border border-emerald-200' : 'bg-rose-50 text-rose-800 border border-rose-200'}`}>
                    {verifyReport.text}
                  </p>
                )}
              </div>

              {backupHistory.length > 0 && (
                <div className="space-y-1.5">
                  <p className="text-xs font-bold text-slate-600">Recent Backup Activity (This Device)</p>
                  <div className="rounded-xl border border-slate-200 divide-y divide-slate-100">
                    {backupHistory.slice(0, 5).map(b => (
                      <div key={b.id} className="px-3 py-2 flex items-center justify-between gap-2 text-xs">
                        <div>
                          <span className="font-semibold text-slate-800">{b.summary}</span>
                          <span className="block text-[11px] text-slate-500">
                            {new Date(b.createdAt).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' })}
                          </span>
                        </div>
                        <span className="px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-800 text-[10px] font-bold">
                          {b.status}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              <button type="button" onClick={() => navigate('/reports')} className="w-full h-10 rounded-xl border border-slate-200 text-xs font-semibold hover:bg-slate-50">
                {t('open_reports_export')}
              </button>
              <p className="p-3 rounded-xl bg-amber-50 border border-amber-200 text-xs text-amber-900">{t('backup_info')}</p>
              <p className="text-xs text-slate-600">{t('privacy_info')}</p>
              <p className="text-xs text-slate-600">{t('retention_info')}</p>
            </div>
          )}

          {/* E1. App Update & Release Notes */}
          {section === 'update' && (
            <div className="space-y-5">
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div className="rounded-xl border border-slate-200 bg-slate-50 p-3">
                  <p className="text-[11px] font-bold uppercase text-slate-500">Current Version</p>
                  <p className="text-xl font-extrabold text-slate-900 mt-0.5" data-testid="update-current-version">
                    v{appUpdate?.installedVersion ?? INSTALLED_VERSION}
                  </p>
                </div>
                <div className="rounded-xl border border-slate-200 bg-slate-50 p-3">
                  <p className="text-[11px] font-bold uppercase text-slate-500">Latest Version</p>
                  <p className="text-xl font-extrabold text-indigo-700 mt-0.5" data-testid="update-latest-version">
                    {appUpdate?.latestVersion ? `v${appUpdate.latestVersion}` : '—'}
                  </p>
                </div>
                <div className="rounded-xl border border-slate-200 bg-slate-50 p-3 flex flex-col justify-between">
                  <p className="text-[11px] font-bold uppercase text-slate-500">Update Status</p>
                  <div className="mt-1" data-testid="update-status-badge">{renderUpdateStatusBadge()}</div>
                </div>
              </div>

              <div className="rounded-xl border border-slate-200 p-3 space-y-1">
                {info('Build Date', INSTALLED_BUILD_DATE ? fmtDate(INSTALLED_BUILD_DATE) : '—')}
                {info('Build Identifier', <span className="font-mono">{INSTALLED_BUILD_ID || '—'}</span>)}
                {info('Release Channel', INSTALLED_CHANNEL)}
                {info(
                  'Last Checked',
                  appUpdate?.lastCheckedAt
                    ? new Date(appUpdate.lastCheckedAt).toLocaleTimeString('en-IN', { timeZone: 'Asia/Kolkata' })
                    : 'Not checked yet'
                )}
              </div>

              {updateAvailable && (
                <div
                  className={`p-3.5 rounded-xl border space-y-1 ${
                    appUpdate?.status === 'update_required'
                      ? 'border-rose-300 bg-rose-50 text-rose-950'
                      : 'border-indigo-200 bg-indigo-50 text-indigo-950'
                  }`}
                  data-testid="update-available-card"
                >
                  <p className="text-sm font-bold flex items-center gap-1.5">
                    <Sparkles className={`w-4 h-4 ${appUpdate?.status === 'update_required' ? 'text-rose-700' : 'text-indigo-700'}`} />
                    {appUpdate?.status === 'update_required' ? 'Mandatory Update Required' : 'Update Available'}
                  </p>
                  <p className="text-xs">
                    Installed version: <b>v{INSTALLED_VERSION}</b> · Latest version: <b>v{appUpdate?.latestVersion ?? INSTALLED_VERSION}</b>
                  </p>
                  {manifest?.title && <p className="text-xs opacity-90">{manifest.title}</p>}
                  {appUpdate?.platform === 'android' && manifest?.platforms?.android?.sha256 && (
                    <p className="text-[11px] font-mono opacity-75 break-all">
                      APK SHA-256: {manifest.platforms.android.sha256}
                    </p>
                  )}
                  {appUpdate?.platform === 'windows' && manifest?.platforms?.windows?.sha256 && (
                    <p className="text-[11px] font-mono opacity-75 break-all">
                      EXE SHA-256: {manifest.platforms.windows.sha256}
                    </p>
                  )}
                </div>
              )}

              {appUpdate?.status === 'offline' && (
                <p className="p-3 rounded-xl bg-amber-50 border border-amber-200 text-xs text-amber-900">
                  You are currently offline. Connect to the internet to check for app updates.
                </p>
              )}
              {appUpdate?.error && (
                <p className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-xs text-rose-800 flex items-center gap-2">
                  <AlertTriangle className="w-4 h-4 shrink-0" /> {appUpdate.error}
                </p>
              )}

              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  data-testid="check-updates-btn"
                  onClick={() => checkForAppUpdates()}
                  disabled={appUpdate?.status === 'checking'}
                  className="h-10 px-4 rounded-xl bg-indigo-700 hover:bg-indigo-800 text-white text-xs font-bold inline-flex items-center gap-2 disabled:opacity-50"
                >
                  <RefreshCw className={`w-4 h-4 ${appUpdate?.status === 'checking' ? 'animate-spin' : ''}`} />
                  Check for Updates
                </button>
                {releases.length > 0 && (
                  <button
                    type="button"
                    onClick={() => releaseNotesRef.current?.scrollIntoView({ behavior: 'smooth' })}
                    className="h-10 px-4 rounded-xl border border-slate-300 bg-white text-slate-700 text-xs font-semibold hover:bg-slate-50"
                  >
                    View Release Notes
                  </button>
                )}
                {updateAvailable && (
                  <button
                    type="button"
                    data-testid="update-now-btn"
                    onClick={() => applyAppUpdate()}
                    className="h-10 px-4 rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-bold"
                  >
                    Update Now
                  </button>
                )}
                {appUpdate?.status === 'update_available' && !appUpdate.bannerDismissed && (
                  <button
                    type="button"
                    data-testid="remind-later-btn"
                    onClick={() => remindMeLater()}
                    className="h-10 px-4 rounded-xl border border-slate-300 bg-white text-slate-700 text-xs font-semibold hover:bg-slate-50"
                  >
                    Remind Me Later
                  </button>
                )}
                <button
                  type="button"
                  data-testid="clear-cache-btn"
                  onClick={() => clearAppCacheAndReload()}
                  className="h-10 px-4 rounded-xl border border-slate-300 bg-white text-slate-700 text-xs font-semibold hover:bg-slate-50"
                >
                  Clear Cache &amp; Reload
                </button>
              </div>

              {/* Release Notes & Version History */}
              {releases.length > 0 && (
                <div ref={releaseNotesRef} className="pt-3 border-t border-slate-200 space-y-2.5">
                  <h3 className="text-xs font-bold uppercase tracking-wider text-slate-500">
                    What&apos;s New &amp; Version History
                  </h3>
                  {releases.map(entry => {
                    const isOpen = expandedRelease === entry.version;
                    return (
                      <div key={entry.version} className="rounded-xl border border-slate-200 bg-slate-50/70 overflow-hidden">
                        <button
                          type="button"
                          onClick={() => setExpandedRelease(isOpen ? null : entry.version)}
                          className="w-full px-3.5 py-2.5 flex items-center justify-between gap-2 text-left hover:bg-slate-100/70"
                        >
                          <div className="min-w-0">
                            <p className="text-sm font-bold text-slate-900">
                              v{entry.version} · {entry.title}
                            </p>
                            <p className="text-[11px] text-slate-500">
                              Released {entry.releaseDate ? fmtDate(entry.releaseDate) : '—'}
                              {entry.buildId ? ` · Build ${entry.buildId}` : ''}
                            </p>
                          </div>
                          {isOpen ? <ChevronUp className="w-4 h-4 text-slate-500 shrink-0" /> : <ChevronDown className="w-4 h-4 text-slate-500 shrink-0" />}
                        </button>
                        {isOpen && (
                          <div className="px-3.5 pb-3 pt-1 border-t border-slate-200 bg-white space-y-2 text-xs text-slate-700">
                            {entry.features.length > 0 && (
                              <div>
                                <p className="font-bold text-indigo-700">New Features</p>
                                <ul className="list-disc pl-4 space-y-0.5 mt-0.5">
                                  {entry.features.map((f, i) => <li key={i}>{f}</li>)}
                                </ul>
                              </div>
                            )}
                            {entry.fixes.length > 0 && (
                              <div>
                                <p className="font-bold text-emerald-700">Bug Fixes</p>
                                <ul className="list-disc pl-4 space-y-0.5 mt-0.5">
                                  {entry.fixes.map((f, i) => <li key={i}>{f}</li>)}
                                </ul>
                              </div>
                            )}
                            {entry.improvements.length > 0 && (
                              <div>
                                <p className="font-bold text-slate-800">Improvements</p>
                                <ul className="list-disc pl-4 space-y-0.5 mt-0.5">
                                  {entry.improvements.map((f, i) => <li key={i}>{f}</li>)}
                                </ul>
                              </div>
                            )}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          {/* E1b. Feedback & Support */}
          {section === 'feedback' && <FeedbackSection />}

          {/* E2. About YorLedger */}
          {section === 'about' && (
            <div className="space-y-4">
              {info('YorLedger', t('tagline'))}
              {info(t('version'), `v${INSTALLED_VERSION}`)}
              {info('Build ID', INSTALLED_BUILD_ID || '—')}
              {info(t('developer'), 'Poelys')}
              {info(t('help_support'), (
                <span className="flex flex-col items-end">
                  {SUPPORT_PHONES.map(p => <a key={p} href={`tel:+91${p}`} className="text-indigo-700 underline">+91 {p.slice(0, 5)} {p.slice(5)}</a>)}
                </span>
              ))}
              <section><h3 className="text-sm font-bold text-slate-900">{t('terms_title')}</h3><p className="text-xs text-slate-700 mt-0.5">{t('terms_body')}</p></section>
              <section><h3 className="text-sm font-bold text-slate-900">{t('privacy_title')}</h3><p className="text-xs text-slate-700 mt-0.5">{t('privacy_info')}</p></section>
              <section>
                <h3 className="text-sm font-bold text-slate-900">{t('help_support')}</h3>
                <a href={`${REPO}/issues`} target="_blank" rel="noopener noreferrer" className="mt-1 inline-flex h-10 px-4 rounded-xl border border-slate-200 text-xs font-semibold items-center hover:bg-slate-50">{t('report_problem')}</a>
              </section>
              <p className="text-xs text-slate-500">{t('decision_APPROVED')}: {fmtDate(shop?.verified_at?.slice(0, 10))}</p>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
