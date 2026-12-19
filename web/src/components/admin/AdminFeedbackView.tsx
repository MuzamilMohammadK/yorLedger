import React, { useEffect, useMemo, useState } from 'react';
import { Search, X, Send, Lock, CheckCircle2 } from 'lucide-react';
import {
  AdminFeedbackItem,
  AdminRole,
  FeedbackInternalNote,
  FeedbackReply,
  FeedbackStatus
} from '@yorbalance/shared';
import { adminApi } from '../../lib/adminApi';
import {
  addFeedbackInternalNote,
  listFeedbackInternalNotes,
  listFeedbackReplies
} from '../../lib/feedback';
import { useBackHandler } from '../../context/BackNavigationContext';

const STATUS_OPTIONS: FeedbackStatus[] = [
  'SUBMITTED',
  'UNDER_REVIEW',
  'IN_PROGRESS',
  'AWAITING_USER',
  'RESOLVED',
  'CLOSED',
  'REJECTED'
];

const STATUS_BADGE: Record<string, string> = {
  SUBMITTED: 'bg-slate-100 text-slate-700',
  UNDER_REVIEW: 'bg-indigo-100 text-indigo-800',
  IN_PROGRESS: 'bg-amber-100 text-amber-800',
  AWAITING_USER: 'bg-orange-100 text-orange-800',
  RESOLVED: 'bg-emerald-100 text-emerald-800',
  CLOSED: 'bg-slate-200 text-slate-700',
  REJECTED: 'bg-rose-100 text-rose-800'
};

const PRIORITY_BADGE: Record<string, string> = {
  CRITICAL: 'bg-rose-100 text-rose-800',
  HIGH: 'bg-amber-100 text-amber-800',
  MEDIUM: 'bg-indigo-50 text-indigo-700',
  LOW: 'bg-slate-100 text-slate-600'
};

export const AdminFeedbackView: React.FC<{ adminRole: AdminRole | null }> = ({ adminRole }) => {
  const [items, setItems] = useState<AdminFeedbackItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [q, setQ] = useState('');
  const [catFilter, setCatFilter] = useState('ALL');
  const [prioFilter, setPrioFilter] = useState('ALL');
  const [statusFilter, setStatusFilter] = useState('ALL');
  const [page, setPage] = useState(1);
  const PAGE_SIZE = 20;

  const [selected, setSelected] = useState<AdminFeedbackItem | null>(null);
  useBackHandler(!!selected, () => setSelected(null), 'modal');
  const [replies, setReplies] = useState<FeedbackReply[]>([]);
  const [notes, setNotes] = useState<FeedbackInternalNote[]>([]);
  const [statusDraft, setStatusDraft] = useState<FeedbackStatus>('SUBMITTED');
  const [assignDraft, setAssignDraft] = useState('');
  const [responseDraft, setResponseDraft] = useState('');
  const [internalNoteDraft, setInternalNoteDraft] = useState('');
  const [busy, setBusy] = useState(false);

  const canEdit = adminRole !== 'viewer';

  const load = async () => {
    setLoading(true);
    setError(null);
    try {
      setItems(await adminApi.listFeedback());
    } catch (e: any) {
      setError(e?.message ?? 'Failed to load feedback');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load();
  }, []);

  const openDetail = async (fb: AdminFeedbackItem) => {
    setSelected(fb);
    setStatusDraft(fb.status);
    setAssignDraft(fb.assigned_admin ?? '');
    setResponseDraft('');
    setInternalNoteDraft('');
    try {
      const [r, n] = await Promise.all([
        listFeedbackReplies(fb.id),
        listFeedbackInternalNotes(fb.id)
      ]);
      setReplies(r);
      setNotes(n);
    } catch {
      setReplies([]);
      setNotes([]);
    }
  };

  const kpis = useMemo(() => ({
    total: items.length,
    newCount: items.filter(i => i.status === 'SUBMITTED' || i.status === 'NEW').length,
    underReview: items.filter(i => i.status === 'UNDER_REVIEW').length,
    inProgress: items.filter(i => i.status === 'IN_PROGRESS').length,
    awaiting: items.filter(i => i.status === 'AWAITING_USER').length,
    resolved: items.filter(i => i.status === 'RESOLVED' || i.status === 'DONE' || i.status === 'CLOSED').length,
    criticalBugs: items.filter(i => i.priority === 'CRITICAL' && i.category === 'BUG_REPORT' && i.status !== 'RESOLVED' && i.status !== 'CLOSED').length
  }), [items]);

  const filtered = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return items.filter(fb => {
      if (catFilter !== 'ALL' && fb.category !== catFilter) return false;
      if (prioFilter !== 'ALL' && fb.priority !== prioFilter) return false;
      if (statusFilter !== 'ALL' && fb.status !== statusFilter) return false;
      if (needle) {
        const hay = `${fb.id} ${fb.shop_name ?? ''} ${fb.email} ${fb.subject} ${fb.message}`.toLowerCase();
        if (!hay.includes(needle)) return false;
      }
      return true;
    });
  }, [items, q, catFilter, prioFilter, statusFilter]);

  useEffect(() => { setPage(1); }, [q, catFilter, prioFilter, statusFilter]);

  const totalPages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const paged = filtered.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE);

  const saveUpdate = async (overrideStatus?: FeedbackStatus) => {
    if (!selected || !canEdit) return;
    const nextStatus = overrideStatus ?? statusDraft;
    setBusy(true);
    setError(null);
    try {
      await adminApi.updateFeedbackStatus({
        id: selected.id,
        status: nextStatus,
        assigned_admin: assignDraft.trim() || null,
        admin_response: responseDraft.trim() ? responseDraft.trim() : undefined,
        owner_uid: selected.uid,
        shop_id: selected.shop_id ?? null,
        shop_name: selected.shop_name ?? null
      });
      await load();
      const updated: AdminFeedbackItem = {
        ...selected,
        status: nextStatus,
        assigned_admin: assignDraft.trim() || null,
        admin_response: responseDraft.trim() || selected.admin_response
      };
      await openDetail(updated);
    } catch (e: any) {
      setError(e?.message ?? 'Update failed');
    } finally {
      setBusy(false);
    }
  };

  const handleAddInternalNote = async () => {
    if (!selected || !internalNoteDraft.trim() || !canEdit) return;
    setBusy(true);
    try {
      await addFeedbackInternalNote(selected.id, internalNoteDraft);
      setInternalNoteDraft('');
      setNotes(await listFeedbackInternalNotes(selected.id));
    } catch (e: any) {
      setError(e?.message ?? 'Failed to add internal note');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-5">
      {/* KPI Cards */}
      <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-2.5">
        {[
          { label: 'Total', val: kpis.total, cls: 'text-slate-900' },
          { label: 'Submitted', val: kpis.newCount, cls: 'text-indigo-700' },
          { label: 'Under Review', val: kpis.underReview, cls: 'text-indigo-700' },
          { label: 'In Progress', val: kpis.inProgress, cls: 'text-amber-700' },
          { label: 'Awaiting User', val: kpis.awaiting, cls: 'text-orange-700' },
          { label: 'Resolved', val: kpis.resolved, cls: 'text-emerald-700' },
          { label: 'Critical Bugs', val: kpis.criticalBugs, cls: 'text-rose-700' }
        ].map(k => (
          <div key={k.label} className="bg-white rounded-xl border border-slate-200 px-3 py-2.5">
            <p className="text-[11px] font-bold text-slate-500 truncate">{k.label}</p>
            <p className={`text-xl font-extrabold tabular-nums ${k.cls}`}>{k.val}</p>
          </div>
        ))}
      </div>

      {error && <p className="rounded-xl bg-rose-50 border border-rose-200 p-3 text-xs text-rose-800">{error}</p>}

      {/* Filters */}
      <div className="bg-white rounded-2xl border border-slate-200 p-3 flex flex-wrap gap-2">
        <div className="relative flex-1 min-w-[200px]">
          <Search className="w-4 h-4 absolute left-3 top-2.5 text-slate-400" />
          <input
            value={q}
            onChange={e => setQ(e.target.value)}
            placeholder="Search ID, shop, user, subject..."
            className="w-full h-9 pl-9 pr-3 rounded-lg border border-slate-200 text-xs focus:border-indigo-600 focus:outline-none"
          />
        </div>
        <select value={catFilter} onChange={e => setCatFilter(e.target.value)} className="h-9 px-2.5 rounded-lg border border-slate-200 text-xs bg-white">
          <option value="ALL">All Categories</option>
          <option value="BUG_REPORT">Bug Report</option>
          <option value="FEATURE_REQUEST">Feature Request</option>
          <option value="UI_UX">UI/UX</option>
          <option value="PERFORMANCE">Performance</option>
          <option value="BILLING">Billing</option>
          <option value="PAYMENT">Payment</option>
          <option value="GENERAL">General</option>
        </select>
        <select value={prioFilter} onChange={e => setPrioFilter(e.target.value)} className="h-9 px-2.5 rounded-lg border border-slate-200 text-xs bg-white">
          <option value="ALL">All Priorities</option>
          <option value="CRITICAL">Critical</option>
          <option value="HIGH">High</option>
          <option value="MEDIUM">Medium</option>
          <option value="LOW">Low</option>
        </select>
        <select value={statusFilter} onChange={e => setStatusFilter(e.target.value)} className="h-9 px-2.5 rounded-lg border border-slate-200 text-xs bg-white">
          <option value="ALL">All Statuses</option>
          {STATUS_OPTIONS.map(s => <option key={s} value={s}>{s.replace(/_/g, ' ')}</option>)}
        </select>
      </div>

      {/* Feedback Table */}
      <div className="bg-white rounded-2xl border border-slate-200 overflow-x-auto">
        <table className="w-full text-left border-collapse text-xs" data-testid="admin-feedback-table">
          <thead className="bg-slate-50 border-b border-slate-200 text-[11px] font-bold uppercase text-slate-500">
            <tr>
              <th className="px-3 py-2.5">ID</th>
              <th className="px-3 py-2.5">Shop</th>
              <th className="px-3 py-2.5">Submitted By</th>
              <th className="px-3 py-2.5">Category</th>
              <th className="px-3 py-2.5">Subject</th>
              <th className="px-3 py-2.5">Priority</th>
              <th className="px-3 py-2.5">Submitted</th>
              <th className="px-3 py-2.5">Status</th>
              <th className="px-3 py-2.5">Assigned</th>
              <th className="px-3 py-2.5 text-right">Action</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-200 text-slate-800">
            {loading && (
              <tr><td colSpan={10} className="px-3 py-8 text-center text-slate-500">Loading feedback…</td></tr>
            )}
            {!loading && paged.length === 0 && (
              <tr><td colSpan={10} className="px-3 py-8 text-center text-slate-500">No feedback matches your filters.</td></tr>
            )}
            {paged.map(fb => (
              <tr key={fb.id} className="hover:bg-slate-50">
                <td className="px-3 py-2.5 font-mono text-[11px] text-slate-500">#{fb.id.slice(0, 6)}</td>
                <td className="px-3 py-2.5 font-semibold text-slate-900">{fb.shop_name || '—'}</td>
                <td className="px-3 py-2.5 text-slate-600">{fb.email || fb.uid.slice(0, 8)}</td>
                <td className="px-3 py-2.5 text-slate-600">{fb.category.replace(/_/g, ' ')}</td>
                <td className="px-3 py-2.5 font-medium text-slate-900 max-w-[220px] truncate">{fb.subject}</td>
                <td className="px-3 py-2.5">
                  <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${PRIORITY_BADGE[fb.priority] ?? PRIORITY_BADGE.MEDIUM}`}>
                    {fb.priority}
                  </span>
                </td>
                <td className="px-3 py-2.5 whitespace-nowrap text-slate-500">{fb.created_at ? fb.created_at.slice(0, 10) : '—'}</td>
                <td className="px-3 py-2.5">
                  <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${STATUS_BADGE[fb.status] ?? STATUS_BADGE.SUBMITTED}`}>
                    {fb.status.replace(/_/g, ' ')}
                  </span>
                </td>
                <td className="px-3 py-2.5 text-slate-600">{fb.assigned_admin || '—'}</td>
                <td className="px-3 py-2.5 text-right">
                  <button
                    type="button"
                    onClick={() => openDetail(fb)}
                    className="h-7 px-2.5 rounded-lg border border-indigo-200 bg-indigo-50 text-indigo-700 font-semibold hover:bg-indigo-100"
                  >
                    Manage
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {totalPages > 1 && (
        <div className="flex justify-between items-center text-xs text-slate-600">
          <span>Page {page} of {totalPages} ({filtered.length} total)</span>
          <div className="flex gap-1.5">
            <button type="button" disabled={page <= 1} onClick={() => setPage(p => p - 1)} className="h-8 px-3 rounded-lg border border-slate-200 bg-white disabled:opacity-40">Prev</button>
            <button type="button" disabled={page >= totalPages} onClick={() => setPage(p => p + 1)} className="h-8 px-3 rounded-lg border border-slate-200 bg-white disabled:opacity-40">Next</button>
          </div>
        </div>
      )}

      {/* Detail Modal */}
      {selected && (
        <div className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-3">
          <div className="bg-white rounded-2xl border border-slate-200 shadow-2xl w-full max-w-2xl max-h-[90vh] flex flex-col overflow-hidden">
            <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between">
              <div>
                <p className="text-[11px] font-mono text-slate-400">#{selected.id}</p>
                <h3 className="text-base font-bold text-slate-900">{selected.subject}</h3>
              </div>
              <button type="button" onClick={() => setSelected(null)} className="w-8 h-8 rounded-lg hover:bg-slate-100 flex items-center justify-center">
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto p-5 space-y-4 text-xs">
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 bg-slate-50 rounded-xl p-3 border border-slate-200">
                <div><span className="text-slate-400 block">Shop</span><b>{selected.shop_name || '—'}</b></div>
                <div><span className="text-slate-400 block">User</span><b>{selected.email}</b></div>
                <div><span className="text-slate-400 block">Platform</span><b>{selected.platform || 'Web'}</b></div>
                <div><span className="text-slate-400 block">App Version</span><b>{selected.app_version || '—'}</b></div>
              </div>

              <div className="space-y-1">
                <p className="font-bold text-slate-600">Description</p>
                <p className="p-3 rounded-xl border border-slate-200 bg-white whitespace-pre-wrap text-slate-800">{selected.description || selected.message}</p>
              </div>

              {selected.attachment_data_url && (
                <div>
                  <p className="font-bold text-slate-600 mb-1">Attachment ({selected.attachment_name})</p>
                  <img src={selected.attachment_data_url} alt="Attachment" className="max-h-56 rounded-xl border border-slate-200" />
                </div>
              )}

              {/* Public Replies */}
              <div className="space-y-1.5">
                <p className="font-bold text-slate-600">Conversation ({replies.length})</p>
                {replies.map(r => (
                  <div key={r.id} className={`p-2.5 rounded-xl border ${r.author_role === 'ADMIN' ? 'bg-indigo-50 border-indigo-200' : 'bg-slate-50 border-slate-200'}`}>
                    <div className="flex justify-between text-[10px] font-bold text-slate-500">
                      <span>{r.author_role === 'ADMIN' ? `Admin (${r.author_email})` : `Owner (${r.author_email})`}</span>
                      <span>{r.created_at ? r.created_at.slice(0, 10) : ''}</span>
                    </div>
                    <p className="mt-0.5 text-slate-800">{r.message}</p>
                  </div>
                ))}
              </div>

              {/* Admin Controls */}
              {canEdit && (
                <div className="rounded-xl border border-indigo-200 bg-indigo-50/40 p-3.5 space-y-3">
                  <div className="grid sm:grid-cols-2 gap-3">
                    <label className="block font-bold text-slate-700">
                      Status
                      <select value={statusDraft} onChange={e => setStatusDraft(e.target.value as FeedbackStatus)} className="w-full h-9 px-2.5 rounded-lg border border-slate-300 bg-white mt-1">
                        {STATUS_OPTIONS.map(s => <option key={s} value={s}>{s.replace(/_/g, ' ')}</option>)}
                      </select>
                    </label>
                    <label className="block font-bold text-slate-700">
                      Assign Admin (email)
                      <input value={assignDraft} onChange={e => setAssignDraft(e.target.value)} placeholder="admin@yorledger.in" className="w-full h-9 px-2.5 rounded-lg border border-slate-300 bg-white mt-1" />
                    </label>
                  </div>
                  <label className="block font-bold text-slate-700">
                    Response to Shop Owner (visible to owner)
                    <textarea rows={2} value={responseDraft} onChange={e => setResponseDraft(e.target.value)} placeholder="Write a response or ask for more details..." className="w-full p-2.5 rounded-lg border border-slate-300 bg-white mt-1" />
                  </label>
                  <div className="flex flex-wrap gap-2">
                    <button type="button" disabled={busy} onClick={() => saveUpdate()} className="h-9 px-4 rounded-lg bg-indigo-700 text-white font-bold inline-flex items-center gap-1.5 disabled:opacity-50">
                      <Send className="w-3.5 h-3.5" /> Save &amp; Notify Owner
                    </button>
                    <button type="button" disabled={busy} onClick={() => saveUpdate('RESOLVED')} className="h-9 px-3 rounded-lg bg-emerald-700 text-white font-bold inline-flex items-center gap-1.5 disabled:opacity-50">
                      <CheckCircle2 className="w-3.5 h-3.5" /> Mark Resolved
                    </button>
                    <button type="button" disabled={busy} onClick={() => saveUpdate('AWAITING_USER')} className="h-9 px-3 rounded-lg border border-orange-300 bg-orange-50 text-orange-800 font-bold disabled:opacity-50">
                      Request Info
                    </button>
                    <button type="button" disabled={busy} onClick={() => saveUpdate(selected.status === 'CLOSED' ? 'UNDER_REVIEW' : 'CLOSED')} className="h-9 px-3 rounded-lg border border-slate-300 bg-white text-slate-700 font-bold disabled:opacity-50">
                      {selected.status === 'CLOSED' ? 'Reopen' : 'Close'}
                    </button>
                  </div>
                </div>
              )}

              {/* Internal Admin Notes (NEVER visible to shop owners) */}
              <div className="rounded-xl border border-amber-200 bg-amber-50/60 p-3.5 space-y-2">
                <p className="font-bold text-amber-900 flex items-center gap-1.5">
                  <Lock className="w-3.5 h-3.5" /> Internal Admin Notes (Hidden from Shop Owners)
                </p>
                {notes.map(n => (
                  <div key={n.id} className="p-2 rounded-lg bg-white border border-amber-200 text-xs">
                    <span className="text-[10px] font-bold text-slate-500">{n.author_email} · {n.created_at ? n.created_at.slice(0, 10) : ''}</span>
                    <p className="text-slate-800 mt-0.5">{n.note}</p>
                  </div>
                ))}
                {canEdit && (
                  <div className="flex gap-2">
                    <input
                      value={internalNoteDraft}
                      onChange={e => setInternalNoteDraft(e.target.value)}
                      placeholder="Add internal investigation note..."
                      className="flex-1 h-9 px-2.5 rounded-lg border border-amber-300 bg-white text-xs"
                    />
                    <button type="button" disabled={busy || !internalNoteDraft.trim()} onClick={handleAddInternalNote} className="h-9 px-3 rounded-lg bg-amber-700 text-white font-bold disabled:opacity-50">
                      Add Note
                    </button>
                  </div>
                )}
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
