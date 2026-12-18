import React, { useEffect, useRef, useState } from 'react';
import {
  MessageSquarePlus,
  Send,
  ImagePlus,
  Trash2,
  Loader2,
  CheckCircle2,
  ChevronDown,
  ChevronUp
} from 'lucide-react';
import {
  AdminFeedbackItem,
  FeedbackCategory,
  FeedbackPriority,
  FeedbackReply,
  FeedbackStatus
} from '@yorbalance/shared';
import { useAuth } from '../../context/AuthContext';
import { useI18n } from '../../i18n';
import { INSTALLED_VERSION } from '../../lib/appUpdate';
import {
  addFeedbackReply,
  compressFeedbackAttachment,
  currentPlatformLabel,
  listFeedbackReplies,
  listMyFeedback,
  submitFeedback
} from '../../lib/feedback';

const CATEGORIES: { id: FeedbackCategory; label: string }[] = [
  { id: 'BUG_REPORT', label: 'Bug Report' },
  { id: 'FEATURE_REQUEST', label: 'Feature Request' },
  { id: 'UI_UX', label: 'UI/UX Improvement' },
  { id: 'PERFORMANCE', label: 'Performance Issue' },
  { id: 'BILLING', label: 'Billing Issue' },
  { id: 'PAYMENT', label: 'Payment Issue' },
  { id: 'GENERAL', label: 'General Feedback' }
];

const PRIORITIES: { id: FeedbackPriority; label: string }[] = [
  { id: 'LOW', label: 'Low' },
  { id: 'MEDIUM', label: 'Medium' },
  { id: 'HIGH', label: 'High' },
  { id: 'CRITICAL', label: 'Critical' }
];

const STATUS_STYLE: Record<string, string> = {
  SUBMITTED: 'bg-slate-100 text-slate-700',
  UNDER_REVIEW: 'bg-indigo-100 text-indigo-800',
  IN_PROGRESS: 'bg-amber-100 text-amber-800',
  AWAITING_USER: 'bg-orange-100 text-orange-800',
  RESOLVED: 'bg-emerald-100 text-emerald-800',
  CLOSED: 'bg-slate-200 text-slate-700',
  REJECTED: 'bg-rose-100 text-rose-800'
};

export const FeedbackSection: React.FC = () => {
  const { shop, user } = useAuth();
  const { fmtDate } = useI18n();
  const [category, setCategory] = useState<FeedbackCategory>('BUG_REPORT');
  const [priority, setPriority] = useState<FeedbackPriority>('MEDIUM');
  const [subject, setSubject] = useState('');
  const [description, setDescription] = useState('');
  const [attachment, setAttachment] = useState<{ dataUrl: string; name: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [items, setItems] = useState<AdminFeedbackItem[]>([]);
  const [loadingList, setLoadingList] = useState(true);
  const [openId, setOpenId] = useState<string | null>(null);
  const [replies, setReplies] = useState<Record<string, FeedbackReply[]>>({});
  const [replyDraft, setReplyDraft] = useState('');
  const [replyBusy, setReplyBusy] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);

  const load = async () => {
    setLoadingList(true);
    try {
      setItems(await listMyFeedback());
    } catch {
      // ignore initial error
    } finally {
      setLoadingList(false);
    }
  };

  useEffect(() => {
    load();
  }, []);

  const toggleThread = async (id: string) => {
    if (openId === id) {
      setOpenId(null);
      return;
    }
    setOpenId(id);
    if (!replies[id]) {
      try {
        const list = await listFeedbackReplies(id);
        setReplies(prev => ({ ...prev, [id]: list }));
      } catch { /* ignore */ }
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!shop) return;
    setBusy(true);
    setMsg(null);
    try {
      await submitFeedback({
        shopId: shop.id,
        shopName: shop.name,
        category,
        subject,
        description,
        priority,
        attachment
      });
      setSubject('');
      setDescription('');
      setAttachment(null);
      setMsg({ ok: true, text: 'Feedback submitted. Our team will review it shortly.' });
      await load();
    } catch (err: any) {
      setMsg({ ok: false, text: err?.message ?? 'Failed to submit feedback' });
    } finally {
      setBusy(false);
    }
  };

  const sendReply = async (fbId: string) => {
    if (!replyDraft.trim() || replyBusy) return;
    setReplyBusy(true);
    try {
      await addFeedbackReply(fbId, replyDraft, 'OWNER');
      setReplyDraft('');
      const list = await listFeedbackReplies(fbId);
      setReplies(prev => ({ ...prev, [fbId]: list }));
      await load();
    } catch (err: any) {
      setMsg({ ok: false, text: err?.message ?? 'Failed to send reply' });
    } finally {
      setReplyBusy(false);
    }
  };

  const field = 'w-full h-11 px-3 rounded-xl border border-slate-300 bg-white text-sm text-slate-900 focus:border-indigo-600 focus:outline-none';

  return (
    <div className="space-y-6">
      {msg && (
        <p className={`p-3 rounded-xl text-xs font-semibold flex items-center gap-2 ${msg.ok ? 'bg-emerald-50 text-emerald-800 border border-emerald-200' : 'bg-rose-50 text-rose-800 border border-rose-200'}`}>
          {msg.ok && <CheckCircle2 className="w-4 h-4 shrink-0" />}
          {msg.text}
        </p>
      )}

      {/* Submission Form */}
      <form onSubmit={handleSubmit} className="rounded-2xl border border-slate-200 bg-slate-50/70 p-4 space-y-3" data-testid="feedback-form">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-sm font-bold text-slate-900 flex items-center gap-1.5">
            <MessageSquarePlus className="w-4 h-4 text-indigo-700" /> Submit Feedback or Support Request
          </h3>
          <span className="text-[11px] text-slate-500">
            {shop?.name} · v{INSTALLED_VERSION} · {currentPlatformLabel()}
          </span>
        </div>

        <div className="grid sm:grid-cols-2 gap-3">
          <label className="block text-xs font-bold text-slate-700">
            Category
            <select
              data-testid="fb-category"
              value={category}
              onChange={e => setCategory(e.target.value as FeedbackCategory)}
              className={`${field} mt-1`}
            >
              {CATEGORIES.map(c => (
                <option key={c.id} value={c.id}>{c.label}</option>
              ))}
            </select>
          </label>
          <label className="block text-xs font-bold text-slate-700">
            Priority
            <select
              data-testid="fb-priority"
              value={priority}
              onChange={e => setPriority(e.target.value as FeedbackPriority)}
              className={`${field} mt-1`}
            >
              {PRIORITIES.map(p => (
                <option key={p.id} value={p.id}>{p.label}</option>
              ))}
            </select>
          </label>
        </div>

        <label className="block text-xs font-bold text-slate-700">
          Subject *
          <input
            data-testid="fb-subject"
            required
            maxLength={120}
            value={subject}
            onChange={e => setSubject(e.target.value)}
            placeholder="Brief summary of the issue or suggestion"
            className={`${field} mt-1`}
          />
        </label>

        <label className="block text-xs font-bold text-slate-700">
          Detailed Description *
          <textarea
            data-testid="fb-description"
            required
            rows={3}
            maxLength={3500}
            value={description}
            onChange={e => setDescription(e.target.value)}
            placeholder="Describe what happened, steps to reproduce, or what you would like improved..."
            className="w-full px-3 py-2 rounded-xl border border-slate-300 bg-white text-sm text-slate-900 focus:border-indigo-600 focus:outline-none mt-1"
          />
        </label>

        <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
          <div className="flex items-center gap-2">
            <input
              ref={fileRef}
              type="file"
              accept="image/png,image/jpeg,image/webp"
              className="hidden"
              onChange={async e => {
                const f = e.target.files?.[0];
                e.target.value = '';
                if (!f) return;
                try {
                  setAttachment(await compressFeedbackAttachment(f));
                } catch (err: any) {
                  setMsg({ ok: false, text: err?.message ?? 'Invalid attachment' });
                }
              }}
            />
            <button
              type="button"
              onClick={() => fileRef.current?.click()}
              className="h-9 px-3 rounded-xl border border-slate-300 bg-white text-xs font-semibold text-slate-700 hover:bg-slate-50 inline-flex items-center gap-1.5"
            >
              <ImagePlus className="w-4 h-4" />
              {attachment ? attachment.name : 'Attach Screenshot (Optional)'}
            </button>
            {attachment && (
              <button
                type="button"
                onClick={() => setAttachment(null)}
                className="h-9 px-2.5 rounded-xl border border-rose-200 bg-rose-50 text-rose-700 text-xs font-semibold inline-flex items-center gap-1"
              >
                <Trash2 className="w-3.5 h-3.5" /> Remove
              </button>
            )}
          </div>

          <button
            type="submit"
            data-testid="fb-submit-btn"
            disabled={busy}
            className="h-10 px-5 rounded-xl bg-indigo-700 hover:bg-indigo-800 text-white text-xs font-bold inline-flex items-center gap-2 disabled:opacity-60"
          >
            {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <Send className="w-4 h-4" />}
            Submit Feedback
          </button>
        </div>

        <p className="text-[11px] text-slate-400">
          Auto-captured: {user?.email} · Shop {shop?.name}
        </p>
      </form>

      {/* My Feedback History */}
      <div className="space-y-2.5">
        <h3 className="text-sm font-bold text-slate-900">My Feedback ({items.length})</h3>
        {loadingList ? (
          <div className="py-6 text-center text-xs text-slate-500">Loading your feedback…</div>
        ) : items.length === 0 ? (
          <div className="rounded-xl border border-slate-200 p-6 text-center text-xs text-slate-500">
            No feedback submitted yet.
          </div>
        ) : (
          <div className="rounded-xl border border-slate-200 divide-y divide-slate-200 overflow-hidden" data-testid="my-feedback-list">
            {items.map(fb => {
              const isOpen = openId === fb.id;
              const stCls = STATUS_STYLE[fb.status] ?? STATUS_STYLE.SUBMITTED;
              const thread = replies[fb.id] ?? [];
              return (
                <div key={fb.id} className="bg-white">
                  <button
                    type="button"
                    onClick={() => toggleThread(fb.id)}
                    className="w-full px-3.5 py-3 flex items-center justify-between gap-3 text-left hover:bg-slate-50"
                  >
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="font-mono text-[11px] text-slate-400">#{fb.id.slice(0, 6)}</span>
                        <span className="text-xs font-bold text-slate-900 truncate">{fb.subject}</span>
                        <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${stCls}`}>
                          {fb.status.replace(/_/g, ' ')}
                        </span>
                      </div>
                      <p className="text-[11px] text-slate-500 mt-0.5">
                        {fb.category.replace(/_/g, ' ')} · Submitted {fb.created_at ? fmtDate(fb.created_at.slice(0, 10)) : '—'}
                        {fb.updated_at ? ` · Updated ${fmtDate(fb.updated_at.slice(0, 10))}` : ''}
                      </p>
                      {fb.admin_response && (
                        <p className="text-xs text-indigo-800 mt-1 line-clamp-1">
                          <b>Admin response:</b> {fb.admin_response}
                        </p>
                      )}
                    </div>
                    {isOpen ? <ChevronUp className="w-4 h-4 text-slate-400 shrink-0" /> : <ChevronDown className="w-4 h-4 text-slate-400 shrink-0" />}
                  </button>

                  {isOpen && (
                    <div className="px-3.5 pb-3.5 pt-2 border-t border-slate-100 bg-slate-50/60 space-y-3 text-xs">
                      <p className="text-slate-800 whitespace-pre-wrap">{fb.description || fb.message}</p>
                      {fb.attachment_data_url && (
                        <img src={fb.attachment_data_url} alt={fb.attachment_name ?? 'Attachment'} className="max-h-48 rounded-lg border border-slate-200" />
                      )}

                      {thread.length > 0 && (
                        <div className="space-y-1.5 pt-1">
                          <p className="text-[11px] font-bold text-slate-500 uppercase">Conversation</p>
                          {thread.map(r => (
                            <div
                              key={r.id}
                              className={`p-2.5 rounded-lg border text-xs ${
                                r.author_role === 'ADMIN'
                                  ? 'bg-indigo-50 border-indigo-200 text-indigo-950'
                                  : 'bg-white border-slate-200 text-slate-800'
                              }`}
                            >
                              <div className="flex justify-between text-[10px] font-bold opacity-75 mb-0.5">
                                <span>{r.author_role === 'ADMIN' ? 'YorLedger Support' : 'You'}</span>
                                <span>{r.created_at ? fmtDate(r.created_at.slice(0, 10)) : ''}</span>
                              </div>
                              <p>{r.message}</p>
                            </div>
                          ))}
                        </div>
                      )}

                      {fb.status !== 'CLOSED' && fb.status !== 'REJECTED' && (
                        <div className="flex gap-2 pt-1">
                          <input
                            value={replyDraft}
                            onChange={e => setReplyDraft(e.target.value)}
                            placeholder="Write a reply…"
                            className="flex-1 h-9 px-3 rounded-lg border border-slate-300 bg-white text-xs focus:border-indigo-600 focus:outline-none"
                          />
                          <button
                            type="button"
                            disabled={replyBusy || !replyDraft.trim()}
                            onClick={() => sendReply(fb.id)}
                            className="h-9 px-3.5 rounded-lg bg-indigo-700 text-white text-xs font-bold disabled:opacity-50"
                          >
                            {replyBusy ? 'Sending…' : 'Reply'}
                          </button>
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
    </div>
  );
};
