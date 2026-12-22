import React from 'react';
import { HashRouter, Routes, Route, Navigate } from 'react-router-dom';
import { AuthProvider } from './context/AuthContext';
import { AppLockProvider } from './context/AppLockContext';
import { BackNavigationProvider } from './context/BackNavigationContext';
import { InterShopProvider } from './context/InterShopContext';
import { useI18n } from './i18n';
import { Navbar } from './components/Navbar';
import { ProtectedRoute } from './components/ProtectedRoute';
import { AdminRoute } from './components/AdminRoute';

import { LoginPage } from './pages/LoginPage';
import { RegisterShopPage } from './pages/RegisterShopPage';
import { ForgotPasswordPage } from './pages/ForgotPasswordPage';
import { PendingApprovalPage } from './pages/PendingApprovalPage';
import { AdminLoginPage } from './pages/AdminLoginPage';
import { AdminDashboardPage } from './pages/AdminDashboardPage';
import { DashboardPage } from './pages/DashboardPage';
import { PartiesPage } from './pages/PartiesPage';
import { CustomerProfilePage } from './pages/CustomerProfilePage';
import { HistoryPage } from './pages/HistoryPage';
import { LedgerPage } from './pages/LedgerPage';
import { DuesPage } from './pages/DuesPage';
import { AnalyticsPage } from './pages/AnalyticsPage';
import { SettingsPage } from './pages/SettingsPage';
import { StockPage } from './pages/StockPage';
import { PublicInvoicePage } from './pages/PublicInvoicePage';
import { InvoiceDesignerPage } from './pages/InvoiceDesignerPage';
import { ReceivedBillsPage } from './pages/ReceivedBillsPage';

/** §12.8 default landing page preference. */
const LandingRedirect: React.FC = () => <Navigate to={useI18n().landing} replace />;

export const App: React.FC = () => {
  return (
    <HashRouter>
      <AuthProvider>
        <AppLockProvider>
        <InterShopProvider>
        <BackNavigationProvider>
          <div className="min-h-screen flex flex-col bg-slate-50 text-slate-900">
          <Navbar />
          <main className="flex-1">
            <Routes>
              {/* Public Auth & Public Invoice Routes */}
              <Route path="/i/:token" element={<PublicInvoicePage />} />
              <Route path="/login" element={<LoginPage />} />
              <Route path="/register-shop" element={<RegisterShopPage />} />
              <Route path="/forgot-password" element={<ForgotPasswordPage />} />
              <Route path="/admin-login" element={<AdminLoginPage />} />
              <Route path="/pending-approval" element={<PendingApprovalPage />} />

              {/* Admin Protected Routes */}
              <Route element={<AdminRoute />}>
                <Route path="/admin" element={<AdminDashboardPage />} />
              </Route>

              {/* Merchant Protected Routes (Phase 2 Dashboard & Modules) */}
              <Route element={<ProtectedRoute />}>
                <Route path="/dashboard" element={<DashboardPage />} />
                <Route path="/parties" element={<PartiesPage />} />
                <Route path="/parties/:partyId" element={<CustomerProfilePage />} />
                <Route path="/ledger" element={<LedgerPage />} />
                <Route path="/history" element={<HistoryPage />} />
                <Route path="/dues" element={<DuesPage />} />
                <Route path="/received-bills" element={<ReceivedBillsPage />} />
                <Route path="/bills-received" element={<Navigate to="/dashboard" replace />} />
                <Route path="/stock" element={<StockPage />} />
                <Route path="/analytics" element={<AnalyticsPage />} />
                <Route path="/reports" element={<AnalyticsPage />} />
                <Route path="/settings" element={<SettingsPage />} />
                <Route path="/settings/invoice-designer" element={<InvoiceDesignerPage />} />
                <Route path="/" element={<LandingRedirect />} />
              </Route>

              {/* Catch-all */}
              <Route path="*" element={<Navigate to="/login" replace />} />
            </Routes>
          </main>
        </div>
        </BackNavigationProvider>
        </InterShopProvider>
        </AppLockProvider>
      </AuthProvider>
    </HashRouter>
  );
};
export default App;

