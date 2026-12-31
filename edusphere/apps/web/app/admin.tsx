'use client';
import { FormEvent, useCallback, useEffect, useState } from 'react';
import { db } from '../lib/supabase';

type Institute = { id: string; name: string; owner_email: string; plan: string; status: string; trial_ends_at: string | null; students: number; branches: number; staff: number };
const errors: Record<string, string> = { invalid_date: 'Choose a date after the current trial end, within one year.', not_on_trial: 'This institute is not on a trial.', reason_required: 'Enter a reason.', forbidden: 'You do not have permission to do this.' };
const date = (s: string | null) => s ? new Date(s).toLocaleDateString('en-IN') : '–';

export function Admin() {
  const [rows, setRows] = useState<Institute[]>();
  const [search, setSearch] = useState('');
  const [open, setOpen] = useState<Institute>();
  const [note, setNote] = useState('');
  const load = useCallback(async () => {
    const r = await db.rpc('admin_institutes');
    if (r.error) setNote(errors[r.error.message] ?? r.error.message);
    setRows(r.data ?? []);
  }, []);
  useEffect(() => { load(); }, [load]);
  async function extend(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const v = new FormData(e.currentTarget);
    if (!window.confirm(`Extend the trial for ${open!.name} to ${v.get('end')}?`)) return;
    const { error } = await db.rpc('admin_extend_trial', { org: open!.id, new_end: v.get('end'), reason: v.get('reason') });
    setNote(error ? errors[error.message] ?? error.message : `Trial extended for ${open!.name}.`);
    if (!error) { setOpen(undefined); load(); }
  }
  const shown = rows?.filter(r => `${r.name} ${r.owner_email}`.toLowerCase().includes(search.toLowerCase()));
  return <>
    {note && <p className="note" role="status">{note}</p>}
    <section className="panel"><h2>Institutes</h2>
      <div className="filters"><input aria-label="Search institutes" placeholder="Search name or owner email" value={search} onChange={e => setSearch(e.target.value)} /></div>
      {!shown ? <p>Loading…</p> : shown.length === 0 ? <p>No institutes found.</p> : <div className="wide"><table><thead><tr><th>Institute</th><th>Plan</th><th>Trial ends</th><th>Students</th><th>Branches</th><th>Staff</th><th></th></tr></thead>
        <tbody>{shown.map(r => <tr key={r.id}><td>{r.name}<br />{r.owner_email}</td><td>{r.plan}<br />{r.status}{r.status === 'trialing' && r.trial_ends_at && Date.parse(r.trial_ends_at) < Date.now() && ' (expired)'}</td><td>{date(r.trial_ends_at)}</td><td>{r.students}</td><td>{r.branches}</td><td>{r.staff}</td>
          <td>{r.status === 'trialing' && <button className="link" onClick={() => { setOpen(r); setNote(''); }}>Extend trial</button>}</td></tr>)}</tbody></table></div>}
    </section>
    {open && <section className="panel" key={open.id}><h2>Extend trial: {open.name}</h2><p>Current end: {date(open.trial_ends_at)}</p>
      <form onSubmit={extend}><label>New end date<input name="end" type="date" required /></label><label>Reason (kept in the audit log)<input name="reason" minLength={3} required /></label><button>Extend trial</button></form>
      <button className="link" onClick={() => setOpen(undefined)}>Cancel</button></section>}
  </>;
}
