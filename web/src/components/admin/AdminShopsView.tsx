import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Search,
  Download,
  Eye,
  AlertTriangle,
  CheckCircle2,
  XCircle,
  PauseCircle,
  PlayCircle,
  Clock,
  X,
  Loader2,
  FlaskConical
} from 'lucide-react';
import { AdminRole, AdminShopDetail, AdminShopSummary, getStateByCode, toCsv } from '@yorbalance/shared';
import { adminApi } from '../../lib/adminApi';
import { shareFile } from '../../lib/platform';
import { canActOnShops } from '@yorbalance/shared';
import { ShopDetailModal } from './ShopDetailModal';

type StatusTab = 'PENDING' | 'APPROVED' | 'REJECTED' | 'SUSPENDED' | 'ALL';

const DOC_LABEL: Record<string, string> = {
  GST_CERTIFICATE: 'GST registration certificate',
  ADDRESS_PROOF: 'Shop address proof',
  OWNERSHIP_PROOF: 'Ownership / constitution proof',
  SHOP_FRONT_PHOTO: 'Shop front photo'
};

const fmtIst = (iso?: string | null) =>
  iso ? new Date(iso).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' }) : '—';

const StatusPill: React.FC<{ status: string }> = ({ status }) => {
  const cls =
    status === 'APPROVED'
      ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
      : status === 'PENDING'
      ? 'bg-amber-50 text-amber-800 border-amber-200'
      : status === 'SUSPENDED'
      ? 'bg-slate-100 text-slate-700 border-slate-300'
      : 'bg-rose-50 text-rose-700 border-rose-200';
  return <span className={`px-2.5 py-0.5 rounded-full text-xs font-bold border ${cls}`}>{status}</span>;
};

interface Props {
  adminRole: AdminRole | null;
  initialTab?: StatusTab;
  openShopId?: string | null;
  onClearOpenShop?: () => void;
}

export const AdminShopsView: React.FC<Props> = ({
  adminRole,
  initialTab = 'PENDING',
  openShopId,
  onClearOpenShop
}) => {
  const [shops, setShops] = useState<AdminShopSummary[] | null>(null);
  const [tab, setTab] = useState<StatusTab>(initialTab);
  const [search, setSearch] = useState('');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [sortBy, setSortBy] = useState<'newest' | 'oldest' | 'name'>('newest');
  const [page, setPage] = useState(1);
  const [selectedId, setSelectedId] = useState<string | null>(openShopId ?? null);
  const [error, setError] = useState<string | null>(null);

  const canAct = canActOnShops(adminRole);
  const PAGE_SIZE = 15;

  const load = useCallback(async () => {
    setError(null);
    try {
      const res = await adminApi.listShops();
      setShops(res.shops);
    } catch (e: any) {
      setError(e?.message ?? 'Failed to load shops');
      setShops([]);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  useEffect(() => {
    if (openShopId) setSelectedId(openShopId);
  }, [openShopId]);

  const counts = useMemo(() => {
    const list = shops ?? [];
    return {
      PENDING: list.filter(s => s.status === 'PENDING').length,
      APPROVED: list.filter(s => s.status === 'APPROVED').length,
      REJECTED: list.filter(s => s.status === 'REJECTED').length,
      SUSPENDED: list.filter(s => s.status === 'SUSPENDED').length,
      ALL: list.length
    };
  }, [shops]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    const list = (shops ?? []).filter(s => {
      if (tab !== 'ALL' && s.status !== tab) return false;
      const day = s.created_at.slice(0, 10);
      if (from && day < from) return false;
      if (to && day > to) return false;
      if (q) {
        const hay = `${s.name} ${s.owner_name} ${s.email} ${s.masked_gstin} ${s.masked_phone}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
    if (sortBy === 'oldest') list.sort((a, b) => a.created_at.localeCompare(b.created_at));
    else if (sortBy === 'name') list.sort((a, b) => a.name.localeCompare(b.name));
    else list.sort((a, b) => b.created_at.localeCompare(a.created_at));
    return list;
  }, [shops, tab, search, from, to, sortBy]);

  const totalPages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const paged = filtered.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE);

  const exportCsv = async () => {
    const csv = toCsv(
      { shop: 'YorLedger Admin', gstin: '', report: `Shops (${tab})`, period: `${from || 'All'} to ${to || 'All'}` },
      [
        { key: 'name', label: 'Shop' },
        { key: 'owner_name', label: 'Owner' },
        { key: 'masked_phone', label: 'Phone (masked)' },
        { key: 'masked_gstin', label: 'GSTIN (masked)' },
        { key: 'status', label: 'Status' },
        { key: 'plan', label: 'Plan' },
        { key: 'is_test', label: 'Test shop' },
        { key: 'created_at', label: 'Signed up' }
      ],
      filtered.map(s => ({
        name: s.name,
        owner_name: s.owner_name,
        masked_phone: s.masked_phone,
        masked_gstin: s.masked_gstin,
        status: s.status,
        plan: s.plan,
        is_test: s.is_test_shop ? 'Yes' : 'No',
        created_at: s.created_at.slice(0, 10)
      }))
    );
    await shareFile(new Blob(['\uFEFF' + csv], { type: 'text/csv;charset=utf-8' }), 'yorledger-shops.csv', 'Shops CSV');
  };

  return (
    <div className="space-y-4">
      {/* Status Tabs with counts */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap gap-1.5">
          {(['PENDING', 'APPROVED', 'REJECTED', 'SUSPENDED', 'ALL'] as StatusTab[]).map(t => (
            <button
              key={t}
              type="button"
              onClick={() => {
                setTab(t);
                setPage(1);
              }}
              className={`h-9 px-3.5 rounded-full text-xs font-bold transition-colors ${
                tab === t
                  ? 'bg-indigo-700 text-white'
                  : 'bg-white border border-slate-200 text-slate-700 hover:bg-slate-50'
              }`}
            >
              {t === 'ALL' ? 'All' : t[0] + t.slice(1).toLowerCase()} ({counts[t]})
            </button>
          ))}
        </div>

        <button
          type="button"
          onClick={exportCsv}
          className="h-9 px-3.5 rounded-xl border border-slate-300 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700 inline-flex items-center gap-1.5"
        >
          <Download className="w-3.5 h-3.5" /> Export CSV
        </button>
      </div>

      {/* Fixed Filters */}
      <div className="bg-white rounded-2xl border border-slate-200 p-3.5 flex flex-wrap items-center gap-2">
        <div className="relative flex-1 min-w-[200px]">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-3" />
          <input
            type="text"
            value={search}
            onChange={e => {
              setSearch(e.target.value);
              setPage(1);
            }}
            placeholder="Search shop, owner, or email..."
            className="w-full h-10 pl-9 pr-3 rounded-xl border border-slate-300 text-sm"
          />
        </div>
        <input
          type="date"
          value={from}
          onChange={e => {
            setFrom(e.target.value);
            setPage(1);
          }}
          className="h-10 px-2.5 rounded-xl border border-slate-300 text-xs"
        />
        <span className="text-xs text-slate-400">to</span>
        <input
          type="date"
          value={to}
          onChange={e => {
            setTo(e.target.value);
            setPage(1);
          }}
          className="h-10 px-2.5 rounded-xl border border-slate-300 text-xs"
        />
        <select
          value={sortBy}
          onChange={e => setSortBy(e.target.value as any)}
          className="h-10 px-3 rounded-xl border border-slate-300 text-xs bg-white font-semibold"
        >
          <option value="newest">Newest first</option>
          <option value="oldest">Oldest first</option>
          <option value="name">Name (A-Z)</option>
        </select>
      </div>

      {error && <p className="rounded-xl bg-rose-50 border border-rose-200 p-3 text-xs text-rose-800">{error}</p>}

      {shops === null ? (
        <div className="h-64 rounded-2xl bg-slate-200/70 animate-pulse" />
      ) : paged.length === 0 ? (
        <div className="bg-white rounded-2xl border border-slate-200 p-10 text-center text-sm text-slate-500">
          No shops in this status/filter. Switch tabs above or clear the search filter.
        </div>
      ) : (
        <>
          {/* Desktop Table */}
          <div className="hidden md:block bg-white rounded-2xl border border-slate-200 overflow-hidden">
            <div className="max-h-[62vh] overflow-y-auto">
              <table className="w-full text-left border-collapse text-[13px]">
                <thead className="sticky top-0 z-10 bg-slate-50 border-b border-slate-200 text-[11px] font-bold text-slate-500">
                  <tr>
                    <th className="px-4 py-3">Shop</th>
                    <th className="px-4 py-3">Owner</th>
                    <th className="px-4 py-3 whitespace-nowrap">Phone</th>
                    <th className="px-4 py-3 whitespace-nowrap">GSTIN</th>
                    <th className="px-4 py-3 whitespace-nowrap">Status</th>
                    <th className="px-4 py-3 whitespace-nowrap">Signed up</th>
                    <th className="px-4 py-3 text-right">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {paged.map(s => (
                    <tr
                      key={s.id}
                      data-testid={`shop-row-${s.id}`}
                      onClick={() => setSelectedId(s.id)}
                      className="hover:bg-indigo-50/40 cursor-pointer transition-colors"
                    >
                      <td className="px-4 py-2.5">
                        <div className="flex items-center gap-1.5">
                          <span className="font-bold text-slate-900">{s.name}</span>
                          {s.is_test_shop && (
                            <span className="px-1.5 py-0.5 rounded bg-purple-50 text-purple-700 text-[10px] font-bold">
                              TEST
                            </span>
                          )}
                        </div>
                      </td>
                      <td className="px-4 py-2.5 text-slate-700">{s.owner_name}</td>
                      <td className="px-4 py-2.5 font-mono text-xs text-slate-600">{s.masked_phone}</td>
                      <td className="px-4 py-2.5 font-mono text-xs">
                        <span className="text-slate-700">{s.masked_gstin}</span>
                        {!s.gstin_valid && (
                          <span className="ml-1.5 text-[10px] font-bold text-rose-700 bg-rose-50 px-1.5 py-0.5 rounded">
                            INVALID
                          </span>
                        )}
                        {s.duplicate_gstin && (
                          <span className="ml-1.5 text-[10px] font-bold text-amber-800 bg-amber-50 px-1.5 py-0.5 rounded">
                            DUP
                          </span>
                        )}
                      </td>
                      <td className="px-4 py-2.5 whitespace-nowrap">
                        <StatusPill status={s.status} />
                      </td>
                      <td className="px-4 py-2.5 whitespace-nowrap text-xs text-slate-500">
                        {s.created_at.slice(0, 10)}
                      </td>
                      <td className="px-4 py-2.5 text-right">
                        <span className="text-xs font-semibold text-indigo-700">Open</span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          {/* Mobile List */}
          <div className="md:hidden space-y-2">
            {paged.map(s => (
              <button
                key={s.id}
                type="button"
                data-testid={`shop-card-${s.id}`}
                onClick={() => setSelectedId(s.id)}
                className="w-full text-left bg-white rounded-2xl border border-slate-200 p-3.5 space-y-1.5"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="font-bold text-slate-900 truncate">{s.name}</span>
                  <StatusPill status={s.status} />
                </div>
                <p className="text-xs text-slate-600">
                  {s.owner_name} · {s.masked_phone} · <span className="font-mono">{s.masked_gstin}</span>
                </p>
                <div className="flex items-center gap-2 text-[11px] text-slate-500">
                  <span>{s.created_at.slice(0, 10)}</span>
                  {s.is_test_shop && <span className="text-purple-700 font-bold">TEST SHOP</span>}
                  {s.duplicate_gstin && <span className="text-amber-700 font-bold">DUPLICATE GSTIN</span>}
                </div>
              </button>
            ))}
          </div>

          {/* Pagination */}
          {totalPages > 1 && (
            <div className="flex items-center justify-between text-xs text-slate-600 pt-1">
              <span>
                Page {page} of {totalPages} ({filtered.length} shops)
              </span>
              <div className="flex gap-1.5">
                <button
                  type="button"
                  disabled={page <= 1}
                  onClick={() => setPage(p => p - 1)}
                  className="px-3 py-1.5 rounded-lg border border-slate-300 bg-white disabled:opacity-40"
                >
                  Prev
                </button>
                <button
                  type="button"
                  disabled={page >= totalPages}
                  onClick={() => setPage(p => p + 1)}
                  className="px-3 py-1.5 rounded-lg border border-slate-300 bg-white disabled:opacity-40"
                >
                  Next
                </button>
              </div>
            </div>
          )}
        </>
      )}

      {selectedId && (
        <ShopDetailModal
          shopId={selectedId}
          canAct={canAct}
          onClose={() => {
            setSelectedId(null);
            onClearOpenShop?.();
          }}
          onChanged={load}
        />
      )}
    </div>
  );
};
