'use client';
import { FormEvent, useCallback, useEffect, useState } from 'react';
import { db } from '../lib/supabase';
import { today } from './more';

const say = (m: string) => m.includes('duplicate_enquiry') ? 'An open enquiry already exists for this name and phone.'
  : m.includes('demo_time_required') ? 'Choose the demo date and time.' : m.includes('consent_required') ? 'Under 18 or no date of birth: enter the guardian details and tick consent.'
  : m.includes('student_limit_reached') ? 'Your plan has no more student places.' : m.includes('subscription_inactive') ? 'Your trial or subscription has ended.'
  : m.includes('forbidden') ? 'You do not have permission to do this.' : m;
type Named = { id: string; name: string };
type Lead = { id: string; full_name: string; phone: string; source: string; status: string; campus_id: string; next_follow_up: string | null; demo_at: string | null; courses: { name: string } | null };
const statuses = ['new', 'contacted', 'demo', 'converted', 'lost'];
const SIZE = 20;

export function CrmCards({ org }: { org: string }) {
  const [c, setC] = useState<(number | string)[]>(['…', '…', '…']);
  useEffect(() => {
    const q = () => db.from('enquiries').select('id', { count: 'exact', head: true }).eq('organisation_id', org);
    Promise.all([q().not('status', 'in', '(converted,lost)'), q().lte('next_follow_up', today()), q().gte('converted_at', today().slice(0, 8) + '01')])
      .then(r => setC(r.map(x => x.error ? '!' : x.count ?? 0)));
  }, [org]);
  return <div className="stats">{['Open enquiries', 'Follow-ups due', 'Enquiry admissions this month'].map((l, i) => <div className="panel" key={l}><span>{l}</span><strong>{c[i]}</strong></div>)}</div>;
}

export function Enquiries({ org, branches }: { org: string; branches: Named[] }) {
  const [q, setQ] = useState({ search: '', status: '', page: 0 });
  const [rows, setRows] = useState<Lead[]>();
  const [total, setTotal] = useState(0);
  const [counts, setCounts] = useState<number[]>([]);
  const [courses, setCourses] = useState<Named[]>([]);
  const [open, setOpen] = useState<Lead>();
  const [notes, setNotes] = useState<{ id: string; note: string; created_at: string }[]>([]);
  const [batches, setBatches] = useState<Named[]>([]);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    let s = db.from('enquiries').select('id,full_name,phone,source,status,campus_id,next_follow_up,demo_at,courses(name)', { count: 'exact' })
      .eq('organisation_id', org).order('next_follow_up', { nullsFirst: false }).order('created_at', { ascending: false }).range(q.page * SIZE, q.page * SIZE + SIZE - 1);
    if (q.status) s = s.eq('status', q.status);
    const term = q.search.replace(/[%_\\]/g, ' ').trim();
    if (term) s = s.ilike('full_name', `%${term}%`);
    const [r, c, ...n] = await Promise.all([s, db.from('courses').select('id,name').eq('organisation_id', org).order('name'),
      ...statuses.map(x => db.from('enquiries').select('id', { count: 'exact', head: true }).eq('organisation_id', org).eq('status', x))]);
    if (r.error) setNote(say(r.error.message));
    setRows((r.data ?? []) as unknown as Lead[]); setTotal(r.count ?? 0); setCourses(c.data ?? []); setCounts(n.map(x => x.count ?? 0));
  }, [org, q]);
  useEffect(() => { load(); }, [load]);

  async function show(l: Lead) {
    setOpen(l); setNote('');
    const [f, b] = await Promise.all([db.from('followups').select('id,note,created_at').eq('enquiry_id', l.id).order('created_at', { ascending: false }),
      db.from('batches').select('id,name').eq('campus_id', l.campus_id).order('name')]);
    setNotes(f.data ?? []); setBatches(b.data ?? []);
  }
  const submit = (fn: string, args: (v: (k: string) => string) => object, ok: (data: string) => string, close = false) => async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const form = e.currentTarget, d = new FormData(form);
    setBusy(true);
    const { data, error } = await db.rpc(fn, args(k => String(d.get(k) ?? '')));
    setBusy(false);
    setNote(error ? say(error.message) : ok(data));
    if (error) return;
    form.reset(); await load();
    if (close) setOpen(undefined); else if (open) show(open);
  };

  return <>
    {note && <p className="note" role="status">{note}</p>}
    <div className="stats">{statuses.map((s, i) => <div className="panel" key={s}><span>{s}</span><strong>{counts[i] ?? '…'}</strong></div>)}</div>
    <section className="panel">
      <div className="filters"><input aria-label="Search by name" placeholder="Search by name" value={q.search} onChange={e => setQ({ ...q, search: e.target.value, page: 0 })} />
        <select aria-label="Filter by status" value={q.status} onChange={e => setQ({ ...q, status: e.target.value, page: 0 })}><option value="">All statuses</option>{statuses.map(s => <option key={s}>{s}</option>)}</select></div>
      {!rows ? <p>Loading…</p> : rows.length === 0 ? <p>No enquiries found.</p> : <div className="wide"><table><thead><tr><th>Name</th><th>Course</th><th>Status</th><th>Follow up</th><th></th></tr></thead>
        <tbody>{rows.map(l => <tr key={l.id}><td>{l.full_name}<br />{l.phone}</td><td>{l.courses?.name}<br />{l.source}</td><td>{l.status}{l.demo_at && <><br />Demo {new Date(l.demo_at).toLocaleString('en-IN')}</>}</td>
          <td>{l.next_follow_up}</td><td><button className="link" onClick={() => show(l)}>Open</button></td></tr>)}</tbody></table></div>}
      <div className="filters"><button disabled={q.page === 0} onClick={() => setQ({ ...q, page: q.page - 1 })}>Previous</button><span>Page {q.page + 1} of {Math.max(1, Math.ceil(total / SIZE))}</span>
        <button disabled={(q.page + 1) * SIZE >= total} onClick={() => setQ({ ...q, page: q.page + 1 })}>Next</button></div>
    </section>
    {open && <section className="panel" key={open.id}><h2>{open.full_name}</h2>
      <ul>{notes.map(n => <li key={n.id}><b>{new Date(n.created_at).toLocaleDateString('en-IN')}</b>{n.note}</li>)}</ul>
      {open.status !== 'converted' && <>
        <form onSubmit={submit('log_followup', v => ({ enquiry: open.id, remark: v('remark'), new_status: v('status'), follow_on: v('next') || null, demo: v('demo') ? new Date(v('demo')).toISOString() : null }), () => 'Follow-up saved.', true)}>
          <label>Follow-up note<input name="remark" minLength={2} required /></label>
          <label>Status<select name="status" defaultValue={open.status === 'lost' ? 'contacted' : open.status}>{statuses.filter(s => s !== 'converted').map(s => <option key={s}>{s}</option>)}</select></label>
          <label>Next follow-up<input name="next" type="date" min={today()} /></label><label>Demo class (if any)<input name="demo" type="datetime-local" /></label><button disabled={busy}>Save follow-up</button></form>
        <h2>Convert to admission</h2>
        <form onSubmit={submit('convert_enquiry', v => ({ enquiry: open.id, dob: v('dob') || null, parent_name: v('parent'), parent_phone: v('parentPhone'), consent: v('consent') === 'on', batch: v('batch') || null }), num => `Admitted with number ${num}.`, true)}>
          <label>Date of birth<input name="dob" type="date" max={today()} /></label><label>Guardian name<input name="parent" /></label><label>Guardian phone, with country code<input name="parentPhone" /></label>
          <label>Batch (optional)<select name="batch"><option value="">None</option>{batches.map(b => <option key={b.id} value={b.id}>{b.name}</option>)}</select></label>
          <label className="check"><input name="consent" type="checkbox" />The guardian has consented to the institute keeping these details</label><button disabled={busy}>Admit student</button></form>
      </>}
      <button className="link" onClick={() => setOpen(undefined)}>Close</button>
    </section>}
    <section className="panel"><h2>New enquiry</h2>
      <form onSubmit={submit('add_enquiry', v => ({ org, campus: v('branch'), course: v('course') || null, lead_name: v('name'), lead_phone: v('phone'), lead_source: v('source'), follow_on: v('next') || null }), () => 'Enquiry added.')}>
        <label>Branch<select name="branch">{branches.map(b => <option key={b.id} value={b.id}>{b.name}</option>)}</select></label>
        <label>Name<input name="name" minLength={2} required /></label><label>Phone<input name="phone" type="tel" minLength={7} maxLength={20} required /></label>
        <label>Course<select name="course"><option value="">Not decided</option>{courses.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}</select></label>
        <label>Source<select name="source">{['walk-in', 'phone', 'website', 'referral', 'social', 'other'].map(s => <option key={s}>{s}</option>)}</select></label>
        <label>Follow up on<input name="next" type="date" defaultValue={today()} /></label><button disabled={busy}>Add enquiry</button></form>
    </section>
  </>;
}
