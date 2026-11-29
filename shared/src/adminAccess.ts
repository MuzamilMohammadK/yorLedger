// Who can use the admin portal, and who can bring others in.
//
// - super_admin: the product owner (fixed verified email below, or the legacy custom claim).
// - trustee:     added by the super admin; can add / remove support and viewer members.
// - support:     reviews shops, approves / rejects / suspends, runs scans.
// - viewer:      read-only.
// firestore.rules enforces the same table; keep them in step.
import type { AdminRole } from './types.js';

export const SUPER_ADMIN_EMAIL = 'muzamilmohammadk@gmail.com';
export const ADMIN_ROLES: AdminRole[] = ['super_admin', 'trustee', 'support', 'viewer'];

export const ADMIN_ROLE_LABEL: Record<AdminRole, string> = {
  super_admin: 'Super admin',
  trustee: 'Trustee',
  support: 'Support',
  viewer: 'Viewer'
};

export function isAdminRole(v: unknown): v is AdminRole {
  return typeof v === 'string' && (ADMIN_ROLES as string[]).includes(v);
}

export function isSuperAdminEmail(email: string | null | undefined, emailVerified: boolean): boolean {
  return emailVerified && (email ?? '').trim().toLowerCase() === SUPER_ADMIN_EMAIL;
}

/** Roles that `by` may invite or remove. */
export function invitableRoles(by: AdminRole | null | undefined): AdminRole[] {
  if (by === 'super_admin') return ['trustee', 'support', 'viewer'];
  if (by === 'trustee') return ['support', 'viewer'];
  return [];
}

export function canManageMembers(r: AdminRole | null | undefined): boolean {
  return invitableRoles(r).length > 0;
}

/** Approve / reject / suspend shops, run scans, post announcements. */
export function canActOnShops(r: AdminRole | null | undefined): boolean {
  return r === 'super_admin' || r === 'trustee' || r === 'support';
}

/** Highest of several role sources (claim, membership, email). */
export function strongestRole(...roles: Array<AdminRole | null | undefined>): AdminRole | null {
  for (const r of ADMIN_ROLES) if (roles.includes(r)) return r;
  return null;
}
