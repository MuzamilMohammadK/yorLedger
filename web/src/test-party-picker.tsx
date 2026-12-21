import React, { useState } from 'react';
import ReactDOM from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import { Party, Shop, StockItemSummary } from '@yorbalance/shared';
import { AuthContext } from './context/AuthContext';
import { I18nProvider } from './i18n';
import { NewTransactionModal } from './components/ledger/NewTransactionModal';
import { api } from './lib/api';
import './index.css';

declare global {
  interface Window {
    __savedPayloads?: any[];
    __newPartyClicked?: boolean;
  }
}

window.__savedPayloads = [];
window.__newPartyClicked = false;

const mockShop = {
  id: 'shop-1',
  name: 'Test Silk House',
  owner_name: 'Owner',
  email: 'owner@test.com',
  owner_id: 'user-1',
  phone: '9876543210',
  gstin: '29ABCDE1234F1Z5',
  state_code: '29',
  address: 'Bengaluru',
  status: 'APPROVED',
  default_gst_bp: 500,
  created_at: new Date().toISOString(),
  updated_at: new Date().toISOString(),
} as unknown as Shop;

const mockParties: Party[] = [
  { id: 'c-1', shop_id: 'shop-1', type: 'CUSTOMER', name: 'Ananya Silks', owner_name: 'Ananya', phone: '9876500001', address: 'Bengaluru', state: 'Karnataka', state_code: '29', pin_code: '560001', gstin: '29AAAAA0000A1Z5', created_at: '', updated_at: '' },
  { id: 'c-2', shop_id: 'shop-1', type: 'CUSTOMER', name: 'Bharati Emporium', owner_name: 'Bharati', phone: '9876500002', address: 'Mumbai', state: 'Maharashtra', state_code: '27', pin_code: '400001', gstin: '27BBBBB0000B1Z5', created_at: '', updated_at: '' },
  { id: 'c-3', shop_id: 'shop-1', type: 'CUSTOMER', name: 'Chitra Boutique', owner_name: 'Chitra', phone: '9876500003', address: 'Mysuru', state: 'Karnataka', state_code: '29', pin_code: '570001', created_at: '', updated_at: '' },
  { id: 'c-4', shop_id: 'shop-1', type: 'CUSTOMER', name: 'Deepa Sarees', owner_name: 'Deepa', phone: '9876500004', address: 'Bengaluru', state: 'Karnataka', state_code: '29', pin_code: '560002', created_at: '', updated_at: '' },
  { id: 'c-5', shop_id: 'shop-1', type: 'CUSTOMER', name: 'Esha Textiles', owner_name: 'Esha', phone: '9876500005', address: 'Bengaluru', state: 'Karnataka', state_code: '29', pin_code: '560003', created_at: '', updated_at: '' },
  { id: 's-1', shop_id: 'shop-1', type: 'SUPPLIER', name: 'Kanchi Weavers', owner_name: 'Raju', phone: '9988776601', address: 'Kanchipuram', state: 'Tamil Nadu', state_code: '33', pin_code: '631501', gstin: '33CCCCC0000C1Z5', created_at: '', updated_at: '' },
  { id: 's-2', shop_id: 'shop-1', type: 'SUPPLIER', name: 'Varanasi Looms', owner_name: 'Mohan', phone: '9988776602', address: 'Varanasi', state: 'Uttar Pradesh', state_code: '09', pin_code: '221001', gstin: '09DDDDD0000D1Z5', created_at: '', updated_at: '' },
];

// Stub API methods for isolated UI testing
(api as any).getShopSettings = async () => ({
  notification_settings: { reminder_lead_time_days: 3 },
  invoice_settings: { invoice_prefix: '' },
  app_preferences: { item_hsn_map: {} },
});
api.getStockTally = async (): Promise<StockItemSummary[]> => [
  {
    item_name: 'Zari Polish',
    opening: 10,
    purchased: 0,
    produced: 0,
    sold: 0,
    sent_to_polish: 0,
    received_from_polish: 0,
    returned: 0,
    closing_balance: 10,
    in_hand_balance: 10,
    low_stock_threshold: 2,
    is_low_stock: false,
    stock_value_paise: 0,
  },
];
(api as any).nextSaleInvoiceNo = async () => 101;
(api as any).isSaleInvoiceFree = async () => true;
(api as any).createBill = async (payload: any) => {
  window.__savedPayloads?.push(payload);
  return {
    transaction: {
      id: `tx-${Date.now()}`,
      shop_id: 'shop-1',
      kind: payload.kind,
      type: payload.kind,
      party_id: payload.party_id,
      party_name: payload.customer_name || mockParties.find(p => p.id === payload.party_id)?.name || '',
      party_type: payload.kind === 'PURCHASE' ? 'SUPPLIER' : 'CUSTOMER',
      invoice_no: payload.invoice_no,
      invoice_number: String(payload.invoice_no || '101'),
      invoice_date: payload.bill_date || '2026-11-29',
      bill_date: payload.bill_date || '2026-11-29',
      items: (payload.items ?? []).map((it: any, idx: number) => ({
        id: `it-${idx}`,
        transaction_id: `tx-${Date.now()}`,
        item_name: it.name ?? 'Silk saree',
        quantity: Number(it.qty ?? 1),
        rate_paise: Number(it.rate ?? 0),
        gst_rate_bp: 500,
        amount_paise: Number(it.qty ?? 1) * Number(it.rate ?? 0),
      })),
      subtotal: 150000,
      subtotal_paise: 150000,
      tax_paise: 7500,
      cgst_paise: 3750,
      sgst_paise: 3750,
      igst_paise: 0,
      gst_total: 7500,
      total: 157500,
      grand_total_paise: 157500,
      paid_total: 0,
      paid_paise: 0,
      returned_total: 0,
      return_paise: 0,
      pending_paise: 157500,
      status: 'PENDING',
    },
  };
};

const Harness: React.FC = () => {
  const [open, setOpen] = useState(true);
  return (
    <MemoryRouter>
      <AuthContext.Provider value={{
        user: { id: 'user-1', email: 'test@example.com' } as any,
        shop: mockShop,
        latestVerification: null,
        loading: false,
        isAdmin: false,
        adminRole: null,
        isApproved: true,
        isPending: false,
        isRejected: false,
        authRedirectError: null,
        clearAuthRedirectError: () => { },
        loginWithEmail: async () => { },
        loginWithGoogle: async () => { },
        loginAsAdmin: async () => { },
        loginAsAdminWithGoogle: async () => { },
        registerShop: async () => { },
        sendResetEmail: async () => { },
        logout: async () => { },
        refreshSession: async () => { },
      }}>
        <I18nProvider>
          <div className="p-4" data-testid="harness-ready">
            <button type="button" onClick={() => setOpen(true)} data-testid="reopen-modal">Open New Bill</button>
            <NewTransactionModal
              isOpen={open}
              parties={mockParties}
              onClose={() => setOpen(false)}
              onSuccess={() => { }}
              onNavigateToNewParty={() => { window.__newPartyClicked = true; }}
            />
          </div>
        </I18nProvider>
      </AuthContext.Provider>
    </MemoryRouter>
  );
};

ReactDOM.createRoot(document.getElementById('root')!).render(<Harness />);
