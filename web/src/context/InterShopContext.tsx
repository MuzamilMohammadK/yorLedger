import React, { createContext, useContext, useEffect, useMemo, useState } from 'react';
import { InterShopInvoice } from '@yorbalance/shared';
import { useAuth } from './AuthContext';
import {
  ensureShopDirectoryEntry,
  watchReceivedInvoices,
  watchSentInvoices,
} from '../lib/data/interShop';

interface InterShopContextValue {
  receivedInvoices: InterShopInvoice[];
  sentInvoices: InterShopInvoice[];
  pendingReceivedCount: number;
  loading: boolean;
}

const InterShopContext = createContext<InterShopContextValue>({
  receivedInvoices: [],
  sentInvoices: [],
  pendingReceivedCount: 0,
  loading: false,
});

export const useInterShop = () => useContext(InterShopContext);

export const InterShopProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const { shop, isApproved } = useAuth();
  const [receivedInvoices, setReceivedInvoices] = useState<InterShopInvoice[]>([]);
  const [sentInvoices, setSentInvoices] = useState<InterShopInvoice[]>([]);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (!shop?.id || !isApproved) {
      setReceivedInvoices([]);
      setSentInvoices([]);
      setLoading(false);
      return;
    }

    setLoading(true);
    ensureShopDirectoryEntry(shop);

    let gotRec = false;
    let gotSent = false;
    const unsubRec = watchReceivedInvoices(shop.id, items => {
      setReceivedInvoices(items);
      gotRec = true;
      if (gotRec && gotSent) setLoading(false);
    });
    const unsubSent = watchSentInvoices(shop.id, items => {
      setSentInvoices(items);
      gotSent = true;
      if (gotRec && gotSent) setLoading(false);
    });

    return () => {
      unsubRec();
      unsubSent();
    };
  }, [shop?.id, isApproved]); // eslint-disable-line react-hooks/exhaustive-deps

  const pendingReceivedCount = useMemo(
    () => receivedInvoices.filter(inv => inv.status === 'PENDING_ACCEPTANCE').length,
    [receivedInvoices]
  );

  const value = useMemo(
    () => ({
      receivedInvoices,
      sentInvoices,
      pendingReceivedCount,
      loading,
    }),
    [receivedInvoices, sentInvoices, pendingReceivedCount, loading]
  );

  return <InterShopContext.Provider value={value}>{children}</InterShopContext.Provider>;
};
