import { test } from 'node:test';
import assert from 'node:assert';
import { jsPDF } from 'jspdf';
import {
  getBankDetailsBoxGeometry,
  maskBankAccountNumber,
  shouldShowBankDetailsOnBill,
  validateBankDetails
} from '@yorbalance/shared';

test('jsPDF renders Bank Details box on left side with wrapping for long names without overlapping right signature', () => {
  const validation = validateBankDetails({
    bank_name: 'State Bank of India Commercial and Textile Finance Branch',
    branch: 'Dharmavaram Main Weaver Market Road Branch',
    account_holder_name: 'Sri Lakshmi Narasimha Swamy Handloom Silk Sarees Enterprise',
    account_number: '12345678901234',
    ifsc_code: 'sbin0001234'
  });
  assert.strictEqual(validation.valid, true);
  assert.ok(validation.normalized);

  const b = validation.normalized!;
  assert.strictEqual(shouldShowBankDetailsOnBill('SALE', b), true);
  assert.strictEqual(shouldShowBankDetailsOnBill('JOB_WORK', b), false);
  assert.strictEqual(shouldShowBankDetailsOnBill('PURCHASE', b), false);
  assert.strictEqual(shouldShowBankDetailsOnBill('SALE', null), false);
  assert.strictEqual(maskBankAccountNumber(b.account_number), '••••••••••1234');

  const doc = new jsPDF({ unit: 'mm', format: 'a4' });
  const L = 14;
  const R = 196;
  const PAGE_BOTTOM = 276;
  const geom = getBankDetailsBoxGeometry(L);

  doc.setFont('helvetica', 'bold').setFontSize(7.5);
  const rows = [
    { label: 'Bank Name', lines: doc.splitTextToSize(b.bank_name, geom.valueMaxW) },
    { label: 'Branch', lines: doc.splitTextToSize(b.branch, geom.valueMaxW) },
    { label: 'Account Holder', lines: doc.splitTextToSize(b.account_holder_name, geom.valueMaxW) },
    { label: 'Account Number', lines: doc.splitTextToSize(b.account_number, geom.valueMaxW) },
    { label: 'IFSC Code', lines: doc.splitTextToSize(b.ifsc_code, geom.valueMaxW) }
  ];
  assert.ok(rows[0].lines.length >= 2, 'long bank name should wrap across multiple lines');
  assert.ok(rows[2].lines.length >= 2, 'long account holder name should wrap across multiple lines');

  const rowsHeight = rows.reduce((acc, r) => acc + Math.max(1, r.lines.length) * geom.lineHeight + geom.rowGap, 0);
  const bankBoxH = geom.paddingTop + geom.headingHeight + rowsHeight + geom.paddingBottom;
  const bankBoxY = PAGE_BOTTOM - bankBoxH - 4;
  const sigBaseY = 240;

  assert.strictEqual(geom.boxX, 14, 'bank details box should be on the left margin');
  assert.ok(geom.boxX + geom.boxW < 152, 'bank details box must not overlap right-side signature block');
  assert.ok(bankBoxY + bankBoxH <= PAGE_BOTTOM, 'bank details box must not overlap footer');

  doc.setFillColor(248, 250, 252).setDrawColor(203, 213, 225).setLineWidth(0.3);
  doc.roundedRect(geom.boxX, bankBoxY, geom.boxW, bankBoxH, 2, 2, 'FD');
  let by = bankBoxY + geom.paddingTop;
  doc.text('BANK DETAILS', geom.labelX, by);
  by += geom.headingHeight;
  for (const row of rows) {
    doc.text(row.label, geom.labelX, by);
    doc.text(row.lines, geom.valueX, by, { align: 'right' });
    by += Math.max(1, row.lines.length) * geom.lineHeight + geom.rowGap;
  }
  doc.text('Authorised Signatory', R, sigBaseY + 18, { align: 'right' });

  const pdfBytes = doc.output('arraybuffer');
  assert.ok(pdfBytes.byteLength > 500, 'generated PDF should be non-empty');
});
