import { test } from 'node:test';
import assert from 'node:assert';
import { computePartnerReport } from '../partnerReport.js';
import type { PaymentRecord, ShopPartner } from '../types.js';

test('computePartnerReport tracks incoming/outgoing, preserves name snapshots after rename, and retains deactivated partners history', () => {
  const partners: ShopPartner[] = [
    { id: 'p_madhu', shop_id: 's1', name: 'Madhu Kumar', phone: null, role: 'PARTNER', active: true, created_at: '2026-12-01' },
    { id: 'p_vedanth', shop_id: 's1', name: 'Vedanth', phone: null, role: 'PARTNER', active: true, created_at: '2026-12-01' },
    { id: 'p_sharath', shop_id: 's1', name: 'Sharath', phone: null, role: 'PARTNER', active: false, created_at: '2026-12-01' }
  ];

  const bills = [
    { id: 'b1', type: 'SALE' as const, invoice_number: '101', party_name: 'Lakshmi Silks' },
    { id: 'b2', type: 'PURCHASE' as const, invoice_number: '201', party_name: 'Kanchi Weavers' },
    { id: 'b3', type: 'JOB_WORK' as const, invoice_number: '20', party_name: 'Ramesh' }
  ];

  const payments: PaymentRecord[] = [
    {
      id: 'pay1',
      shop_id: 's1',
      transaction_id: 'b1',
      party_id: 'c1',
      amount_paise: 6800000, // ₹68,000 received by Madhu (before rename)
      amount_rupees: 68000,
      payment_mode: 'CASH',
      payment_date: '2026-12-10',
      partner_id: 'p_madhu',
      partner_name_snapshot: 'Madhu',
      payment_direction: 'IN',
      collected_by: 'Madhu',
      created_at: '2026-12-10'
    },
    {
      id: 'pay2',
      shop_id: 's1',
      transaction_id: 'b2',
      party_id: 'sup1',
      amount_paise: 2500000, // ₹25,000 paid by Vedanth
      amount_rupees: 25000,
      payment_mode: 'NEFT',
      payment_date: '2026-12-12',
      partner_id: 'p_vedanth',
      partner_name_snapshot: 'Vedanth',
      payment_direction: 'OUT',
      created_at: '2026-12-12'
    },
    {
      id: 'pay3',
      shop_id: 's1',
      transaction_id: 'b3',
      party_id: 'jw1',
      amount_paise: 1500000, // ₹15,000 paid by Sharath (now inactive)
      amount_rupees: 15000,
      payment_mode: 'CHEQUE',
      payment_date: '2026-12-15',
      partner_id: 'p_sharath',
      partner_name_snapshot: 'Sharath',
      payment_direction: 'OUT',
      created_at: '2026-12-15'
    }
  ];

  const report = computePartnerReport({ partners, payments, bills });

  assert.strictEqual(report.totals.total_received_paise, 6800000);
  assert.strictEqual(report.totals.total_paid_paise, 4000000);
  assert.strictEqual(report.totals.tx_count, 3);

  const madhuRow = report.rows.find(r => r.partner_id === 'p_madhu')!;
  assert.strictEqual(madhuRow.partner_name, 'Madhu Kumar');
  assert.strictEqual(madhuRow.total_received_paise, 6800000);
  assert.strictEqual(madhuRow.cash_paise, 6800000);

  // Historical transaction retains original snapshot 'Madhu'
  const madhuTx = report.transactions.find(tx => tx.payment_id === 'pay1')!;
  assert.strictEqual(madhuTx.partner_name_snapshot, 'Madhu');
  assert.strictEqual(madhuTx.payment_direction, 'IN');

  // Deactivated Sharath retains historical totals & transactions
  const sharathRow = report.rows.find(r => r.partner_id === 'p_sharath')!;
  assert.strictEqual(sharathRow.active, false);
  assert.strictEqual(sharathRow.total_paid_paise, 1500000);
  assert.strictEqual(sharathRow.cheque_paise, 1500000);

  // Date filter scopes transactions cleanly
  const filtered = computePartnerReport({ partners, payments, bills, from: '2026-12-11', to: '2026-12-13' });
  assert.strictEqual(filtered.totals.tx_count, 1);
  assert.strictEqual(filtered.totals.total_paid_paise, 2500000);
});
