import { test } from 'node:test';
import assert from 'node:assert';
import {
  buildInvoiceReturnLines,
  computeInvoiceBalanceLine,
  getInvoiceTitle,
  computeHeaderGeometry,
  computeWatermarkLayout,
  clampWatermarkOpacity,
  validateBankDetails,
  validateHsnSacCode,
  maskBankAccountNumber,
  shouldShowBankDetailsOnBill,
  getBankDetailsBoxGeometry
} from '../invoice.js';

test('single return uses return_date (not bill date) in DD/MM/YYYY', () => {
  const rows = buildInvoiceReturnLines({
    returns: [{ return_date: '2026-11-22', amount_paise: 105000, taxable_paise: 100000, cgst_paise: 2500, sgst_paise: 2500 }],
    returnTotalPaise: 105000,
    grandTotalPaise: 210000,
    subtotalPaise: 200000,
    isInterState: false,
    gstPctLabel: '5'
  });

  assert.strictEqual(rows[0].label, 'Less: Returned goods (on 22/11/2026)');
  assert.strictEqual(rows[0].amountPaise, -100000);
  assert.strictEqual(rows[1].label, 'Less: CGST on returns (2.5%)');
  assert.strictEqual(rows[2].label, 'Less: SGST on returns (2.5%)');
  assert.strictEqual(rows[3].label, 'Total returned');
  assert.strictEqual(rows[3].amountPaise, -105000);
});

test('multiple returns list separately in date order with individual GST and Total returned', () => {
  const rows = buildInvoiceReturnLines({
    returns: [
      { return_date: '2026-11-25', amount_paise: 52500, taxable_paise: 50000, tax_paise: 2500 },
      { return_date: '2026-11-20', amount_paise: 52500, taxable_paise: 50000, tax_paise: 2500 }
    ],
    returnTotalPaise: 105000,
    grandTotalPaise: 210000,
    subtotalPaise: 200000,
    isInterState: false,
    gstPctLabel: '5'
  });

  assert.strictEqual(rows.length, 5);
  assert.strictEqual(rows[0].label, 'Less: Return (20/11/2026)');
  assert.strictEqual(rows[1].label, '  GST on return (20/11/2026)');
  assert.strictEqual(rows[2].label, 'Less: Return (25/11/2026)');
  assert.strictEqual(rows[4].label, 'Total returned');
  assert.strictEqual(rows[4].amountPaise, -105000);
});

test('overpaid bill prints refund/credit due instead of Rs. 0.00', () => {
  // Net ₹1,02,375 (10237500 paise), Paid ₹1,41,750 (14175000 paise) -> Refund ₹39,375 (3937500 paise)
  const bal = computeInvoiceBalanceLine({
    grandTotalPaise: 14175000,
    returnTotalPaise: 3937500,
    paidPaise: 14175000,
    kind: 'SALE'
  });
  assert.strictEqual(bal.isRefundCredit, true);
  assert.strictEqual(bal.label, 'Refund / credit due to customer');
  assert.strictEqual(bal.amountPaise, 3937500);

  const supBal = computeInvoiceBalanceLine({
    grandTotalPaise: 100000,
    returnTotalPaise: 20000,
    paidPaise: 100000,
    kind: 'PURCHASE'
  });
  assert.strictEqual(supBal.isRefundCredit, true);
  assert.strictEqual(supBal.label, 'Refund / credit due from supplier');
  assert.strictEqual(supBal.amountPaise, 20000);
});

test('centered invoice title and non-overlapping header geometry for long names/addresses', () => {
  assert.strictEqual(getInvoiceTitle('SALE', true), 'TAX INVOICE');
  assert.strictEqual(getInvoiceTitle('SALE', false), 'BILL OF SUPPLY');
  assert.strictEqual(getInvoiceTitle('PURCHASE', true), 'PURCHASE BILL');
  assert.strictEqual(getInvoiceTitle('JOB_WORK', false), 'JOB WORK BILL');

  const gWithLogo = computeHeaderGeometry({ hasLogo: true });
  assert.strictEqual(gWithLogo.titleX, 105);
  assert.ok(gWithLogo.titleY < gWithLogo.contentStartY);
  assert.ok(gWithLogo.nameX + gWithLogo.leftMaxWidth <= gWithLogo.R - 58);
});

test('watermark layout preserves aspect ratio, clamps opacity, and positions correctly', () => {
  assert.strictEqual(clampWatermarkOpacity(0.01), 0.05);
  assert.strictEqual(clampWatermarkOpacity(0.9), 0.3);
  assert.strictEqual(clampWatermarkOpacity(0.15), 0.15);

  const center = computeWatermarkLayout({ imgWidth: 400, imgHeight: 200, size: 'MEDIUM', position: 'CENTER', opacity: 0.1 });
  assert.strictEqual(center.width, 80);
  assert.strictEqual(center.height, 40); // 2:1 aspect ratio preserved
  assert.strictEqual(center.angle, 0);
  assert.strictEqual(center.opacity, 0.1);

  const diag = computeWatermarkLayout({ imgWidth: 200, imgHeight: 200, size: 'LARGE', position: 'DIAGONAL', opacity: 0.25 });
  assert.strictEqual(diag.width, 115);
  assert.strictEqual(diag.angle, 35);

  const br = computeWatermarkLayout({ imgWidth: 100, imgHeight: 100, size: 'SMALL', position: 'BOTTOM_RIGHT' });
  assert.strictEqual(br.width, 45);
  assert.ok(br.x > 140 && br.y > 220);
});

test('bank details validation normalizes IFSC/account number and rejects invalid inputs', () => {
  const ok = validateBankDetails({
    bank_name: ' State Bank of India ',
    branch: ' Dharmavaram Main ',
    account_holder_name: ' Sri Lakshmi Silks ',
    account_number: '1234 5678 9012',
    ifsc_code: ' sbin0001234 '
  });
  assert.strictEqual(ok.valid, true);
  assert.deepStrictEqual(ok.normalized, {
    bank_name: 'State Bank of India',
    branch: 'Dharmavaram Main',
    account_holder_name: 'Sri Lakshmi Silks',
    account_number: '123456789012',
    ifsc_code: 'SBIN0001234'
  });

  const badIfsc = validateBankDetails({
    bank_name: 'HDFC Bank',
    branch: 'MG Road',
    account_holder_name: 'Owner',
    account_number: '1234567890',
    ifsc_code: 'INVALID123'
  });
  assert.strictEqual(badIfsc.valid, false);
  assert.ok(badIfsc.errors.ifsc_code);

  const badAcc = validateBankDetails({
    bank_name: 'HDFC Bank',
    branch: 'MG Road',
    account_holder_name: 'Owner',
    account_number: '12345',
    ifsc_code: 'HDFC0001234'
  });
  assert.strictEqual(badAcc.valid, false);
  assert.ok(badAcc.errors.account_number);
});

test('bank details masking, bill type visibility, and PDF box geometry', () => {
  assert.strictEqual(maskBankAccountNumber('123456789012'), '••••••••9012');
  assert.strictEqual(maskBankAccountNumber('1234'), '••••');

  const bank = {
    bank_name: 'State Bank of India',
    branch: 'Main Branch',
    account_holder_name: 'Krishna Silks',
    account_number: '123456789012',
    ifsc_code: 'SBIN0001234'
  };
  assert.strictEqual(shouldShowBankDetailsOnBill('SALE', bank), true);
  assert.strictEqual(shouldShowBankDetailsOnBill('JOB_WORK', bank), false);
  assert.strictEqual(shouldShowBankDetailsOnBill('PURCHASE', bank), false);
  assert.strictEqual(shouldShowBankDetailsOnBill('SALE', null), false);

  const geom = getBankDetailsBoxGeometry(14);
  assert.strictEqual(geom.boxX, 14);
  assert.strictEqual(geom.boxW, 92);
  assert.ok(geom.labelX > geom.boxX && geom.valueX < geom.boxX + geom.boxW);
  assert.ok(geom.boxX + geom.boxW < 152, 'left-side bank box must not overlap right-side signature');
});

test('validateHsnSacCode accepts 4-8 digit codes or empty and rejects invalid codes', () => {
  assert.deepStrictEqual(validateHsnSacCode(' 5007 '), { valid: true, normalized: '5007' });
  assert.deepStrictEqual(validateHsnSacCode('998821'), { valid: true, normalized: '998821' });
  assert.deepStrictEqual(validateHsnSacCode(''), { valid: true, normalized: null });
  assert.strictEqual(validateHsnSacCode('123').valid, false);
  assert.strictEqual(validateHsnSacCode('123456789').valid, false);
  assert.strictEqual(validateHsnSacCode('50A7').valid, false);
});
