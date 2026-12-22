import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Building2,
  Camera,
  CheckCircle2,
  Edit2,
  Globe,
  ImagePlus,
  Loader2,
  Lock,
  Mail,
  MapPin,
  Package,
  Phone,
  Settings,
  ShieldCheck,
  Star,
  Store,
  Trash2,
  X
} from 'lucide-react';
import {
  BUSINESS_CATEGORIES,
  BUSINESS_TYPES,
  MAX_GALLERY_ITEMS,
  Shop,
  ShopGalleryItem,
  StockItemSummary,
  UpdateShopProfilePayload,
  finishedStockStatus,
  getStateByCode,
  validateShopProfileUpdate
} from '@yorbalance/shared';
import { api } from '../../lib/api';
import { ShopProfileStats } from '../../lib/data/ledger';
import { uploadShopProfileImage } from '../../lib/image';
import { useLive } from '../../lib/useLiveData';
import { useFeature } from '../ui/FeatureGate';
import { useI18n } from '../../i18n';

interface ShopProfileSectionProps {
  shop: Shop;
  fallbackLogoUrl?: string | null;
  onProfileSaved: (updated: Shop) => Promise<void> | void;
  onLogoSynced?: (logoUrl: string | null) => Promise<void> | void;
  onOpenSettings?: () => void;
}

interface ProfileDraft {
  display_name: string;
  business_username: string;
  business_category: string;
  business_type: string;
  description: string;
  established_year: string;
  locations_count: string;
  owner_name: string;
  phone: string;
  alternate_phone: string;
  email: string;
  website: string;
  address: string;
  city: string;
  pin_code: string;
  country: string;
  logo_url: string | null;
  cover_url: string | null;
  gallery: ShopGalleryItem[];
}

function draftFromShop(shop: Shop, fallbackLogoUrl?: string | null): ProfileDraft {
  return {
    display_name: shop.display_name ?? '',
    business_username: shop.business_username ?? '',
    business_category: shop.business_category ?? '',
    business_type: shop.business_type ?? '',
    description: shop.description ?? '',
    established_year: shop.established_year ? String(shop.established_year) : '',
    locations_count: shop.locations_count ? String(shop.locations_count) : '1',
    owner_name: shop.owner_name ?? '',
    phone: shop.phone ?? '',
    alternate_phone: shop.alternate_phone ?? '',
    email: shop.email ?? '',
    website: shop.website ?? '',
    address: shop.address ?? '',
    city: shop.city ?? '',
    pin_code: shop.pin_code ?? '',
    country: shop.country ?? 'India',
    logo_url: shop.logo_url ?? fallbackLogoUrl ?? null,
    cover_url: shop.cover_url ?? null,
    gallery: Array.isArray(shop.gallery) ? shop.gallery : []
  };
}

export const ShopProfileSection: React.FC<ShopProfileSectionProps> = ({
  shop,
  fallbackLogoUrl,
  onProfileSaved,
  onLogoSynced,
  onOpenSettings
}) => {
  const { fmtDate } = useI18n();
  const stockEnabled = useFeature('stock_management');
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState<ProfileDraft>(() => draftFromShop(shop, fallbackLogoUrl));
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [uploadingKind, setUploadingKind] = useState<'logo' | 'cover' | 'gallery' | null>(null);
  const [notice, setNotice] = useState<{ ok: boolean; text: string } | null>(null);
  const [stats, setStats] = useState<ShopProfileStats | null>(null);
  const [statsLoading, setStatsLoading] = useState(true);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);

  const { data: liveStock, error: stockError } = useLive<StockItemSummary[]>(
    () => (stockEnabled ? api.getStockTally() : Promise.resolve([])),
    [shop.id, stockEnabled]
  );
  const stockLoading = liveStock === null && !stockError;

  const logoInputRef = useRef<HTMLInputElement>(null);
  const coverInputRef = useRef<HTMLInputElement>(null);
  const galleryInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!editing) {
      setDraft(draftFromShop(shop, fallbackLogoUrl));
    }
  }, [shop, fallbackLogoUrl, editing]);

  useEffect(() => {
    let active = true;
    setStatsLoading(true);
    api
      .getShopProfileStats()
      .then(s => {
        if (active) setStats(s);
      })
      .catch(() => {
        if (active) setStats(null);
      })
      .finally(() => {
        if (active) setStatsLoading(false);
      });
    return () => {
      active = false;
    };
  }, [shop.id]);

  const dirty = useMemo(() => {
    if (!editing) return false;
    const base = draftFromShop(shop, fallbackLogoUrl);
    return JSON.stringify(draft) !== JSON.stringify(base);
  }, [editing, draft, shop, fallbackLogoUrl]);

  const stockSummary = useMemo(() => {
    const items = liveStock ?? [];
    let totalQty = 0;
    let lowCount = 0;
    let outCount = 0;
    for (const it of items) {
      const bal = it.closing_balance;
      if (bal > 0) totalQty += bal;
      const st = finishedStockStatus(bal, it.low_stock_threshold ?? 5);
      if (st === 'LOW') lowCount += 1;
      else if (st === 'OUT' || st === 'NEGATIVE') outCount += 1;
    }
    return {
      items,
      totalQty,
      distinctTypes: items.length,
      lowCount,
      outCount
    };
  }, [liveStock]);

  const stateName = getStateByCode(shop.state_code)?.name || shop.state || '—';
  const displayName = shop.display_name?.trim() || shop.name;
  const effectiveLogo = editing ? draft.logo_url : (shop.logo_url ?? fallbackLogoUrl ?? null);
  const effectiveCover = editing ? draft.cover_url : (shop.cover_url ?? null);
  const effectiveGallery = editing ? draft.gallery : (shop.gallery ?? []);

  const statusBadge =
    shop.status === 'APPROVED'
      ? 'bg-emerald-100 text-emerald-800 border-emerald-200'
      : shop.status === 'REJECTED' || shop.status === 'SUSPENDED'
        ? 'bg-rose-100 text-rose-800 border-rose-200'
        : 'bg-amber-100 text-amber-900 border-amber-200';

  const handleImageUpload = async (file: File, kind: 'logo' | 'cover' | 'gallery') => {
    setUploadingKind(kind);
    setNotice(null);
    try {
      const folder = kind === 'gallery' ? 'gallery' : 'profile';
      const url = await uploadShopProfileImage(shop.id, file, folder, kind);
      if (kind === 'logo') {
        setDraft(d => ({ ...d, logo_url: url }));
        if (!editing) {
          const res = await api.updateShopProfile({ logo_url: url });
          await onLogoSynced?.(url);
          await onProfileSaved(res.shop);
          setNotice({ ok: true, text: 'Shop logo updated.' });
        }
      } else if (kind === 'cover') {
        setDraft(d => ({ ...d, cover_url: url }));
        if (!editing) {
          const res = await api.updateShopProfile({ cover_url: url });
          await onProfileSaved(res.shop);
          setNotice({ ok: true, text: 'Cover image updated.' });
        }
      } else {
        if (effectiveGallery.length >= MAX_GALLERY_ITEMS) {
          throw new Error(`Maximum ${MAX_GALLERY_ITEMS} gallery images allowed.`);
        }
        const nextItem: ShopGalleryItem = {
          id: `gal-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          url,
          caption: null,
          uploaded_at: new Date().toISOString()
        };
        const nextGallery = [...effectiveGallery, nextItem];
        setDraft(d => ({ ...d, gallery: nextGallery }));
        if (!editing) {
          const res = await api.updateShopProfile({ gallery: nextGallery });
          await onProfileSaved(res.shop);
          setNotice({ ok: true, text: 'Gallery image added.' });
        }
      }
    } catch (e: any) {
      setNotice({ ok: false, text: e?.message || 'Failed to upload image.' });
    } finally {
      setUploadingKind(null);
    }
  };

  const handleSave = async () => {
    const payload: UpdateShopProfilePayload = {
      display_name: draft.display_name.trim() || null,
      business_username: draft.business_username.trim().toLowerCase().replace(/^@/, '') || null,
      business_category: draft.business_category.trim() || null,
      business_type: draft.business_type.trim() || null,
      description: draft.description.trim() || null,
      established_year: draft.established_year.trim() ? Number(draft.established_year.trim()) : null,
      locations_count: draft.locations_count.trim() ? Number(draft.locations_count.trim()) : null,
      owner_name: draft.owner_name.trim(),
      phone: draft.phone.trim(),
      alternate_phone: draft.alternate_phone.trim() || null,
      email: draft.email.trim().toLowerCase(),
      website: draft.website.trim() || null,
      address: draft.address.trim(),
      city: draft.city.trim() || null,
      pin_code: draft.pin_code.trim(),
      country: draft.country.trim() || 'India',
      logo_url: draft.logo_url,
      cover_url: draft.cover_url,
      gallery: draft.gallery
    };

    const validation = validateShopProfileUpdate(payload);
    if (!validation.valid) {
      setErrors(validation.errors);
      setNotice({ ok: false, text: 'Please fix the highlighted profile fields.' });
      return;
    }

    setBusy(true);
    setErrors({});
    setNotice(null);
    try {
      const res = await api.updateShopProfile(payload);
      await onLogoSynced?.(res.shop.logo_url ?? null);
      await onProfileSaved(res.shop);
      setEditing(false);
      setNotice({ ok: true, text: 'Shop profile updated successfully.' });
    } catch (e: any) {
      setNotice({ ok: false, text: e?.message || 'Failed to save shop profile.' });
    } finally {
      setBusy(false);
    }
  };

  const handleCancel = () => {
    if (dirty && !window.confirm('Discard unsaved profile changes?')) {
      return;
    }
    setDraft(draftFromShop(shop, fallbackLogoUrl));
    setErrors({});
    setNotice(null);
    setEditing(false);
  };

  const fieldCls =
    'w-full h-10 px-3 rounded-xl border border-slate-300 bg-white text-sm text-slate-900 focus:border-indigo-600 focus:outline-none';
  const lblCls = 'block text-xs font-bold text-slate-700';

  return (
    <div className="space-y-5" data-testid="shop-profile-page">
      <input
        ref={logoInputRef}
        type="file"
        accept="image/png,image/jpeg"
        className="hidden"
        data-testid="profile-logo-input"
        onChange={e => {
          const f = e.target.files?.[0];
          e.target.value = '';
          if (f) handleImageUpload(f, 'logo');
        }}
      />
      <input
        ref={coverInputRef}
        type="file"
        accept="image/png,image/jpeg"
        className="hidden"
        data-testid="profile-cover-input"
        onChange={e => {
          const f = e.target.files?.[0];
          e.target.value = '';
          if (f) handleImageUpload(f, 'cover');
        }}
      />
      <input
        ref={galleryInputRef}
        type="file"
        accept="image/png,image/jpeg"
        className="hidden"
        data-testid="profile-gallery-input"
        onChange={e => {
          const f = e.target.files?.[0];
          e.target.value = '';
          if (f) handleImageUpload(f, 'gallery');
        }}
      />

      {notice && (
        <div
          data-testid="profile-notice"
          className={`p-3 rounded-xl border text-xs font-semibold flex items-center gap-2 ${
            notice.ok
              ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
              : 'bg-rose-50 border-rose-200 text-rose-900'
          }`}
        >
          {notice.ok && <CheckCircle2 className="w-4 h-4 shrink-0 text-emerald-700" />}
          <span>{notice.text}</span>
        </div>
      )}

      {/* Section 1 — Profile Header */}
      <div className="rounded-2xl border border-slate-200 bg-white overflow-hidden shadow-sm">
        <div className="relative h-32 sm:h-40 bg-gradient-to-r from-indigo-700 via-indigo-600 to-slate-800">
          {effectiveCover && (
            <img src={effectiveCover} alt="Shop cover" className="w-full h-full object-cover" />
          )}
          <div className="absolute top-3 right-3 flex items-center gap-2">
            <button
              type="button"
              data-testid="upload-cover-btn"
              disabled={uploadingKind === 'cover'}
              onClick={() => coverInputRef.current?.click()}
              className="h-8 px-3 rounded-lg bg-slate-900/70 hover:bg-slate-900/85 text-white text-xs font-semibold inline-flex items-center gap-1.5 backdrop-blur-sm"
            >
              {uploadingKind === 'cover' ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Camera className="w-3.5 h-3.5" />}
              {effectiveCover ? 'Change Cover' : 'Add Cover'}
            </button>
            {effectiveCover && editing && (
              <button
                type="button"
                onClick={() => setDraft(d => ({ ...d, cover_url: null }))}
                className="h-8 px-2.5 rounded-lg bg-rose-600/85 hover:bg-rose-700 text-white text-xs font-semibold"
                title="Remove cover"
              >
                <Trash2 className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
        </div>

        <div className="px-4 sm:px-6 pb-5">
          <div className="flex flex-wrap items-end justify-between gap-3 -mt-10 sm:-mt-12 mb-3">
            <div className="relative">
              <div className="w-20 h-20 sm:w-24 sm:h-24 rounded-full ring-4 ring-white bg-indigo-50 border border-slate-200 overflow-hidden flex items-center justify-center shadow-md">
                {effectiveLogo ? (
                  <img src={effectiveLogo} alt={displayName} className="w-full h-full object-cover" />
                ) : (
                  <Store className="w-9 h-9 text-indigo-700" />
                )}
              </div>
              <button
                type="button"
                data-testid="upload-logo-btn"
                disabled={uploadingKind === 'logo'}
                onClick={() => logoInputRef.current?.click()}
                title="Upload shop logo"
                className="absolute bottom-0 right-0 w-8 h-8 rounded-full bg-indigo-700 hover:bg-indigo-800 text-white border-2 border-white flex items-center justify-center shadow"
              >
                {uploadingKind === 'logo' ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Camera className="w-3.5 h-3.5" />}
              </button>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {effectiveLogo && editing && (
                <button
                  type="button"
                  data-testid="remove-logo-btn"
                  onClick={() => setDraft(d => ({ ...d, logo_url: null }))}
                  className="h-9 px-3 rounded-xl border border-slate-300 bg-white text-xs font-semibold text-slate-700 hover:bg-slate-50 inline-flex items-center gap-1"
                >
                  <Trash2 className="w-3.5 h-3.5" /> Remove Logo
                </button>
              )}
              {!editing ? (
                <>
                  <button
                    type="button"
                    data-testid="edit-profile-btn"
                    onClick={() => {
                      setDraft(draftFromShop(shop, fallbackLogoUrl));
                      setErrors({});
                      setNotice(null);
                      setEditing(true);
                    }}
                    className="h-9 px-4 rounded-xl bg-indigo-700 hover:bg-indigo-800 text-white text-xs font-bold inline-flex items-center gap-1.5"
                  >
                    <Edit2 className="w-3.5 h-3.5" /> Edit Profile
                  </button>
                  {onOpenSettings && (
                    <button
                      type="button"
                      data-testid="profile-settings-gear-btn"
                      aria-label="Open Settings"
                      title="Settings"
                      onClick={onOpenSettings}
                      className="w-9 h-9 rounded-xl border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 inline-flex items-center justify-center transition-colors"
                    >
                      <Settings className="w-4 h-4" />
                    </button>
                  )}
                </>
              ) : (
                <>
                  <button
                    type="button"
                    data-testid="cancel-profile-btn"
                    disabled={busy}
                    onClick={handleCancel}
                    className="h-9 px-3.5 rounded-xl border border-slate-300 bg-white text-xs font-semibold text-slate-700 hover:bg-slate-50"
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    data-testid="save-profile-btn"
                    disabled={busy}
                    onClick={handleSave}
                    className="h-9 px-4 rounded-xl bg-indigo-700 hover:bg-indigo-800 text-white text-xs font-bold inline-flex items-center gap-1.5 disabled:opacity-60"
                  >
                    {busy && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                    Save Changes
                  </button>
                </>
              )}
            </div>
          </div>

          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <h3 className="text-xl font-extrabold text-slate-900" data-testid="profile-display-name">
                {displayName}
              </h3>
              <span className={`px-2.5 py-0.5 rounded-full text-[11px] font-bold border inline-flex items-center gap-1 ${statusBadge}`}>
                <ShieldCheck className="w-3 h-3" />
                {shop.status}
              </span>
              {shop.business_category && (
                <span className="px-2.5 py-0.5 rounded-full text-[11px] font-semibold bg-indigo-50 text-indigo-800 border border-indigo-100">
                  {shop.business_category}
                </span>
              )}
            </div>
            {(shop.city || stateName) && (
              <p className="text-xs text-slate-500 inline-flex items-center gap-1">
                <MapPin className="w-3.5 h-3.5" />
                {[shop.city, stateName].filter(Boolean).join(', ')}
              </p>
            )}
          </div>
        </div>
      </div>

      {/* Section 2 — Business Information */}
      <div className="rounded-2xl border border-slate-200 bg-white p-4 sm:p-5 space-y-4" data-testid="profile-business-info-section">
        <div className="flex items-center gap-2 pb-2 border-b border-slate-100">
          <Building2 className="w-4 h-4 text-indigo-700" />
          <h4 className="text-sm font-bold text-slate-900">Business Information</h4>
        </div>

        {!editing ? (
          <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-x-6 gap-y-3 text-sm">
            <div><p className="text-xs text-slate-500">Registered Shop Name</p><p className="font-semibold text-slate-900">{shop.name}</p></div>
            <div><p className="text-xs text-slate-500">Display Name</p><p className="font-semibold text-slate-900">{shop.display_name || shop.name}</p></div>
            <div><p className="text-xs text-slate-500">Owner Name</p><p className="font-semibold text-slate-900">{shop.owner_name}</p></div>
            <div><p className="text-xs text-slate-500">Business Category</p><p className="font-semibold text-slate-900">{shop.business_category || 'Not set'}</p></div>
            <div><p className="text-xs text-slate-500">Business Type</p><p className="font-semibold text-slate-900">{shop.business_type || 'Not set'}</p></div>
            {shop.established_year && (
              <div><p className="text-xs text-slate-500">Year Established</p><p className="font-semibold text-slate-900">{shop.established_year}</p></div>
            )}
          </div>
        ) : (
          <div className="space-y-3">
            <div className="grid sm:grid-cols-2 gap-3">
              <label className={lblCls}>
                Display / Business Name
                <input
                  data-testid="profile-display-name-input"
                  value={draft.display_name}
                  maxLength={120}
                  placeholder={shop.name}
                  onChange={e => setDraft({ ...draft, display_name: e.target.value })}
                  className={`${fieldCls} mt-1`}
                />
                {errors.display_name && <span className="text-xs text-rose-600 font-medium">{errors.display_name}</span>}
              </label>
              <label className={lblCls}>
                Owner Name
                <input
                  data-testid="profile-owner-input"
                  value={draft.owner_name}
                  maxLength={100}
                  onChange={e => setDraft({ ...draft, owner_name: e.target.value })}
                  className={`${fieldCls} mt-1`}
                />
                {errors.owner_name && <span className="text-xs text-rose-600 font-medium">{errors.owner_name}</span>}
              </label>
            </div>
            <div className="grid sm:grid-cols-3 gap-3">
              <label className={lblCls}>
                Business Category
                <select
                  data-testid="profile-category-select"
                  value={draft.business_category}
                  onChange={e => setDraft({ ...draft, business_category: e.target.value })}
                  className={`${fieldCls} mt-1`}
                >
                  <option value="">Select category</option>
                  {BUSINESS_CATEGORIES.map(c => <option key={c} value={c}>{c}</option>)}
                </select>
              </label>
              <label className={lblCls}>
                Business Type
                <select
                  value={draft.business_type}
                  onChange={e => setDraft({ ...draft, business_type: e.target.value })}
                  className={`${fieldCls} mt-1`}
                >
                  <option value="">Select type</option>
                  {BUSINESS_TYPES.map(t => <option key={t} value={t}>{t}</option>)}
                </select>
              </label>
              <label className={lblCls}>
                Year Established
                <input
                  inputMode="numeric"
                  maxLength={4}
                  placeholder="e.g. 1998"
                  value={draft.established_year}
                  onChange={e => setDraft({ ...draft, established_year: e.target.value.replace(/\D/g, '').slice(0, 4) })}
                  className={`${fieldCls} mt-1`}
                />
                {errors.established_year && <span className="text-xs text-rose-600 font-medium">{errors.established_year}</span>}
              </label>
            </div>
          </div>
        )}
      </div>

      {/* Section 3 — Contact Information */}
      <div className="rounded-2xl border border-slate-200 bg-white p-4 sm:p-5 space-y-4" data-testid="profile-contact-info-section">
        <div className="flex items-center gap-2 pb-2 border-b border-slate-100">
          <Phone className="w-4 h-4 text-indigo-700" />
          <h4 className="text-sm font-bold text-slate-900">Contact Information</h4>
        </div>

        {!editing ? (
          <div className="grid sm:grid-cols-2 gap-x-6 gap-y-3 text-sm">
            <div className="flex items-start gap-2"><Phone className="w-4 h-4 text-slate-400 mt-0.5" /><div><p className="text-xs text-slate-500">Business Phone</p><p className="font-semibold text-slate-900">{shop.phone}</p></div></div>
            <div className="flex items-start gap-2"><Mail className="w-4 h-4 text-slate-400 mt-0.5" /><div><p className="text-xs text-slate-500">Business Email</p><p className="font-semibold text-slate-900 break-all">{shop.email}</p></div></div>
            {shop.alternate_phone && (
              <div className="flex items-start gap-2"><Phone className="w-4 h-4 text-slate-400 mt-0.5" /><div><p className="text-xs text-slate-500">Alternate Phone</p><p className="font-semibold text-slate-900">{shop.alternate_phone}</p></div></div>
            )}
            {shop.website && (
              <div className="flex items-start gap-2"><Globe className="w-4 h-4 text-slate-400 mt-0.5" /><div><p className="text-xs text-slate-500">Website</p><p className="font-semibold text-slate-900 break-all">{shop.website}</p></div></div>
            )}
            <div className="sm:col-span-2 flex items-start gap-2">
              <MapPin className="w-4 h-4 text-slate-400 mt-0.5 shrink-0" />
              <div>
                <p className="text-xs text-slate-500">Complete Business Address</p>
                <p className="font-semibold text-slate-900">
                  {[shop.address, shop.city, stateName, shop.pin_code, shop.country || 'India'].filter(Boolean).join(', ')}
                </p>
              </div>
            </div>
          </div>
        ) : (
          <div className="space-y-3">
            <div className="grid sm:grid-cols-2 gap-3">
              <label className={lblCls}>
                Business Phone
                <input
                  type="tel"
                  data-testid="profile-phone-input"
                  value={draft.phone}
                  onChange={e => setDraft({ ...draft, phone: e.target.value })}
                  className={`${fieldCls} mt-1`}
                />
                {errors.phone && <span className="text-xs text-rose-600 font-medium">{errors.phone}</span>}
              </label>
              <label className={lblCls}>
                Alternate Phone (optional)
                <input
                  type="tel"
                  value={draft.alternate_phone}
                  onChange={e => setDraft({ ...draft, alternate_phone: e.target.value })}
                  className={`${fieldCls} mt-1`}
                />
                {errors.alternate_phone && <span className="text-xs text-rose-600 font-medium">{errors.alternate_phone}</span>}
              </label>
            </div>
            <div className="grid sm:grid-cols-2 gap-3">
              <label className={lblCls}>
                Business Email
                <input
                  type="email"
                  data-testid="profile-email-input"
                  value={draft.email}
                  onChange={e => setDraft({ ...draft, email: e.target.value })}
                  className={`${fieldCls} mt-1`}
                />
                {errors.email && <span className="text-xs text-rose-600 font-medium">{errors.email}</span>}
              </label>
              <label className={lblCls}>
                Website (optional)
                <input
                  type="url"
                  data-testid="profile-website-input"
                  placeholder="https://example.com"
                  value={draft.website}
                  onChange={e => setDraft({ ...draft, website: e.target.value })}
                  className={`${fieldCls} mt-1`}
                />
                {errors.website && <span className="text-xs text-rose-600 font-medium">{errors.website}</span>}
              </label>
            </div>
            <label className={lblCls}>
              Business Address
              <textarea
                rows={2}
                data-testid="profile-address-input"
                value={draft.address}
                onChange={e => setDraft({ ...draft, address: e.target.value })}
                className={`${fieldCls} mt-1 h-auto py-2`}
              />
              {errors.address && <span className="text-xs text-rose-600 font-medium">{errors.address}</span>}
            </label>
            <div className="grid sm:grid-cols-3 gap-3">
              <label className={lblCls}>
                City
                <input
                  value={draft.city}
                  maxLength={80}
                  onChange={e => setDraft({ ...draft, city: e.target.value })}
                  className={`${fieldCls} mt-1`}
                />
              </label>
              <label className={lblCls}>
                PIN Code
                <input
                  inputMode="numeric"
                  data-testid="profile-pin-input"
                  maxLength={6}
                  value={draft.pin_code}
                  onChange={e => setDraft({ ...draft, pin_code: e.target.value.replace(/\D/g, '').slice(0, 6) })}
                  className={`${fieldCls} mt-1`}
                />
                {errors.pin_code && <span className="text-xs text-rose-600 font-medium">{errors.pin_code}</span>}
              </label>
              <label className={lblCls}>
                Country
                <input
                  value={draft.country}
                  maxLength={60}
                  onChange={e => setDraft({ ...draft, country: e.target.value })}
                  className={`${fieldCls} mt-1`}
                />
              </label>
            </div>
          </div>
        )}
      </div>

      {/* Section 4 — Business Registration */}
      <div className="rounded-2xl border border-slate-200 bg-white p-4 sm:p-5 space-y-3" data-testid="profile-registration-section">
        <div className="flex items-center justify-between gap-2 pb-2 border-b border-slate-100">
          <div className="flex items-center gap-2">
            <ShieldCheck className="w-4 h-4 text-indigo-700" />
            <h4 className="text-sm font-bold text-slate-900">Business Registration</h4>
          </div>
          <span className={`px-2.5 py-0.5 rounded-full text-[11px] font-bold border ${statusBadge}`}>{shop.status}</span>
        </div>
        <div className="grid sm:grid-cols-3 gap-x-6 gap-y-2.5 text-sm">
          <div><p className="text-xs text-slate-500">GSTIN</p><p className="font-mono font-bold text-slate-900">{shop.gstin}</p></div>
          <div><p className="text-xs text-slate-500">State &amp; Code</p><p className="font-semibold text-slate-900">{stateName} ({shop.state_code})</p></div>
          <div><p className="text-xs text-slate-500">Verified On</p><p className="font-semibold text-slate-900">{shop.verified_at ? fmtDate(shop.verified_at.slice(0, 10)) : 'Pending Admin Verification'}</p></div>
        </div>
      </div>

      {/* Section 5 — Business Overview */}
      <div className="rounded-2xl border border-slate-200 bg-white p-4 sm:p-5 space-y-3" data-testid="profile-overview-section">
        <div className="flex items-center justify-between gap-2 pb-2 border-b border-slate-100">
          <h4 className="text-sm font-bold text-slate-900">Business Overview (Lifetime)</h4>
          <span className="text-xs text-slate-500">Member since {fmtDate(shop.created_at.slice(0, 10))}</span>
        </div>
        {statsLoading ? (
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
            {[0, 1, 2, 3].map(i => (
              <div key={i} className="h-16 rounded-xl bg-slate-100 animate-pulse" />
            ))}
          </div>
        ) : (
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5" data-testid="profile-stats-grid">
            <div className="rounded-xl bg-slate-50 border border-slate-200/80 p-3">
              <p className="text-lg font-extrabold text-slate-900 tabular-nums">{stats?.salesCount ?? '—'}</p>
              <p className="text-[11px] font-medium text-slate-500">Sales Invoices</p>
            </div>
            <div className="rounded-xl bg-slate-50 border border-slate-200/80 p-3" data-testid="profile-customer-ratings-card">
              <div className="flex items-center gap-1 text-slate-300 mb-0.5" aria-hidden="true">
                {[0, 1, 2, 3, 4].map(i => (
                  <Star key={i} className="w-3.5 h-3.5" />
                ))}
              </div>
              <p className="text-sm font-bold text-slate-700">No ratings yet</p>
              <p className="text-[11px] font-medium text-slate-500">Customer Ratings</p>
            </div>
            <div className="rounded-xl bg-slate-50 border border-slate-200/80 p-3">
              <p className="text-lg font-extrabold text-slate-900 tabular-nums">{stats?.customersCount ?? '—'}</p>
              <p className="text-[11px] font-medium text-slate-500">Customers</p>
            </div>
            <div className="rounded-xl bg-slate-50 border border-slate-200/80 p-3">
              <p className="text-lg font-extrabold text-slate-900 tabular-nums">{stats?.suppliersCount ?? '—'}</p>
              <p className="text-[11px] font-medium text-slate-500">Suppliers</p>
            </div>
          </div>
        )}
      </div>

      {/* Section 6 — Current Stock Availability (Live from Stock & Production, read-only) */}
      <div className="rounded-2xl border border-slate-200 bg-white p-4 sm:p-5 space-y-4" data-testid="profile-stock-availability">
        <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-slate-100">
          <div className="flex items-center gap-2">
            <Package className="w-4 h-4 text-indigo-700" />
            <h4 className="text-sm font-bold text-slate-900">Current Stock Availability</h4>
          </div>
          <span className="text-[11px] font-semibold text-slate-500">
            Live Inventory · Read-only
          </span>
        </div>

        {!stockEnabled ? (
          <p className="text-xs text-slate-500">
            Stock Management is not enabled on this shop&apos;s plan.
          </p>
        ) : stockLoading && stockSummary.items.length === 0 ? (
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
            {[0, 1, 2, 3].map(i => (
              <div key={i} className="h-14 rounded-xl bg-slate-100 animate-pulse" />
            ))}
          </div>
        ) : (
          <>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
              <div className="rounded-xl bg-indigo-50/70 border border-indigo-100 p-3">
                <p className="text-lg font-extrabold text-indigo-900 tabular-nums" data-testid="stock-total-qty">{stockSummary.totalQty}</p>
                <p className="text-[11px] font-medium text-indigo-700">Available Pieces</p>
              </div>
              <div className="rounded-xl bg-slate-50 border border-slate-200/80 p-3">
                <p className="text-lg font-extrabold text-slate-900 tabular-nums">{stockSummary.distinctTypes}</p>
                <p className="text-[11px] font-medium text-slate-500">Saree Types</p>
              </div>
              <div className="rounded-xl bg-amber-50/70 border border-amber-200/80 p-3">
                <p className="text-lg font-extrabold text-amber-900 tabular-nums">{stockSummary.lowCount}</p>
                <p className="text-[11px] font-medium text-amber-800">Low Stock</p>
              </div>
              <div className="rounded-xl bg-rose-50/70 border border-rose-200/80 p-3">
                <p className="text-lg font-extrabold text-rose-900 tabular-nums">{stockSummary.outCount}</p>
                <p className="text-[11px] font-medium text-rose-800">Out of Stock</p>
              </div>
            </div>

            {stockSummary.items.length === 0 ? (
              <p className="text-xs text-slate-500">
                No finished saree stock entries recorded yet. Add stock in Stock &amp; Production.
              </p>
            ) : (
              <div className="overflow-x-auto rounded-xl border border-slate-200">
                <table className="w-full text-left border-collapse text-xs">
                  <thead className="bg-slate-50 border-b border-slate-200 text-[11px] font-bold uppercase text-slate-500">
                    <tr>
                      <th className="px-3 py-2">Saree Type</th>
                      <th className="px-3 py-2 text-right">Available Qty</th>
                      <th className="px-3 py-2">Unit</th>
                      <th className="px-3 py-2 text-right">Threshold</th>
                      <th className="px-3 py-2">Stock Status</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 text-slate-800">
                    {stockSummary.items.map(it => {
                      const st = finishedStockStatus(it.closing_balance, it.low_stock_threshold ?? 5);
                      const statusLabel = st === 'OK' ? 'In stock' : st === 'LOW' ? 'Low stock' : 'Out of stock';
                      const statusClass =
                        st === 'OK'
                          ? 'bg-emerald-100 text-emerald-800'
                          : st === 'LOW'
                            ? 'bg-amber-100 text-amber-900'
                            : 'bg-rose-100 text-rose-800';
                      return (
                        <tr key={it.item_name}>
                          <td className="px-3 py-2 font-semibold text-slate-900">{it.item_name}</td>
                          <td className="px-3 py-2 text-right font-bold tabular-nums">{it.closing_balance}</td>
                          <td className="px-3 py-2 text-slate-500">Pieces</td>
                          <td className="px-3 py-2 text-right text-slate-500 tabular-nums">{it.low_stock_threshold ?? 5}</td>
                          <td className="px-3 py-2">
                            <span className={`px-2 py-0.5 rounded-full text-[11px] font-bold ${statusClass}`}>
                              {statusLabel}
                            </span>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </>
        )}
      </div>

      {/* Section 7 — Business Gallery */}
      <div className="rounded-2xl border border-slate-200 bg-white p-4 sm:p-5 space-y-4" data-testid="profile-gallery-section">
        <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-slate-100">
          <div>
            <h4 className="text-sm font-bold text-slate-900">Business Gallery</h4>
            <p className="text-xs text-slate-500">Showroom, storefront, or product display photos ({effectiveGallery.length}/{MAX_GALLERY_ITEMS})</p>
          </div>
          {effectiveGallery.length < MAX_GALLERY_ITEMS && (
            <button
              type="button"
              data-testid="upload-gallery-btn"
              disabled={uploadingKind === 'gallery'}
              onClick={() => galleryInputRef.current?.click()}
              className="h-9 px-3.5 rounded-xl border border-indigo-300 bg-indigo-50 text-indigo-800 text-xs font-bold inline-flex items-center gap-1.5 hover:bg-indigo-100"
            >
              {uploadingKind === 'gallery' ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <ImagePlus className="w-3.5 h-3.5" />}
              Add Photo
            </button>
          )}
        </div>

        {effectiveGallery.length === 0 ? (
          <div className="rounded-xl border border-dashed border-slate-300 bg-slate-50 p-6 text-center text-xs text-slate-500">
            No business gallery photos uploaded yet. Add up to {MAX_GALLERY_ITEMS} PNG or JPEG photos (max 2 MB each).
          </div>
        ) : (
          <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
            {effectiveGallery.map(item => (
              <div key={item.id} className="relative group rounded-xl border border-slate-200 overflow-hidden aspect-square bg-slate-100">
                <button
                  type="button"
                  onClick={() => setPreviewUrl(item.url)}
                  className="w-full h-full block"
                >
                  <img src={item.url} alt={item.caption || 'Business gallery'} className="w-full h-full object-cover" />
                </button>
                <button
                  type="button"
                  data-testid={`remove-gallery-${item.id}`}
                  onClick={async () => {
                    const next = effectiveGallery.filter(g => g.id !== item.id);
                    setDraft(d => ({ ...d, gallery: next }));
                    if (!editing) {
                      const res = await api.updateShopProfile({ gallery: next });
                      await onProfileSaved(res.shop);
                      setNotice({ ok: true, text: 'Gallery image removed.' });
                    }
                  }}
                  className="absolute top-2 right-2 w-7 h-7 rounded-full bg-slate-900/75 text-white flex items-center justify-center hover:bg-rose-600"
                  title="Remove photo"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Section 8 — Additional Profile Information & Visibility */}
      <div className="rounded-2xl border border-slate-200 bg-white p-4 sm:p-5 space-y-4" data-testid="profile-visibility-section">
        <div className="flex items-center justify-between gap-2 pb-2 border-b border-slate-100">
          <div className="flex items-center gap-2">
            <Lock className="w-4 h-4 text-indigo-700" />
            <h4 className="text-sm font-bold text-slate-900">Additional Information &amp; Privacy</h4>
          </div>
          <span className="px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-slate-100 text-slate-800 border border-slate-200">
            Private Profile
          </span>
        </div>

        {!editing ? (
          <div className="space-y-2 text-sm">
            {shop.business_username && (
              <p className="text-xs text-slate-600">Profile Handle: <span className="font-mono text-indigo-700">@{shop.business_username}</span></p>
            )}
            {shop.locations_count && shop.locations_count > 1 && (
              <p className="text-xs text-slate-600">Business Locations: <strong className="text-slate-900">{shop.locations_count}</strong></p>
            )}
            {shop.description && (
              <p className="text-sm text-slate-700 leading-relaxed">{shop.description}</p>
            )}
          </div>
        ) : (
          <div className="space-y-3">
            <div className="grid sm:grid-cols-2 gap-3">
              <label className={lblCls}>
                Business Username
                <input
                  data-testid="profile-username-input"
                  value={draft.business_username}
                  maxLength={30}
                  placeholder="e.g. krishna_silks"
                  onChange={e => setDraft({ ...draft, business_username: e.target.value.toLowerCase().replace(/^@/, '') })}
                  className={`${fieldCls} mt-1 font-mono`}
                />
                {errors.business_username && <span className="text-xs text-rose-600 font-medium">{errors.business_username}</span>}
              </label>
              <label className={lblCls}>
                Business Locations
                <input
                  inputMode="numeric"
                  maxLength={3}
                  value={draft.locations_count}
                  onChange={e => setDraft({ ...draft, locations_count: e.target.value.replace(/\D/g, '').slice(0, 3) })}
                  className={`${fieldCls} mt-1`}
                />
                {errors.locations_count && <span className="text-xs text-rose-600 font-medium">{errors.locations_count}</span>}
              </label>
            </div>
            <label className={lblCls}>
              Business Description
              <textarea
                rows={3}
                maxLength={500}
                data-testid="profile-description-input"
                placeholder="Tell customers and suppliers about your business, specialties, and products..."
                value={draft.description}
                onChange={e => setDraft({ ...draft, description: e.target.value })}
                className={`${fieldCls} mt-1 h-auto py-2`}
              />
              {errors.description && <span className="text-xs text-rose-600 font-medium">{errors.description}</span>}
            </label>
          </div>
        )}

        <p className="text-xs text-slate-500 leading-relaxed">
          Your Shop Profile, gallery images, live stock quantities, contact details, bank details, and accounting records are private and accessible only to your authenticated shop account.
        </p>
      </div>

      {/* Image Preview Lightbox */}
      {previewUrl && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-50 bg-slate-900/80 flex items-center justify-center p-4"
          onClick={() => setPreviewUrl(null)}
        >
          <div className="relative max-w-2xl w-full" onClick={e => e.stopPropagation()}>
            <button
              type="button"
              onClick={() => setPreviewUrl(null)}
              className="absolute -top-10 right-0 w-8 h-8 rounded-full bg-white/90 text-slate-900 flex items-center justify-center"
            >
              <X className="w-4 h-4" />
            </button>
            <img src={previewUrl} alt="Gallery preview" className="w-full max-h-[80vh] object-contain rounded-2xl bg-black" />
          </div>
        </div>
      )}
    </div>
  );
};
