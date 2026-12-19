import React, { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Boxes, Package, Brush, BarChart3, RefreshCw } from 'lucide-react';
import { useLive } from '../lib/useLiveData';
import { api } from '../lib/api';
import { todayIST } from '../lib/data/util';
import { StockTallyView } from '../components/stock/StockTallyView';
import { PolishingView } from '../components/stock/PolishingView';
import { StockAnalyticsView } from '../components/stock/StockAnalyticsView';
import { TallySection } from '../components/tally/TallySection';
import { FeatureGate, useFeature } from '../components/ui/FeatureGate';

type Tab = 'hsn_tally' | 'tally' | 'polishing' | 'analytics';
const TABS: Tab[] = ['hsn_tally', 'tally', 'polishing', 'analytics'];

export const StockPage: React.FC = () => {
  const canAccessTally = useFeature('stock_tally');
  const [params, setParams] = useSearchParams();
  const rawTab = params.get('tab');
  const defaultTab: Tab = canAccessTally ? 'hsn_tally' : 'tally';
  const tab: Tab = TABS.includes(rawTab as Tab) ? (rawTab as Tab) : defaultTab;
  const setTab = (t: Tab) => setParams(t === defaultTab ? {} : { tab: t });

  useEffect(() => {
    if (rawTab && !TABS.includes(rawTab as Tab)) setParams({}, { replace: true });
  }, [rawTab, setParams]);

  // Polishing and analysis use one date range (this month by default).
  const now = new Date();
  const firstOfMonth = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-01`;
  const [dateFilter, setDateFilter] = useState({ from: firstOfMonth, to: todayIST() });

  const [tick, setTick] = useState(0);
  const reload = () => setTick(t => t + 1);

  const { data: tallyData } = useLive(() => api.getStockTally(), [tick]);
  const { data: polishingData } = useLive(
    () => api.getPolishing(dateFilter),
    [dateFilter.from, dateFilter.to, tick]
  );
  const { data: analysisData } = useLive(
    () => api.getStockProductionAnalysis(dateFilter),
    [dateFilter.from, dateFilter.to, tick]
  );

  const tally = tallyData ?? [];

  const tabs: Array<{ id: Tab; label: string; icon: typeof Package; count?: number }> = [
    ...(canAccessTally ? [{ id: 'hsn_tally' as Tab, label: 'Tally & HSN', icon: Boxes }] : []),
    { id: 'tally', label: 'Finished Stock', icon: Package, count: tally.length },
    { id: 'polishing', label: 'Polishing', icon: Brush, count: polishingData?.totals.pending_sarees },
    { id: 'analytics', label: 'Stock Analysis', icon: BarChart3 }
  ];

  return (
    <FeatureGate feature="stock_management" title="Stock & Production">
    <div className="space-y-6">
      <div className="space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="flex items-center gap-2.5">
            <div>
              <h1 className="text-2xl font-black text-slate-900 tracking-tight">Stock &amp; Production</h1>
              <p className="text-xs font-semibold text-slate-500">
                Tally &amp; HSN, finished sarees, polishing and stock analysis
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={reload}
            className="h-10 px-3.5 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-xs font-bold flex items-center gap-2 self-start sm:self-auto shadow-sm transition-colors"
          >
            <RefreshCw className="w-3.5 h-3.5 text-slate-500" />
            <span>Refresh</span>
          </button>
        </div>

        <div className="flex items-center gap-1.5 p-1.5 bg-slate-200/70 rounded-2xl overflow-x-auto no-scrollbar" role="tablist">
          {tabs.map(t => {
            const Icon = t.icon;
            const isActive = tab === t.id;
            return (
              <button
                key={t.id}
                role="tab"
                aria-selected={isActive}
                onClick={() => setTab(t.id)}
                className={`flex items-center gap-2 px-4 py-2.5 rounded-xl text-xs font-bold whitespace-nowrap transition-all ${
                  isActive
                    ? 'bg-white text-slate-900 shadow-sm'
                    : 'text-slate-600 hover:text-slate-900 hover:bg-white/50'
                }`}
              >
                <Icon className={`w-4 h-4 ${isActive ? 'text-brand-900' : 'text-slate-400'}`} />
                <span>{t.label}</span>
                {t.count !== undefined && t.count > 0 && (
                  <span
                    className={`px-1.5 py-0.2 rounded-full text-[10px] font-extrabold ${
                      isActive ? 'bg-brand-50 text-brand-900' : 'bg-slate-300 text-slate-700'
                    }`}
                  >
                    {t.count}
                  </span>
                )}
              </button>
            );
          })}
        </div>
      </div>

      <div>
        {tab === 'hsn_tally' && (
          <FeatureGate feature="stock_tally" title="Stock & Tally">
            <TallySection />
          </FeatureGate>
        )}

        {tab === 'tally' && (
          <StockTallyView items={tally} onRefresh={reload} />
        )}

        {tab === 'polishing' && (
          <PolishingView
            data={
              polishingData ?? {
                batches: [],
                totals: {
                  total_entries: 0,
                  total_sarees_sent: 0,
                  total_sarees_received: 0,
                  pending_sarees: 0,
                  total_cost_paise: 0
                },
                person_summaries: []
              }
            }
            filter={dateFilter}
            onFilterChange={setDateFilter}
            onRefresh={reload}
          />
        )}

        {tab === 'analytics' && (
          <FeatureGate feature="advanced_analytics" title="Stock Analysis">
          <StockAnalyticsView
            analysis={
              analysisData ?? {
                stock_value_paise: 0,
                sarees_in_stock: 0,
                sarees_with_weavers: 0,
                sarees_at_polishing: 0,
                raw_material_balance_kg: 0,
                monthly_comparison: [],
                polishing_cost_by_person: [],
                raw_material_by_weaver: []
              }
            }
            filter={dateFilter}
            onFilterChange={setDateFilter}
          />
          </FeatureGate>
        )}
      </div>
    </div>
    </FeatureGate>
  );
};
