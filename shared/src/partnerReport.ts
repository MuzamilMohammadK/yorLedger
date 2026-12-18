import type { PaymentDirection, PaymentRecord, ShopPartner, ShopPartnerRole } from './types.js';

export interface PartnerSummaryRow {
  partner_id: string;
  partner_name: string;
  role: ShopPartnerRole | 'LEGACY';
  active: boolean;
  total_received_paise: number;
  total_paid_paise: number;
  tx_count: number;
  cash_count: number;
  cash_paise: number;
  bank_count: number;
  bank_paise: number;
  cheque_count: number;
  cheque_paise: number;
  latest_date: string | null;
}

export interface PartnerTransactionItem {
  payment_id: string;
  bill_id: string;
  invoice_number: string;
  party_name: string;
  bill_kind: 'SALE' | 'PURCHASE' | 'JOB_WORK';
  payment_direction: PaymentDirection;
  payment_date: string;
  payment_mode: 'CASH' | 'CHEQUE' | 'NEFT';
  amount_paise: number;
  partner_id: string | null;
  partner_name_snapshot: string;
}

export interface PartnerReportResult {
  rows: PartnerSummaryRow[];
  transactions: PartnerTransactionItem[];
  totals: {
    total_received_paise: number;
    total_paid_paise: number;
    tx_count: number;
  };
}

export function computePartnerReport(input: {
  partners: ShopPartner[];
  payments: PaymentRecord[];
  bills: { id: string; type: 'SALE' | 'PURCHASE' | 'JOB_WORK'; invoice_number: string; party_name: string }[];
  from?: string;
  to?: string;
}): PartnerReportResult {
  const billById = new Map(input.bills.map(b => [b.id, b]));
  const partnerById = new Map(input.partners.map(p => [p.id, p]));
  const map = new Map<string, PartnerSummaryRow>();

  for (const p of input.partners) {
    map.set(p.id, {
      partner_id: p.id,
      partner_name: p.name,
      role: p.role,
      active: p.active,
      total_received_paise: 0,
      total_paid_paise: 0,
      tx_count: 0,
      cash_count: 0,
      cash_paise: 0,
      bank_count: 0,
      bank_paise: 0,
      cheque_count: 0,
      cheque_paise: 0,
      latest_date: null
    });
  }

  const transactions: PartnerTransactionItem[] = [];
  let total_received_paise = 0;
  let total_paid_paise = 0;

  for (const pay of input.payments) {
    if (input.from && pay.payment_date < input.from) continue;
    if (input.to && pay.payment_date > input.to) continue;

    const bill = pay.transaction_id ? billById.get(pay.transaction_id) : undefined;
    const billKind = bill?.type ?? 'SALE';
    const direction: PaymentDirection =
      pay.payment_direction ?? (billKind === 'SALE' ? 'IN' : 'OUT');
    const snapshotName = (pay.partner_name_snapshot || pay.collected_by || '').trim();
    if (!pay.partner_id && !snapshotName) continue;

    const key = pay.partner_id || `legacy:${snapshotName.toLowerCase()}`;
    const existing = map.get(key) ?? {
      partner_id: pay.partner_id ?? key,
      partner_name: partnerById.get(pay.partner_id ?? '')?.name ?? snapshotName,
      role: partnerById.get(pay.partner_id ?? '')?.role ?? ('LEGACY' as const),
      active: partnerById.get(pay.partner_id ?? '')?.active ?? false,
      total_received_paise: 0,
      total_paid_paise: 0,
      tx_count: 0,
      cash_count: 0,
      cash_paise: 0,
      bank_count: 0,
      bank_paise: 0,
      cheque_count: 0,
      cheque_paise: 0,
      latest_date: null
    };

    if (direction === 'IN') {
      existing.total_received_paise += pay.amount_paise;
      total_received_paise += pay.amount_paise;
    } else {
      existing.total_paid_paise += pay.amount_paise;
      total_paid_paise += pay.amount_paise;
    }
    existing.tx_count += 1;
    if (pay.payment_mode === 'CASH') {
      existing.cash_count += 1;
      existing.cash_paise += pay.amount_paise;
    } else if (pay.payment_mode === 'NEFT') {
      existing.bank_count += 1;
      existing.bank_paise += pay.amount_paise;
    } else if (pay.payment_mode === 'CHEQUE') {
      existing.cheque_count += 1;
      existing.cheque_paise += pay.amount_paise;
    }
    if (!existing.latest_date || pay.payment_date > existing.latest_date) {
      existing.latest_date = pay.payment_date;
    }
    map.set(key, existing);

    transactions.push({
      payment_id: pay.id,
      bill_id: pay.transaction_id ?? '',
      invoice_number: bill?.invoice_number ?? '—',
      party_name: bill?.party_name ?? pay.party_name ?? '—',
      bill_kind: billKind,
      payment_direction: direction,
      payment_date: pay.payment_date,
      payment_mode: pay.payment_mode,
      amount_paise: pay.amount_paise,
      partner_id: pay.partner_id ?? null,
      partner_name_snapshot: snapshotName || existing.partner_name
    });
  }

  const rows = [...map.values()].sort((a, b) =>
    (b.total_received_paise + b.total_paid_paise) - (a.total_received_paise + a.total_paid_paise) ||
    a.partner_name.localeCompare(b.partner_name)
  );
  transactions.sort((a, b) => b.payment_date.localeCompare(a.payment_date));

  return {
    rows,
    transactions,
    totals: {
      total_received_paise,
      total_paid_paise,
      tx_count: transactions.length
    }
  };
}
