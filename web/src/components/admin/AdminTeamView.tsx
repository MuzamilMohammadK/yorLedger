import React, { useEffect, useState } from 'react';
import { UserPlus, Trash2 } from 'lucide-react';
import { AdminRole, ADMIN_ROLE_LABEL, invitableRoles, SUPER_ADMIN_EMAIL } from '@yorbalance/shared';
import { listAdminTeam, inviteAdmin, cancelInvite, removeAdminMember, changeAdminMemberRole, AdminMemberRow, AdminInviteRow } from '../../lib/adminAccess';

const ROLE_HELP: Record<AdminRole, string> = {
  super_admin: 'Everything, including adding trustees.',
  trustee: 'Everything except super-admin settings. Can add support and viewer members.',
  support: 'Reviews shops: approve, reject, suspend. Runs scans.',
  viewer: 'Can look at everything, cannot change anything.'
};

/** Who can open the admin portal. Super admin adds trustees; trustees add support / viewer members. */
export const AdminTeamView: React.FC<{ adminRole: AdminRole | null; myEmail: string }> = ({ adminRole, myEmail }) => {
  const allowed = invitableRoles(adminRole);
  const [members, setMembers] = useState<AdminMemberRow[]>([]);
  const [invites, setInvites] = useState<AdminInviteRow[]>([]);
  const [email, setEmail] = useState('');
  const [role, setRole] = useState<AdminRole>(allowed[0] ?? 'viewer');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  const load = () => listAdminTeam().then(r => { setMembers(r.members); setInvites(r.invites); }).catch(e => setMsg({ ok: false, text: e?.message ?? 'Could not load the team' }));
  useEffect(() => { load(); }, []);

  const act = async (fn: () => Promise<void>, ok: string) => {
    setBusy(true);
    setMsg(null);
    try {
      await fn();
      setMsg({ ok: true, text: ok });
      await load();
    } catch (e: any) {
      setMsg({ ok: false, text: e?.code === 'permission-denied' ? 'You are not allowed to do this.' : e?.message ?? 'Failed' });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-5 max-w-4xl">
      <div>
        <h2 className="text-xl font-bold text-slate-900">Admin team</h2>
        <p className="text-sm text-slate-600">
          Super admin: <span className="font-mono">{SUPER_ADMIN_EMAIL}</span>. Invite people by email; they get access the first time they sign in to the
          admin portal with that email (Google sign-in, or a verified email and password).
        </p>
      </div>

      {allowed.length > 0 ? (
        <form onSubmit={e => { e.preventDefault(); act(() => inviteAdmin(adminRole, email, role), `Invite saved for ${email.trim().toLowerCase()}.`).then(() => setEmail('')); }}
          className="rounded-2xl border border-slate-200 bg-white p-4 space-y-3">
          <h3 className="font-bold text-slate-900">Add a member</h3>
          <div className="grid sm:grid-cols-[1fr_200px_auto] gap-2">
            <input type="email" required value={email} onChange={e => setEmail(e.target.value)} placeholder="name@example.com" aria-label="Email"
              className="h-11 px-3 rounded-xl border border-slate-300 text-base" />
            <select value={role} onChange={e => setRole(e.target.value as AdminRole)} aria-label="Role" className="h-11 px-3 rounded-xl border border-slate-300 text-base">
              {allowed.map(r => <option key={r} value={r}>{ADMIN_ROLE_LABEL[r]}</option>)}
            </select>
            <button type="submit" disabled={busy} className="h-11 px-4 rounded-xl bg-indigo-700 text-white font-bold flex items-center justify-center gap-1.5 disabled:opacity-50">
              <UserPlus className="w-4 h-4" /> Invite
            </button>
          </div>
          <p className="text-sm text-slate-500">{ADMIN_ROLE_LABEL[role]}: {ROLE_HELP[role]}</p>
        </form>
      ) : (
        <p className="text-sm text-slate-600 rounded-xl border border-slate-200 bg-white p-3">Only the super admin and trustees can add members.</p>
      )}

      {msg && <p role="status" className={`text-sm font-semibold ${msg.ok ? 'text-emerald-700' : 'text-rose-700'}`}>{msg.text}</p>}

      <section className="rounded-2xl border border-slate-200 bg-white">
        <h3 className="px-4 pt-4 font-bold text-slate-900">Members ({members.length})</h3>
        <ul className="divide-y divide-slate-100">
          {members.length === 0 && <li className="p-4 text-sm text-slate-500">No members yet.</li>}
          {members.map(m => {
            const canEdit = allowed.includes(m.role) && m.email !== myEmail.toLowerCase();
            return (
              <li key={m.uid} className="p-4 flex flex-wrap items-center justify-between gap-2">
                <div>
                  <span className="font-semibold text-slate-900">{m.email}</span>
                  <span className="block text-xs text-slate-500">Added by {m.invited_by_email ?? '—'}{m.joined_at ? ` · joined ${m.joined_at.slice(0, 10)}` : ''}</span>
                </div>
                <div className="flex items-center gap-2">
                  {canEdit ? (
                    <select value={m.role} disabled={busy} aria-label={`Role of ${m.email}`}
                      onChange={e => act(() => changeAdminMemberRole(m.uid, e.target.value as AdminRole), 'Role changed.')}
                      className="h-10 px-2 rounded-lg border border-slate-300 text-sm">
                      {allowed.map(r => <option key={r} value={r}>{ADMIN_ROLE_LABEL[r]}</option>)}
                    </select>
                  ) : <span className="text-sm font-semibold text-slate-700">{ADMIN_ROLE_LABEL[m.role]}</span>}
                  {canEdit && (
                    <button type="button" disabled={busy} onClick={() => act(() => removeAdminMember(m), `${m.email} no longer has access.`)}
                      className="h-10 px-3 rounded-lg border border-rose-200 text-rose-700 text-sm font-bold flex items-center gap-1"><Trash2 className="w-4 h-4" /> Remove</button>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      </section>

      <section className="rounded-2xl border border-slate-200 bg-white">
        <h3 className="px-4 pt-4 font-bold text-slate-900">Waiting to sign in ({invites.length})</h3>
        <ul className="divide-y divide-slate-100">
          {invites.length === 0 && <li className="p-4 text-sm text-slate-500">No pending invites.</li>}
          {invites.map(i => (
            <li key={i.email} className="p-4 flex flex-wrap items-center justify-between gap-2">
              <div>
                <span className="font-semibold text-slate-900">{i.email}</span>
                <span className="block text-xs text-slate-500">{ADMIN_ROLE_LABEL[i.role]} · invited by {i.invited_by_email ?? '—'}</span>
              </div>
              {allowed.includes(i.role) && (
                <button type="button" disabled={busy} onClick={() => act(() => cancelInvite(i.email), 'Invite cancelled.')}
                  className="h-10 px-3 rounded-lg border border-slate-300 text-sm font-bold">Cancel invite</button>
              )}
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
};
