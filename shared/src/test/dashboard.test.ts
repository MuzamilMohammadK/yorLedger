import { test } from 'node:test';
import assert from 'node:assert';
import { periodRange, dashboardFigures, dashboardSeries, computeBusinessDashboard, toIstDateKey, istRangeBounds, DashBill } from '../dashboard.js';

test('periods use the Indian financial year and quarters', () => {
  assert.deepStrictEqual(periodRange('this_fy', '2026-11-11'), { from: '2026-04-01', to: '2026-11-11' });
  assert.deepStrictEqual(periodRange('this_fy', '2027-02-10'), { from: '2026-04-01', to: '2027-02-10' });
  assert.deepStrictEqual(periodRange('this_quarter', '2026-11-11'), { from: '2026-10-01', to: '2026-11-11' });
  assert.deepStrictEqual(periodRange('this_quarter', '2027-02-10'), { from: '2027-01-01', to: '2027-02-10' });
  assert.deepStrictEqual(periodRange('last_30_days', '2026-11-11'), { from: '2026-10-13', to: '2026-11-11' });
});

const B = (id: string, kind: DashBill['kind'], date: string, gt: number, ret = 0, paid = 0): DashBill =>
  ({ id, kind, bill_date: date, grand_total: gt, returned_total: ret, paid_total: paid, amount_due: gt - ret - paid });

const bills = [
  B('s1', 'SALE', '2026-11-02', 100000, 0, 100000),   // settled
  B('s2', 'SALE', '2026-11-05', 50000, 10000, 0),     // pending 40000
  B('p1', 'PURCHASE', '2026-11-06', 80000, 0, 30000), // pending 50000
  B('j1', 'JOB_WORK', '2026-10-20', 20000, 0, 0),     // outside this month, still payable
];

test('figures: counts, pending / settled, net balance as of today', () => {
  const f = dashboardFigures('this_month', '2026-11-11', bills, [{ date: '2026-11-02' }, { date: '2026-10-25' }], [{ date: '2026-11-05' }]);
  assert.strictEqual(f.bills_count, 3);
  assert.strictEqual(f.total_transactions, 3 + 1 + 1);
  assert.strictEqual(f.pending_count, 2);
  assert.strictEqual(f.pending_amount, 40000 + 50000);
  assert.strictEqual(f.settled_count, 1);
  assert.strictEqual(f.settled_amount, 100000);
  assert.strictEqual(f.total_value, 100000 + 40000 + 80000);
  assert.strictEqual(f.sales, 140000);
  assert.strictEqual(f.purchases, 80000);
  assert.strictEqual(f.to_collect, 40000);
  assert.strictEqual(f.to_pay, 50000 + 20000);       // job work from October still counts: position as of today
  assert.strictEqual(f.net_balance, 40000 - 70000);
});

test('series: daily buckets for this month, monthly for FY', () => {
  const d = dashboardSeries('this_month', '2026-11-11', bills, [], []);
  assert.strictEqual(d.buckets.length, 11);
  assert.strictEqual(d.buckets[4].sales, 40000);
  assert.deepStrictEqual(d.by_type, { sale: 2, purchase: 1, job_work: 0, payment: 0, return: 0 });
  const m = dashboardSeries('this_fy', '2026-11-11', bills, [], []);
  assert.strictEqual(m.buckets.length, 8); // Apr..Nov
  assert.strictEqual(m.buckets[6].job_work, 20000); // October
});

test('toIstDateKey normalizes ISO timestamps, DD/MM/YYYY, Date, and Timestamp-like objects in IST', () => {
  // 2026-11-30 18:29:59 UTC == 2026-11-30 23:59:59 IST
  assert.strictEqual(toIstDateKey('2026-11-30T18:29:59.000Z'), '2026-11-30');
  // 2026-11-30 18:30:00 UTC == 2026-12-01 00:00:00 IST
  assert.strictEqual(toIstDateKey('2026-11-30T18:30:00.000Z'), '2026-12-01');
  assert.strictEqual(toIstDateKey('18/12/2026'), '2026-12-18');
  assert.strictEqual(toIstDateKey({ toDate: () => new Date('2026-12-18T12:00:00Z') }), '2026-12-18');
  assert.strictEqual(toIstDateKey({ seconds: Math.floor(new Date('2026-12-01T00:00:00+05:30').getTime() / 1000) }), '2026-12-01');
  const bounds = istRangeBounds('2026-12-01', '2026-12-18');
  assert.strictEqual(bounds.startUtcMs, new Date('2026-12-01T00:00:00+05:30').getTime());
  assert.strictEqual(bounds.endExclusiveUtcMs, new Date('2026-12-19T00:00:00+05:30').getTime());
});

test('dashboard handles non-YYYY-MM-DD bill dates, IST month boundaries, all 5 periods, and invariants', () => {
  const today = '2026-12-18';
  // Mix of ISO timestamps across 30/11 23:59 IST -> 01/12 00:00 IST, DD/MM/YYYY, Timestamp-like, and YYYY-MM-DD
  const mixedBills = [
    B('nov-edge', 'SALE', '2026-11-30T18:29:59.000Z' as any, 100000, 0, 0),            // 30 Nov IST -> outside this_month
    B('dec-start', 'SALE', '2026-11-30T18:30:00.000Z' as any, 200000, 20000, 0),       // 01 Dec IST -> inside this_month, net 180000
    B('dec-mid', 'PURCHASE', '18/12/2026' as any, 150000, 0, 150000),                  // 18 Dec DD/MM/YYYY -> settled
    B('dec-ts', 'JOB_WORK', { toDate: () => new Date('2026-12-10T10:00:00Z') } as any, 50000, 0, 0), // 10 Dec Timestamp
    B('oct-bill', 'PURCHASE', '2026-10-15', 300000, 0, 0),                             // Q3 FY, outside last_30_days
    B('jul-bill', 'SALE', '2026-07-10', 400000, 0, 400000),                            // Q2 FY
  ];
  const pays = [{ date: '2026-12-12' }, { date: '18/12/2026' as any }];
  const rets = [{ date: '2026-12-05' }];

  const m = dashboardFigures('this_month', today, mixedBills, pays, rets);
  assert.strictEqual(m.bills_count, 3);
  assert.strictEqual(m.payments_count, 2);
  assert.strictEqual(m.returns_count, 1);
  assert.strictEqual(m.total_transactions, 6);
  assert.strictEqual(m.sales, 180000);
  assert.strictEqual(m.purchases, 150000);
  assert.strictEqual(m.job_work, 50000);
  assert.strictEqual(m.total_value, 180000 + 150000 + 50000);
  assert.strictEqual(m.pending_count, 2);
  assert.strictEqual(m.settled_count, 1);
  assert.strictEqual(m.pending_count + m.settled_count, m.bills_count);
  assert.strictEqual(m.to_collect, 100000 + 180000);
  assert.strictEqual(m.to_pay, 50000 + 300000);
  assert.strictEqual(m.net_balance, m.to_collect - m.to_pay);

  const l30 = dashboardFigures('last_30_days', today, mixedBills, pays, rets);
  assert.strictEqual(l30.bills_count, 4); // nov-edge + 3 dec bills

  const q = dashboardFigures('this_quarter', today, mixedBills, pays, rets);
  assert.strictEqual(q.bills_count, 5); // oct + nov + 3 dec

  const fy = dashboardFigures('this_fy', today, mixedBills, pays, rets);
  const all = dashboardFigures('all_time', today, mixedBills, pays, rets);
  assert.strictEqual(fy.bills_count, 6);
  assert.strictEqual(all.bills_count, 6);
  assert.strictEqual(all.total_value, all.sales + all.purchases + all.job_work);

  // Sum of non-overlapping monthly buckets in series equals all-time total_value
  const ser = dashboardSeries('all_time', today, mixedBills, pays, rets);
  const bucketSum = ser.buckets.reduce((s, b) => s + b.sales + b.purchases + b.job_work, 0);
  assert.strictEqual(bucketSum, all.total_value);
});

test('computeBusinessDashboard reconciles sales, collections, purchases, returns, job work, cash/bank & inventory', () => {
  const today = '2026-12-18';
  assert.deepStrictEqual(periodRange('yesterday', today), { from: '2026-12-17', to: '2026-12-17' });
  assert.deepStrictEqual(periodRange('last_fy', today), { from: '2025-04-01', to: '2026-03-31' });
  assert.deepStrictEqual(periodRange('custom', today, undefined, '2026-12-10', '2026-12-05'), { from: '2026-12-05', to: '2026-12-10' });

  const dash = computeBusinessDashboard({
    period: 'this_month',
    today,
    bills: [
      {
        id: 's1', kind: 'SALE', invoice_no: '101', party_id: 'c1', party_name: 'Kanchi Retail',
        bill_date: '2026-12-05', grand_total: 100000, returned_total: 10000, paid_total: 70000, amount_due: 20000,
        items: [{ name: 'Dharmavaram Pattu Saree', qty: 2, line_total: 100000 }]
      },
      {
        id: 'p1', kind: 'PURCHASE', invoice_no: '201', party_id: 'sup1', party_name: 'Weavers Co',
        bill_date: '2026-12-06', grand_total: 50000, returned_total: 0, paid_total: 20000, amount_due: 30000,
        items: [{ name: 'Dharmavaram Pattu Saree', qty: 1, line_total: 50000 }]
      },
      {
        id: 'j1', kind: 'JOB_WORK', invoice_no: '20', party_id: 'jw1', party_name: 'Madhu',
        bill_date: '2026-12-07', grand_total: 52500, returned_total: 0, paid_total: 30000, amount_due: 22500,
        items: [{ name: 'Job Saree', qty: 5, line_total: 52500 }]
      }
    ],
    payments: [
      { id: 'pay1', bill_id: 's1', bill_kind: 'SALE', party_id: 'c1', party_name: 'Kanchi Retail', amount: 50000, mode: 'CASH', date: '2026-12-05' },
      { id: 'pay2', bill_id: 's1', bill_kind: 'SALE', party_id: 'c1', party_name: 'Kanchi Retail', amount: 20000, mode: 'NEFT', date: '2026-12-06' },
      { id: 'pay3', bill_id: 'p1', bill_kind: 'PURCHASE', party_id: 'sup1', party_name: 'Weavers Co', amount: 20000, mode: 'CASH', date: '2026-12-06' },
      { id: 'pay4', bill_id: 'j1', bill_kind: 'JOB_WORK', party_id: 'jw1', party_name: 'Madhu', amount: 30000, mode: 'CASH', date: '2026-12-08' }
    ],
    returns: [
      { id: 'ret1', bill_id: 's1', bill_kind: 'SALE', party_id: 'c1', party_name: 'Kanchi Retail', amount: 10000, date: '2026-12-06' }
    ],
    stock: [
      { item_name: 'Dharmavaram Pattu Saree', in_hand_balance: 3, closing_balance: 3, low_stock_threshold: 5, is_low_stock: true, stock_value_paise: 90000 }
    ]
  });

  assert.strictEqual(dash.kpis.total_bills, 3);
  assert.strictEqual(dash.kpis.gross_sales, 100000);
  assert.strictEqual(dash.kpis.sales_returns, 10000);
  assert.strictEqual(dash.kpis.net_sales, 90000);
  assert.strictEqual(dash.kpis.sales_collections, 70000);
  assert.strictEqual(dash.kpis.cash_collections, 50000);
  assert.strictEqual(dash.kpis.bank_collections, 20000);
  assert.strictEqual(dash.kpis.customer_outstanding, 20000);
  assert.strictEqual(dash.kpis.net_purchases, 50000);
  assert.strictEqual(dash.kpis.supplier_outstanding, 30000);
  assert.strictEqual(dash.performance.purchase_payments, 20000);
  // Cash & Bank directional flows
  assert.strictEqual(dash.cash_bank.cash_inflow, 50000);
  assert.strictEqual(dash.cash_bank.cash_outflow, 50000); // 20000 purchase + 30000 job work
  assert.strictEqual(dash.cash_bank.net_cash, 0);
  assert.strictEqual(dash.cash_bank.bank_inflow, 20000);
  // Job Work excluded from Top Selling Sarees
  assert.strictEqual(dash.top_sarees.length, 1);
  assert.strictEqual(dash.top_sarees[0].name, 'Dharmavaram Pattu Saree');
  assert.strictEqual(dash.inventory.total_stock_valuation, 90000);
  assert.strictEqual(dash.inventory.low_stock_count, 1);
  assert.strictEqual(dash.job_work.total_orders, 1);
  assert.strictEqual(dash.job_work.remaining_amount, 22500);
});
