import React from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import { AdminLayout, AdminNavKey } from '../components/admin/AdminLayout';
import { AdminOverviewView } from '../components/admin/AdminOverviewView';
import { AdminShopsView } from '../components/admin/AdminShopsView';
import { AdminUsersView } from '../components/admin/AdminUsersView';
import { AdminHealthView } from '../components/admin/AdminHealthView';
import { AdminUsageView } from '../components/admin/AdminUsageView';
import { AdminAuditView } from '../components/admin/AdminAuditView';
import { AdminAnnouncementsView } from '../components/admin/AdminAnnouncementsView';
import { AdminSettingsView } from '../components/admin/AdminSettingsView';
import { AdminRiskView } from '../components/admin/AdminRiskView';
import { AdminTeamView } from '../components/admin/AdminTeamView';
import { AdminFeedbackView } from '../components/admin/AdminFeedbackView';

const VALID_TABS: AdminNavKey[] = [
  'overview', 'shops', 'risk', 'team', 'users', 'health', 'usage', 'audit', 'announcements', 'feedback', 'settings'
];

export const AdminDashboardPage: React.FC = () => {
  const { user, adminRole, logout } = useAuth();
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();

  const rawTab = searchParams.get('tab') as AdminNavKey | null;
  const activeTab: AdminNavKey = rawTab && VALID_TABS.includes(rawTab) ? rawTab : 'overview';
  const rawStatus = searchParams.get('status') as 'PENDING' | 'APPROVED' | 'REJECTED' | 'SUSPENDED' | 'ALL' | null;
  const shopInitialTab = rawStatus && ['PENDING', 'APPROVED', 'REJECTED', 'SUSPENDED', 'ALL'].includes(rawStatus)
    ? rawStatus
    : 'PENDING';
  const openShopId = searchParams.get('shopId');

  const setTab = (tab: AdminNavKey, opts?: { status?: string; shopId?: string | null }) => {
    const next: Record<string, string> = {};
    if (tab !== 'overview') next.tab = tab;
    if (opts?.status) next.status = opts.status;
    if (opts?.shopId) next.shopId = opts.shopId;
    setSearchParams(next);
  };

  const handleOpenShop = (shopId: string) => {
    setTab('shops', { status: 'ALL', shopId });
  };

  return (
    <AdminLayout
      activeTab={activeTab}
      onSelectTab={tab => setTab(tab)}
      userEmail={user?.email ?? ''}
      adminRole={adminRole}
      onLogout={async () => {
        await logout();
        navigate('/admin-login');
      }}
      onOpenShop={handleOpenShop}
    >
      {activeTab === 'overview' && (
        <AdminOverviewView
          onGoPending={() => setTab('shops', { status: 'PENDING' })}
          onGoAllShops={() => setTab('shops', { status: 'ALL' })}
        />
      )}
      {activeTab === 'shops' && (
        <AdminShopsView
          adminRole={adminRole}
          initialTab={shopInitialTab}
          openShopId={openShopId}
          onClearOpenShop={() => setTab('shops', { status: shopInitialTab })}
        />
      )}
      {activeTab === 'risk' && <AdminRiskView onOpenShop={handleOpenShop} />}
      {activeTab === 'team' && <AdminTeamView adminRole={adminRole} myEmail={user?.email ?? ''} />}
      {activeTab === 'users' && <AdminUsersView adminRole={adminRole} />}
      {activeTab === 'health' && <AdminHealthView />}
      {activeTab === 'usage' && <AdminUsageView adminRole={adminRole} />}
      {activeTab === 'audit' && <AdminAuditView />}
      {activeTab === 'announcements' && <AdminAnnouncementsView adminRole={adminRole} />}
      {activeTab === 'feedback' && <AdminFeedbackView adminRole={adminRole} />}
      {activeTab === 'settings' && <AdminSettingsView adminRole={adminRole} />}
    </AdminLayout>
  );
};
