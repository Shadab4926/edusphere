'use client';
import { FormEvent, useCallback, useEffect, useState } from 'react';
import { db } from '../lib/supabase';
import { showDate } from './format';

type Member = { user_id: string; full_name: string | null; email: string; role: string; status: string; campus_ids: string[] };
type Named = { id: string; name: string };
const roles = ['director', 'branch_manager', 'administrator', 'accountant', 'counsellor', 'teacher'];
const errors: Record<string, string> = { already_member: 'That person is already on your team.', staff_limit_reached: 'Your plan has no more staff places.', owner_only: 'Only the owner can do this.',
  subscription_inactive: 'Your trial or subscription has ended.', forbidden: 'You do not have permission to do this.' };
const label = (r: string) => r.replace('_', ' ');

export function Team({ org, userId, manager, branches, invites, reload }: { org: string; userId: string; manager: boolean; branches: Named[]; invites: { id: string; email: string; expires_at: string }[]; reload: () => Promise<void> }) {
  const [list, setList] = useState<Member[]>();
  const [editing, setEditing] = useState<Member>();
  const [role, setRole] = useState('teacher');
  const [note, setNote] = useState('');
  const load = useCallback(async () => {
    const r = await db.rpc('team_list', { org });
    if (r.error) setNote(errors[r.error.message] ?? r.error.message);
    setList(r.data ?? []);
  }, [org]);
  useEffect(() => { load(); }, [load]);
  async function run(fn: string, args: object, ok: string) {
    const { error } = await db.rpc(fn, args);
    setNote(error ? errors[error.message] ?? error.message : ok);
    if (!error) { await load(); await reload(); }
    return !error;
  }
  const where = (m: Member) => ['owner', 'director'].includes(m.role) ? 'All branches' : branches.filter(b => m.campus_ids.includes(b.id)).map(b => b.name).join(', ') || 'No branch';
  const set = (m: Member, newRole: string, campus: string[], ok: string) => run('set_member', { org, target: m.user_id, role_key: newRole, campus_ids: campus, new_status: 'active' }, ok);
  async function invite(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget, v = new FormData(form), branch = v.get('branch');
    if (await run('invite_member', { org, invite_email: v.get('email'), role_key: role, campuses: branch ? [branch] : [] }, 'Invitation saved. No email is sent: ask them to create an account with this email.')) form.reset();
  }
  const branchField = (value?: string) => <label>Branch<select name="branch" defaultValue={value}>{branches.map(b => <option key={b.id} value={b.id}>{b.name}</option>)}</select></label>;

  return <>
    {note && <p className="note" role="status">{note}</p>}
    <section className="panel">{!list ? <p>Loading…</p> : <div className="wide"><table><thead><tr><th>Person</th><th>Role</th><th>Branch</th><th>Status</th><th></th></tr></thead>
      <tbody>{list.map(m => <tr key={m.user_id}><td>{m.full_name ?? 'No name yet'}<br /><small>{m.email}</small></td><td>{label(m.role)}</td><td>{where(m)}</td><td>{m.status}</td>
        <td>{manager && m.role !== 'owner' && m.user_id !== userId && <>
          <button className="link" onClick={() => { setEditing(m); setRole(m.role); setNote(''); }}>{m.status === 'active' ? 'Edit' : 'Edit and enable'}</button>
          {m.status === 'active' ? <button className="link danger" onClick={() => { if (window.confirm(`Remove access for ${m.email}?`)) run('disable_member', { org, target: m.user_id }, 'Access removed.'); }}>Disable</button>
            : (m.campus_ids.length > 0 || m.role === 'director') && <button className="link" onClick={() => set(m, m.role, m.campus_ids, 'Access restored.')}>Enable</button>}</>}</td></tr>)}</tbody></table></div>}</section>
    {editing && <section className="panel" key={editing.user_id}><h2>Edit {editing.full_name ?? editing.email}</h2>
      <form onSubmit={async e => { e.preventDefault(); const branch = new FormData(e.currentTarget).get('branch') as string | null; if (await set(editing, role, branch ? [branch] : [], 'Saved.')) setEditing(undefined); }}>
        <label>Role<select value={role} onChange={e => setRole(e.target.value)}>{roles.map(r => <option key={r} value={r}>{label(r)}</option>)}</select></label>
        {role !== 'director' && branchField(editing.campus_ids[0])}<button>Save changes</button></form>
      {editing.campus_ids.length > 1 && <p>Saving replaces all of this person’s branches with the one selected.</p>}
      <button className="link" onClick={() => setEditing(undefined)}>Cancel</button></section>}
    {manager && <section className="panel"><h2>Invite staff</h2>
      <form onSubmit={invite}><label>Email<input name="email" type="email" required /></label>
        <label>Role<select value={editing ? 'teacher' : role} disabled={!!editing} onChange={e => setRole(e.target.value)}>{roles.map(r => <option key={r} value={r}>{label(r)}</option>)}</select></label>
        {role !== 'director' && !editing && branchField()}<button disabled={!!editing}>Invite</button></form>
    </section>}
    {manager && invites.length > 0 && <section className="panel"><h2>Pending invitations</h2><ul>{invites.map(i => <li key={i.id}><b>{i.email}</b>expires {showDate(i.expires_at)}
      <button className="link danger" onClick={() => { if (window.confirm(`Cancel the invitation for ${i.email}?`)) run('cancel_invitation', { invitation: i.id }, 'Invitation cancelled.'); }}>Cancel invitation</button></li>)}</ul></section>}
  </>;
}
