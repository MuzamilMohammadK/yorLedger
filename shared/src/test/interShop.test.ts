import test from 'node:test';
import assert from 'node:assert/strict';
import { calculateGstinChecksum } from '../gst.js';
import {
  buildInterShopExchangeId,
  canBuyerActOnExchange,
  canSellerCancelExchange,
  validateInterShopSend,
  validateExchangeAcceptance,
  type ShopDirectoryEntry,
} from '../interShop.js';

const VALID_SELLER_GSTIN = '24AABCU9603R1Z' + calculateGstinChecksum('24AABCU9603R1Z');
const VALID_BUYER_GSTIN = '27AAACR5055K1Z' + calculateGstinChecksum('27AAACR5055K1Z');

const APPROVED_BUYER: ShopDirectoryEntry = {
  shop_id: 'shop-b',
  name: 'Meera Textiles',
  gstin: VALID_BUYER_GSTIN,
  address: 'Ring Road, Surat',
  state: 'Maharashtra',
  state_code: '27',
  status: 'APPROVED',
};

test('buildInterShopExchangeId creates deterministic idempotency key', () => {
  assert.equal(
    buildInterShopExchangeId(' shop-a ', ' bill-123 '),
    'shop-a__bill-123'
  );
  assert.equal(
    buildInterShopExchangeId('shop-a', 'bill-123'),
    buildInterShopExchangeId('shop-a', 'bill-123')
  );
});

test('canBuyerActOnExchange allows only PENDING_ACCEPTANCE and DISPUTED', () => {
  assert.equal(canBuyerActOnExchange('PENDING_ACCEPTANCE'), true);
  assert.equal(canBuyerActOnExchange('DISPUTED'), true);
  assert.equal(canBuyerActOnExchange('ACCEPTED'), false);
  assert.equal(canBuyerActOnExchange('REJECTED'), false);
  assert.equal(canBuyerActOnExchange('CANCELLED'), false);
});

test('canSellerCancelExchange allows only PENDING_ACCEPTANCE and DISPUTED', () => {
  assert.equal(canSellerCancelExchange('PENDING_ACCEPTANCE'), true);
  assert.equal(canSellerCancelExchange('DISPUTED'), true);
  assert.equal(canSellerCancelExchange('ACCEPTED'), false);
  assert.equal(canSellerCancelExchange('REJECTED'), false);
  assert.equal(canSellerCancelExchange('CANCELLED'), false);
});

test('validateInterShopSend accepts valid approved seller, buyer, GSTINs, and SALE invoice', () => {
  const res = validateInterShopSend({
    sellerShopId: 'shop-a',
    sellerStatus: 'APPROVED',
    sellerGstin: VALID_SELLER_GSTIN,
    buyer: APPROVED_BUYER,
    invoiceKind: 'SALE',
    grandTotal: 105000,
  });
  assert.equal(res.valid, true);
});

test('validateInterShopSend rejects self-send, unapproved buyer, invalid GSTIN, and non-SALE invoices', () => {
  // Self-send
  assert.equal(
    validateInterShopSend({
      sellerShopId: 'shop-b',
      sellerStatus: 'APPROVED',
      sellerGstin: VALID_BUYER_GSTIN,
      buyer: APPROVED_BUYER,
      invoiceKind: 'SALE',
      grandTotal: 10000,
    }).valid,
    false
  );

  // Unapproved buyer
  assert.equal(
    validateInterShopSend({
      sellerShopId: 'shop-a',
      sellerStatus: 'APPROVED',
      sellerGstin: VALID_SELLER_GSTIN,
      buyer: { ...APPROVED_BUYER, status: 'SUSPENDED' },
      invoiceKind: 'SALE',
      grandTotal: 10000,
    }).valid,
    false
  );

  // Unapproved seller
  assert.equal(
    validateInterShopSend({
      sellerShopId: 'shop-a',
      sellerStatus: 'PENDING',
      sellerGstin: VALID_SELLER_GSTIN,
      buyer: APPROVED_BUYER,
      invoiceKind: 'SALE',
      grandTotal: 10000,
    }).valid,
    false
  );

  // Invalid buyer GSTIN
  assert.equal(
    validateInterShopSend({
      sellerShopId: 'shop-a',
      sellerStatus: 'APPROVED',
      sellerGstin: VALID_SELLER_GSTIN,
      buyer: { ...APPROVED_BUYER, gstin: 'INVALID' },
      invoiceKind: 'SALE',
      grandTotal: 10000,
    }).valid,
    false
  );

  // Non-SALE invoice
  assert.equal(
    validateInterShopSend({
      sellerShopId: 'shop-a',
      sellerStatus: 'APPROVED',
      sellerGstin: VALID_SELLER_GSTIN,
      buyer: APPROVED_BUYER,
      invoiceKind: 'PURCHASE',
      grandTotal: 10000,
    }).valid,
    false
  );

  // Zero grandTotal
  assert.equal(
    validateInterShopSend({
      sellerShopId: 'shop-a',
      sellerStatus: 'APPROVED',
      sellerGstin: VALID_SELLER_GSTIN,
      buyer: APPROVED_BUYER,
      invoiceKind: 'SALE',
      grandTotal: 0,
    }).valid,
    false
  );
});

test('validateExchangeAcceptance validates ownership, status, duplicate prevention, and totals', () => {
  const baseSnapshot = {
    items: [{ name: 'Banarasi Silk', qty: 2, rate: 50000, line_total: 100000 }],
    gst_bp: 500,
    tax_mode: 'INTER' as const,
    subtotal: 100000,
    taxable_amount: 100000,
    cgst: 0,
    sgst: 0,
    igst: 5000,
    grand_total: 105000,
  };

  // Valid
  assert.equal(
    validateExchangeAcceptance({
      exchange: {
        buyer_shop_id: 'shop-b',
        status: 'PENDING_ACCEPTANCE',
        purchase_entry_id: null,
        invoice_total: 105000,
        invoice_snapshot: baseSnapshot,
      },
      currentShopId: 'shop-b',
      currentShopStatus: 'APPROVED',
    }).valid,
    true
  );

  // Wrong shop
  assert.equal(
    validateExchangeAcceptance({
      exchange: {
        buyer_shop_id: 'shop-b',
        status: 'PENDING_ACCEPTANCE',
        purchase_entry_id: null,
        invoice_total: 105000,
        invoice_snapshot: baseSnapshot,
      },
      currentShopId: 'shop-c',
      currentShopStatus: 'APPROVED',
    }).valid,
    false
  );

  // Already accepted / duplicate
  assert.equal(
    validateExchangeAcceptance({
      exchange: {
        buyer_shop_id: 'shop-b',
        status: 'ACCEPTED',
        purchase_entry_id: 'bill-pur-1',
        invoice_total: 105000,
        invoice_snapshot: baseSnapshot,
      },
      currentShopId: 'shop-b',
      currentShopStatus: 'APPROVED',
    }).valid,
    false
  );

  // Mismatched totals
  assert.equal(
    validateExchangeAcceptance({
      exchange: {
        buyer_shop_id: 'shop-b',
        status: 'PENDING_ACCEPTANCE',
        purchase_entry_id: null,
        invoice_total: 999999,
        invoice_snapshot: baseSnapshot,
      },
      currentShopId: 'shop-b',
      currentShopStatus: 'APPROVED',
    }).valid,
    false
  );

  // Unapproved buyer shop
  assert.equal(
    validateExchangeAcceptance({
      exchange: {
        buyer_shop_id: 'shop-b',
        status: 'PENDING_ACCEPTANCE',
        purchase_entry_id: null,
        invoice_total: 105000,
        invoice_snapshot: baseSnapshot,
      },
      currentShopId: 'shop-b',
      currentShopStatus: 'SUSPENDED',
    }).valid,
    false
  );
});
