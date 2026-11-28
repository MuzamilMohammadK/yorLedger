import test from 'node:test';
import assert from 'node:assert/strict';
import {
  backfillReturnNumbers,
  buildDetailedReturnRows,
  buildSampleInvoiceData,
  computeInvoiceStatusStamp,
  computeSignatureBox,
  formatReturnNo,
  getIndianFinancialYear,
  getMoneySectionHeading,
  getReturnsSectionHeading
} from '../invoice.js';

test('return number series formats per Indian FY and back-fills in date order', () => {
  assert.equal(getIndianFinancialYear('2026-11-27'), '2026-27');
  assert.equal(getIndianFinancialYear('2026-02-15'), '2025-26');
  assert.equal(formatReturnNo('SR', '2026-27', 1), 'SR/2026-27/0001');
  assert.equal(formatReturnNo('PR', '2026-27', 12), 'PR/2026-27/0012');

  const updates = backfillReturnNumbers([
    { id: 'r2', return_date: '2026-11-25', kind: 'SALE', return_no: null },
    { id: 'r1', return_date: '2026-11-20', kind: 'SALE', return_no: null },
    { id: 'r3', return_date: '2026-11-21', kind: 'PURCHASE', return_no: 'PR/2026-27/0001' },
    { id: 'r4', return_date: '2026-11-26', kind: 'PURCHASE', return_no: null }
  ]);

  assert.deepEqual(updates, [
    { id: 'r1', return_no: 'SR/2026-27/0001' },
    { id: 'r2', return_no: 'SR/2026-27/0002' },
    { id: 'r4', return_no: 'PR/2026-27/0002' }
  ]);
});

test('detailed return rows compute IGST vs CGST+SGST and match totals', () => {
  assert.equal(getReturnsSectionHeading('SALE'), 'SALES RETURNS (CREDIT NOTES)');
  assert.equal(getReturnsSectionHeading('PURCHASE'), 'PURCHASE RETURNS (DEBIT NOTES)');
  assert.equal(getReturnsSectionHeading('JOB_WORK'), 'JOB WORK RETURNS');
  assert.equal(getMoneySectionHeading('SALE'), 'MONEY RECEIVED');
  assert.equal(getMoneySectionHeading('PURCHASE'), 'MONEY PAID');

  const intra = buildDetailedReturnRows({
    returns: [
      {
        return_no: 'SR/2026-27/0001',
        return_date: '2026-11-22',
        amount_paise: 105000,
        taxable_paise: 100000,
        cgst_paise: 2500,
        sgst_paise: 2500,
        igst_paise: 0,
        tax_paise: 5000,
        items: [{ index: 0, name: 'Kanchipuram Silk', qty: 1, rate_paise: 100000, hsn_code: '5007', gst_rate_bp: 500 }]
      },
      {
        return_no: 'SR/2026-27/0002',
        return_date: '2026-11-25',
        amount_paise: 52500,
        taxable_paise: 50000,
        cgst_paise: 1250,
        sgst_paise: 1250,
        igst_paise: 0,
        tax_paise: 2500,
        items: [{ index: 1, name: 'Dupatta', qty: 1, rate_paise: 50000, hsn_code: '5007', gst_rate_bp: 500 }]
      }
    ],
    billItems: [
      { item_name: 'Kanchipuram Silk', hsn_code: '5007', rate_paise: 100000, gst_rate_bp: 500 },
      { item_name: 'Dupatta', hsn_code: '5007', rate_paise: 50000, gst_rate_bp: 500 }
    ],
    isInterState: false,
    defaultGstBp: 500,
    kind: 'SALE'
  });

  assert.equal(intra.rows.length, 2);
  assert.equal(intra.rows[0].returnDate, '22/11/2026');
  assert.equal(intra.rows[0].gstLabel, 'CGST 2.5% + SGST 2.5%');
  assert.equal(intra.totalTax, 7500);
  assert.equal(intra.totalAmount, 157500);
  assert.equal(intra.rows.reduce((s, r) => s + r.taxPaise, 0), intra.totalTax);
});

test('status stamp detects PAID, PART PAID, UNPAID, and REFUND DUE', () => {
  assert.equal(computeInvoiceStatusStamp({ grandTotalPaise: 100000, returnTotalPaise: 0, paidPaise: 100000 }), 'PAID');
  assert.equal(computeInvoiceStatusStamp({ grandTotalPaise: 100000, returnTotalPaise: 0, paidPaise: 50000 }), 'PART PAID');
  assert.equal(computeInvoiceStatusStamp({ grandTotalPaise: 100000, returnTotalPaise: 0, paidPaise: 0 }), 'UNPAID');
  assert.equal(computeInvoiceStatusStamp({ grandTotalPaise: 141750, returnTotalPaise: 39375, paidPaise: 141750 }), 'REFUND DUE');
});

test('signature box preserves aspect ratio within 40 x 15 mm at bottom right', () => {
  const box = computeSignatureBox({ imgWidth: 400, imgHeight: 100, yStart: 245 });
  assert.ok(box.width <= 40.001);
  assert.ok(box.height <= 15.001);
  assert.equal(Math.round(box.width / box.height), 4);
  assert.equal(box.rightEdge, 196);
});

test('sample invoice builder switches tax lines for INTRA, INTER, and PURCHASE', () => {
  const intra = buildSampleInvoiceData('INTRA', 'shop-1');
  assert.equal(intra.bill.type, 'SALE');
  assert.equal(intra.bill.cgst_paise, 62500);
  assert.equal(intra.bill.sgst_paise, 62500);
  assert.equal(intra.bill.igst_paise, 0);
  assert.equal(intra.bill.returns?.[0]?.return_no, 'SR/2026-27/0001');

  const inter = buildSampleInvoiceData('INTER', 'shop-1');
  assert.equal(inter.bill.type, 'SALE');
  assert.equal(inter.bill.cgst_paise, 0);
  assert.equal(inter.bill.sgst_paise, 0);
  assert.equal(inter.bill.igst_paise, 125000);

  const purchase = buildSampleInvoiceData('PURCHASE', 'shop-1');
  assert.equal(purchase.bill.type, 'PURCHASE');
  assert.equal(purchase.bill.returns?.[0]?.return_no, 'PR/2026-27/0001');
  assert.equal(purchase.bill.payments?.[0]?.amount_paise, 1500000);
});
