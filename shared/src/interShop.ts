import { validateGSTIN } from './gst.js';

export type InterShopInvoiceStatus =
  | 'PENDING_ACCEPTANCE'
  | 'ACCEPTED'
  | 'REJECTED'
  | 'DISPUTED'
  | 'CANCELLED';

export type DisputeCategory =
  | 'INCORRECT_ITEMS'
  | 'INCORRECT_QUANTITIES'
  | 'INCORRECT_PRICING'
  | 'WRONG_GST'
  | 'DAMAGED_OR_SHORT'
  | 'OTHER';

export const REJECTION_REASONS_BUYER = [
  'Incorrect invoice details',
  'Incorrect quantities',
  'Incorrect pricing',
  'Wrong GST details',
  'Invoice not related to our shop',
  'Duplicate invoice',
  'Other',
] as const;

export const DISPUTE_CATEGORIES: Array<{ id: DisputeCategory; label: string }> = [
  { id: 'INCORRECT_ITEMS', label: 'Incorrect items' },
  { id: 'INCORRECT_QUANTITIES', label: 'Incorrect quantities' },
  { id: 'INCORRECT_PRICING', label: 'Incorrect pricing / discount' },
  { id: 'WRONG_GST', label: 'Wrong GST rate or tax type' },
  { id: 'DAMAGED_OR_SHORT', label: 'Damaged or short delivery' },
  { id: 'OTHER', label: 'Other' },
];

export interface ShopDirectoryEntry {
  shop_id: string;
  name: string;
  gstin: string;
  address: string;
  state: string;
  state_code: string;
  pin_code?: string | null;
  status: 'PENDING' | 'APPROVED' | 'REJECTED' | 'SUSPENDED';
  updated_at?: string | null;
}

export interface InterShopLineItem {
  name: string;
  description?: string | null;
  hsn_code?: string | null;
  qty: number;
  unit?: string | null;
  rate: number; // paise
  discount_paise?: number;
  taxable_paise?: number;
  gst_bp?: number;
  tax_paise?: number;
  line_total: number; // paise
}

export interface InterShopInvoiceSnapshot {
  items: InterShopLineItem[];
  gst_bp: number;
  tax_mode: 'INTRA' | 'INTER';
  subtotal: number;
  discount_total?: number;
  taxable_amount: number;
  cgst: number;
  sgst: number;
  igst: number;
  other_charges?: number;
  round_off?: number;
  grand_total: number;
  notes?: string | null;
}

export interface InterShopDisputeDetails {
  category: DisputeCategory;
  explanation: string;
  raised_by: string;
  raised_at: string;
}

export interface InterShopInvoice {
  exchange_id: string;
  seller_shop_id: string;
  buyer_shop_id: string;
  seller_uid: string;
  seller_shop_name_snapshot: string;
  seller_gstin_snapshot: string;
  seller_address_snapshot: string;
  seller_state_snapshot: string;
  seller_state_code_snapshot: string;
  buyer_shop_name_snapshot: string;
  buyer_gstin_snapshot: string;
  buyer_address_snapshot: string;
  buyer_state_snapshot: string;
  buyer_state_code_snapshot: string;
  original_invoice_id: string;
  original_invoice_number: string;
  invoice_no_num: number;
  invoice_prefix?: string | null;
  invoice_date: string;
  due_date?: string | null;
  payment_terms?: string | null;
  invoice_snapshot: InterShopInvoiceSnapshot;
  invoice_total: number;
  status: InterShopInvoiceStatus;
  sent_at: string;
  delivered_at?: string | null;
  accepted_at?: string | null;
  accepted_by?: string | null;
  rejected_at?: string | null;
  rejected_by?: string | null;
  rejection_reason?: string | null;
  dispute_details?: InterShopDisputeDetails | null;
  cancelled_at?: string | null;
  cancelled_by?: string | null;
  cancellation_reason?: string | null;
  purchase_entry_id?: string | null;
  schema_version: number;
}

export interface InterShopEvent {
  id: string;
  type: 'SENT' | 'DELIVERED' | 'ACCEPTED' | 'REJECTED' | 'DISPUTED' | 'CANCELLED';
  actor_uid: string;
  actor_shop_id: string;
  note?: string | null;
  at: string;
}

export function buildInterShopExchangeId(sellerShopId: string, originalInvoiceId: string): string {
  return `${sellerShopId.trim()}__${originalInvoiceId.trim()}`;
}

export function canBuyerActOnExchange(status: InterShopInvoiceStatus): boolean {
  return status === 'PENDING_ACCEPTANCE' || status === 'DISPUTED';
}

export function canSellerCancelExchange(status: InterShopInvoiceStatus): boolean {
  return status === 'PENDING_ACCEPTANCE' || status === 'DISPUTED';
}

export function validateInterShopSend(params: {
  sellerShopId: string;
  sellerStatus: string;
  sellerGstin: string;
  buyer: ShopDirectoryEntry | null | undefined;
  invoiceKind: string;
  grandTotal: number;
}): { valid: boolean; error?: string } {
  if (params.sellerStatus !== 'APPROVED') {
    return { valid: false, error: 'Your shop must be approved before sending invoices.' };
  }
  if (params.invoiceKind !== 'SALE') {
    return { valid: false, error: 'Only Sales invoices can be sent to another YorLedger shop.' };
  }
  if (!params.buyer) {
    return { valid: false, error: 'Select a registered YorLedger buyer shop.' };
  }
  if (params.buyer.shop_id === params.sellerShopId) {
    return { valid: false, error: 'A shop cannot send an invoice to itself.' };
  }
  if (params.buyer.status !== 'APPROVED') {
    return { valid: false, error: 'Recipient shop is not active/approved to receive invoices.' };
  }
  const sellerG = validateGSTIN(params.sellerGstin);
  if (!sellerG.valid) {
    return { valid: false, error: 'Your shop GSTIN is invalid.' };
  }
  const buyerG = validateGSTIN(params.buyer.gstin);
  if (!buyerG.valid) {
    return { valid: false, error: 'Recipient shop does not have a valid verified GSTIN.' };
  }
  if (!Number.isInteger(params.grandTotal) || params.grandTotal <= 0) {
    return { valid: false, error: 'Invoice total must be greater than zero.' };
  }
  return { valid: true };
}

export function validateExchangeAcceptance(params: {
  exchange: Pick<InterShopInvoice, 'buyer_shop_id' | 'status' | 'purchase_entry_id' | 'invoice_total' | 'invoice_snapshot'>;
  currentShopId: string;
  currentShopStatus: string;
}): { valid: boolean; error?: string } {
  if (params.currentShopStatus !== 'APPROVED') {
    return { valid: false, error: 'Your shop is not active.' };
  }
  if (params.exchange.buyer_shop_id !== params.currentShopId) {
    return { valid: false, error: 'This invoice belongs to another shop.' };
  }
  if (params.exchange.status === 'ACCEPTED' || params.exchange.purchase_entry_id) {
    return { valid: false, error: 'This invoice has already been accepted.' };
  }
  if (!canBuyerActOnExchange(params.exchange.status)) {
    return { valid: false, error: `Cannot accept an invoice with status ${params.exchange.status}.` };
  }
  const snap = params.exchange.invoice_snapshot;
  const expected = snap.subtotal + snap.cgst + snap.sgst + snap.igst;
  if (snap.grand_total !== expected || snap.grand_total !== params.exchange.invoice_total) {
    return { valid: false, error: 'Invoice totals do not reconcile.' };
  }
  return { valid: true };
}
