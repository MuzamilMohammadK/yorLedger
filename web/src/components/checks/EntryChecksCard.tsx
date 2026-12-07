import React, { useState } from 'react';
import { AlertTriangle, CheckCircle2 } from 'lucide-react';
import { EntryIssue } from '@yorbalance/shared';
import { api } from '../../lib/api';
import { useLive } from '../../lib/useLiveData';

const SEV: Record<EntryIssue['severity'], { label: string; cls: string }> = {
  high: { label: 'Fix now', cls: 'bg-rose-50 text-rose-800 border-rose-200' },
  medium: { label: 'Check', cls: 'bg-amber-50 text-amber-900 border-amber-200' },
  low: { label: 'Note', cls: 'bg-slate-100 text-slate-700 border-slate-200' }
};

/** Dashboard: problems found in the shop's own entries. */
export const EntryChecksCard: React.FC = () => {
  const { data: issues } = useLive(() => api.getEntryIssues(), []);
  const [all, setAll] = useState(false);
  const list = issues ?? [];
  const shown = all ? list : list.slice(0, 4);

  return (
    <section className="space-y-3" aria-labelledby="checks-h">
      <div className="rounded-2xl border border-slate-200 bg-white p-4">
        <div className="flex items-center justify-between gap-2">
          <h2 id="checks-h" className="text-lg font-bold text-slate-900">Check these entries</h2>
          {issues != null && <span className="text-sm text-slate-500">{list.length ? `${list.length} found` : ''}</span>}
        </div>
        {issues == null ? (
          <p className="text-sm text-slate-500 mt-2">Checking…</p>
        ) : list.length === 0 ? (
          <p className="mt-2 text-sm font-semibold text-emerald-700 flex items-center gap-1.5"><CheckCircle2 className="w-4 h-4" /> No problems found in your bills, payments and parties.</p>
        ) : (
          <>
            <ul className="mt-3 divide-y divide-slate-100">
              {shown.map((i, n) => (
                <li key={`${i.code}-${n}`} className="py-2.5 flex items-start gap-3">
                  <span className={`shrink-0 mt-0.5 px-2 py-0.5 rounded-md border text-xs font-bold ${SEV[i.severity].cls}`}>{SEV[i.severity].label}</span>
                  <div className="min-w-0">
                    <p className="font-semibold text-slate-900">{i.title}</p>
                    <p className="text-sm text-slate-600">{i.detail}</p>
                  </div>
                </li>
              ))}
            </ul>
            {list.length > 4 && (
              <button type="button" onClick={() => setAll(!all)} className="mt-1 h-10 text-sm font-bold text-indigo-800">
                {all ? 'Show less' : `Show all ${list.length}`}
              </button>
            )}
            <p className="mt-2 text-xs text-slate-500 flex items-center gap-1"><AlertTriangle className="w-3.5 h-3.5" /> These are reminders based on GST and income-tax rules. Ask your accountant when unsure.</p>
          </>
        )}
      </div>
    </section>
  );
};
