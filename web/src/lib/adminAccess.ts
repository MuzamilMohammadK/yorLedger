// Resolves the signed-in user's admin role. Sources, strongest wins:
//  1. the super-admin email (verified)            -> super_admin
//  2. the legacy `admin` custom claim (set-admin.mjs) -> its adminRole
//  3. adminMembers/{uid}                           -> its role (added from the portal)
//  4. adminInvites/{email} for this verified email -> turned into adminMembers/{uid} on first sign-in
// firestore.rules checks the same sources, so the UI and the backend agree.
import { collection, deleteDoc, doc, getDoc, getDocs, serverTimestamp, setDoc, writeBatch } from 'firebase/firestore';
import {
  AdminRole, isAdminRole, isSuperAdminEmail, strongestRole, invitableRoles, SUPER_ADMIN_EMAIL
} from '@yorbalance/shared';
import { auth, db } from './firebase';

export async function resolveAdminRole(forceRefresh = false): Promise<AdminRole | null> {
  const u = auth.currentUser;
  if (!u) return null;
  let tok = await u.getIdTokenResult(forceRefresh);
  if (u.emailVerified === true && tok.claims.email_verified !== true) {
    tok = await u.getIdTokenResult(true);
  }
  const email = (u.email ?? '').toLowerCase();
  const verified = tok.claims.email_verified === true;

  const fromEmail: AdminRole | null = isSuperAdminEmail(email, verified) ? 'super_admin' : null;
  const fromClaim: AdminRole | null = tok.claims.admin === true
    ? (isAdminRole(tok.claims.adminRole) ? (tok.claims.adminRole as AdminRole) : 'super_admin')
    : null;
  if (fromEmail || fromClaim) return strongestRole(fromEmail, fromClaim);

  let fromMember: AdminRole | null = null;
  try {
    const m = await getDoc(doc(db, 'adminMembers', u.uid));
    if (m.exists() && isAdminRole(m.data().role) && m.data().active !== false) fromMember = m.data().role;
  } catch { /* not a member */ }
  if (fromMember) return fromMember;

  // Accept a pending invite (only for a verified email, so nobody can claim someone else's invite).
  if (verified && email) {
    const invitePath = `adminInvites/${email}`;
    try {
      const inv = await getDoc(doc(db, 'adminInvites', email));
      const invData = inv.exists() ? inv.data() : null;
      const expired = invData?.expires_at?.toMillis ? invData.expires_at.toMillis() <= Date.now() : false;
      if (invData && !invData.used_at && !expired && isAdminRole(invData.role)) {
        const batch = writeBatch(db);
        batch.set(doc(db, 'adminMembers', u.uid), {
          uid: u.uid,
          email,
          role: invData.role,
          invited_by_uid: invData.invited_by_uid ?? null,
          invited_by_email: invData.invited_by_email ?? null,
          active: true,
          joined_at: serverTimestamp()
        });
        batch.update(doc(db, 'adminInvites', email), {
          used_at: serverTimestamp(),
          used_by_uid: u.uid
        });
        await batch.commit();
        return invData.role as AdminRole;
      }
    } catch (e) {
      console.warn('Could not accept admin invite', { path: invitePath, uid: u.uid }, e);
    }
  }
  return null;
}

export interface AdminMemberRow {
  uid: string;
  email: string;
  role: AdminRole;
  active: boolean;
  invited_by_email: string | null;
  joined_at: string | null;
}
export interface AdminInviteRow { email: string; role: AdminRole; invited_by_email: string | null }

const iso = (v: any): string | null => (v?.toDate ? v.toDate().toISOString() : typeof v === 'string' ? v : null);

export async function listAdminTeam(): Promise<{ members: AdminMemberRow[]; invites: AdminInviteRow[] }> {
  const [m, i] = await Promise.all([getDocs(collection(db, 'adminMembers')), getDocs(collection(db, 'adminInvites'))]);
  return {
    members: m.docs.map(d => ({
      uid: d.id, email: String(d.data().email ?? ''), role: d.data().role, active: d.data().active !== false,
      invited_by_email: d.data().invited_by_email ?? null, joined_at: iso(d.data().joined_at)
    })),
    invites: i.docs.map(d => ({ email: d.id, role: d.data().role, invited_by_email: d.data().invited_by_email ?? null }))
  };
}

export async function inviteAdmin(myRole: AdminRole | null, email: string, role: AdminRole) {
  const e = email.trim().toLowerCase();
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(e)) throw new Error('Enter a valid email address');
  if (e === SUPER_ADMIN_EMAIL) throw new Error('This is the super admin already');
  if (!invitableRoles(myRole).includes(role)) throw new Error('You cannot give this role');
  const me = auth.currentUser!;
  await setDoc(doc(db, 'adminInvites', e), {
    email: e, role, invited_by_uid: me.uid, invited_by_email: me.email ?? null, created_at: serverTimestamp()
  });
}

export async function cancelInvite(email: string) {
  await deleteDoc(doc(db, 'adminInvites', email.trim().toLowerCase()));
}

/** Remove portal access. The invite is removed too, so they cannot re-join on next sign-in. */
export async function removeAdminMember(member: AdminMemberRow) {
  await deleteDoc(doc(db, 'adminMembers', member.uid));
  try { await deleteDoc(doc(db, 'adminInvites', member.email)); } catch { /* already gone */ }
}

export async function changeAdminMemberRole(uid: string, role: AdminRole) {
  await setDoc(doc(db, 'adminMembers', uid), { role, updated_at: serverTimestamp() }, { merge: true });
}
