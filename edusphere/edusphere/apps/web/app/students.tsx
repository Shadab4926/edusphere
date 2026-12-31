'use client';
import { FormEvent, ReactNode, useCallback, useEffect, useState } from 'react';
import { db } from '../lib/supabase';
import { PortalAccess } from './learn';

const messages: [string, string][] = [
  ['student_limit_reached', 'Your plan has no more student places.'],
  ['consent_required', 'For students under 18 (or with no date of birth), enter the guardian’s name and phone and tick consent.'],
  ['subscription_inactive', 'Your trial or subscription has ended.'],
  ['invalid_batch', 'That batch is not available for this student.'],
  ['duplicate key', 'That name already exists.'],
  ['forbidden', 'You do not have permission to do this.'],
];
const say = (m: string) => messages.find(([k]) => m.includes(k))?.[1] ?? m;
async function call(name: string, args: object) {
  const { error } = await db.rpc(name, args);
  if (error) throw new Error(error.message);
}

function Act({ action, run, children }: { action: string; run: (v: (k: string) => string) => Promise<string>; children: ReactNode }) {
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState('');
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget, data = new FormData(form);
    setBusy(true); setNote('');
    try { setNote(await run(k => String(data.get(k) ?? '').trim())); form.reset(); }
    catch (err) { setNote(say((err as Error).message)); }
    finally { setBusy(false); }
  }
  return <form onSubmit={submit}>{children}<button disabled={busy}>{busy ? 'Please wait…' : action}</button>{note && <p className="note" role="status">{note}</p>}</form>;
}

type Named = { id: string; name: string };
type Batch = Named & { campus_id: string; courses: { name: string } };
type Student = {
  id: string; admission_no: string; full_name: string; phone: string | null; status: string; campus_id: string;
  student_guardians: { guardians: { full_name: string; phone: string } }[];
  batch_enrolments: { batches: { name: string } }[];
};
const SIZE = 20;

export function StudentStats({ org }: { org: string }) {
  const [counts, setCounts] = useState<(number | string)[]>(['…', '…']);
  useEffect(() => {
    Promise.all([
      db.from('students').select('id', { count: 'exact', head: true }).eq('organisation_id', org).eq('status', 'active'),
      db.from('batches').select('id', { count: 'exact', head: true }).eq('organisation_id', org),
    ]).then(r => setCounts(r.map(x => x.error ? '!' : x.count ?? 0)));
  }, [org]);
  return <div className="stats">{['Active students', 'Batches'].map((l, i) => <div className="panel" key={l}><span>{l}</span><strong>{counts[i]}</strong></div>)}</div>;
}

export function Academics({ view, org, role, branches }: { view: 'Students' | 'Courses'; org: string; role: string; branches: Named[] }) {
  const canAdmit = role !== 'accountant';
  const canTeach = canAdmit && role !== 'counsellor';
  const [courses, setCourses] = useState<Named[]>([]);
  const [batches, setBatches] = useState<Batch[]>([]);
  const [rows, setRows] = useState<Student[]>();
  const [total, setTotal] = useState(0);
  const [q, setQ] = useState({ search: '', branch: '', sort: 'full_name', page: 0 });
  const [error, setError] = useState('');
  const [campus, setCampus] = useState(branches[0]?.id ?? '');
  const [editing, setEditing] = useState<Student>();

  const load = useCallback(async () => {
    let s = db.from('students')
      .select('id,admission_no,full_name,phone,status,campus_id,student_guardians(guardians(full_name,phone)),batch_enrolments(batches(name))', { count: 'exact' })
      .eq('organisation_id', org).order(q.sort).range(q.page * SIZE, q.page * SIZE + SIZE - 1);
    if (q.branch) s = s.eq('campus_id', q.branch);
    if (q.search) s = s.ilike('full_name', `%${q.search.replace(/[%_\\]/g, '\\$&')}%`);
    const [c, b, st] = await Promise.all([
      db.from('courses').select('id,name').eq('organisation_id', org).order('name'),
      db.from('batches').select('id,name,campus_id,courses(name)').eq('organisation_id', org).order('name'),
      s,
    ]);
    const failed = c.error || b.error || st.error;
    if (failed) return setError(say(failed.message));
    setError(''); setCourses(c.data!); setBatches(b.data as unknown as Batch[]);
    setRows(st.data as unknown as Student[]); setTotal(st.count ?? 0);
  }, [org, q]);
  useEffect(() => { load(); }, [load]);

  const branchName = (id: string) => branches.find(b => b.id === id)?.name ?? 'Archived';
  const act = (name: string, args: object) => call(name, args).then(load).catch(e => window.alert(say(e.message)));
  const branchSelect = <label>Branch<select name="branch" value={campus} onChange={e => setCampus(e.target.value)} required>{branches.map(b => <option key={b.id} value={b.id}>{b.name}</option>)}</select></label>;

  if (error) return <section className="panel"><p role="alert">{error}</p><button onClick={load}>Try again</button></section>;
  if (!rows) return <p>Loading…</p>;

  if (view === 'Courses') return <>
    <section className="panel"><h2>Courses</h2>
      {courses.length === 0 ? <p>No courses yet.</p> : <ul>{courses.map(c => <li key={c.id}>{c.name}</li>)}</ul>}
      {canTeach && <Act action="Add course" run={async v => { await call('add_course', { org, course_name: v('name') }); await load(); return 'Course added.'; }}>
        <label>Course name<input name="name" minLength={2} required /></label></Act>}
    </section>
    <section className="panel"><h2>Batches</h2>
      {batches.length === 0 ? <p>No batches yet.</p> : <ul>{batches.map(b => <li key={b.id}><b>{b.name}</b>{b.courses.name}, {branchName(b.campus_id)}</li>)}</ul>}
      {canTeach && courses.length > 0 && <Act action="Add batch" run={async v => { await call('add_batch', { org, campus, course: v('course'), batch_name: v('name') }); await load(); return 'Batch added.'; }}>
        {branchSelect}
        <label>Course<select name="course">{courses.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}</select></label>
        <label>Batch name<input name="name" minLength={2} required /></label></Act>}
    </section>
  </>;

  return <>
    <section className="panel">
      <div className="filters">
        <input aria-label="Search by name" placeholder="Search by name" value={q.search} onChange={e => setQ({ ...q, search: e.target.value, page: 0 })} />
        <select aria-label="Filter by branch" value={q.branch} onChange={e => setQ({ ...q, branch: e.target.value, page: 0 })}><option value="">All branches</option>{branches.map(b => <option key={b.id} value={b.id}>{b.name}</option>)}</select>
        <select aria-label="Sort by" value={q.sort} onChange={e => setQ({ ...q, sort: e.target.value, page: 0 })}><option value="full_name">Sort by name</option><option value="admission_no">Sort by admission number</option></select>
      </div>
      {rows.length === 0 ? <p>No students found.</p> : <div className="wide"><table>
        <thead><tr><th>No.</th><th>Student</th><th>Branch</th><th>Guardian</th><th>Batches</th><th>Status</th></tr></thead>
        <tbody>{rows.map(s => <tr key={s.id}>
          <td>{s.admission_no}</td><td>{s.full_name}<br />{s.phone}</td><td>{branchName(s.campus_id)}</td>
          <td>{s.student_guardians.map(g => `${g.guardians.full_name}, ${g.guardians.phone}`).join('; ')}</td>
          <td>{s.batch_enrolments.map(e => e.batches.name).join(', ')}
            {canAdmit && s.status === 'active' && <select aria-label={`Add ${s.full_name} to a batch`} value="" onChange={e => act('enrol_student', { student: s.id, batch: e.target.value })}>
              <option value="">Add to batch…</option>{batches.filter(b => b.campus_id === s.campus_id).map(b => <option key={b.id} value={b.id}>{b.name}</option>)}</select>}</td>
          <td>{s.status}{canAdmit && <button className="link" onClick={() => setEditing(s)}>Edit</button>}{canAdmit && <button className="link" onClick={() => {
            const next = s.status === 'active' ? 'inactive' : 'active';
            if (window.confirm(`Mark ${s.full_name} as ${next}?`)) act('set_student_status', { student: s.id, new_status: next });
          }}>{s.status === 'active' ? 'Deactivate' : 'Reactivate'}</button>}</td>
        </tr>)}</tbody></table></div>}
      <div className="filters"><button disabled={q.page === 0} onClick={() => setQ({ ...q, page: q.page - 1 })}>Previous</button>
        <span>{total} students, page {q.page + 1} of {Math.max(1, Math.ceil(total / SIZE))}</span>
        <button disabled={(q.page + 1) * SIZE >= total} onClick={() => setQ({ ...q, page: q.page + 1 })}>Next</button></div>
    </section>
    {editing && <section className="panel" key={editing.id}><h2>Edit {editing.admission_no}</h2>
      <Act action="Save changes" run={async v => {
        await call('update_student', { student: editing.id, new_name: v('name'), new_phone: v('phone'), parent_name: v('parent'), parent_phone: v('parentPhone') });
        await load(); setEditing(undefined);
        return 'Saved.';
      }}>
        <label>Student name<input name="name" defaultValue={editing.full_name} minLength={2} required /></label>
        <label>Student phone<input name="phone" defaultValue={editing.phone ?? ''} /></label>
        <label>Guardian name<input name="parent" defaultValue={editing.student_guardians[0]?.guardians.full_name} /></label>
        <label>Guardian phone, with country code<input name="parentPhone" defaultValue={editing.student_guardians[0]?.guardians.phone} /></label>
      </Act><PortalAccess student={editing.id} /><button className="link" onClick={() => setEditing(undefined)}>Cancel</button>
    </section>}
    {canAdmit && <section className="panel"><h2>New admission</h2>
      <Act action="Admit student" run={async v => {
        const { data, error } = await db.rpc('admit_student', { org, campus, student_name: v('name'), student_phone: v('phone'), dob: v('dob') || null,
          parent_name: v('parent'), parent_phone: v('parentPhone'), consent: v('consent') === 'on', batch: v('batch') || null });
        if (error) throw error;
        await load();
        return `Admitted with number ${data}.`;
      }}>
        {branchSelect}
        <label>Student name<input name="name" minLength={2} required /></label>
        <label>Student phone (optional)<input name="phone" type="tel" pattern="[0-9+ \-]{7,15}" /></label>
        <label>Date of birth<input name="dob" type="date" max={new Date().toISOString().slice(0, 10)} /></label>
        <label>Guardian name<input name="parent" /></label>
        <label>Guardian phone<input name="parentPhone" type="tel" pattern="[0-9+ \-]{7,15}" /></label>
        <label>Batch (optional)<select name="batch" key={campus}><option value="">None</option>{batches.filter(b => b.campus_id === campus).map(b => <option key={b.id} value={b.id}>{b.name}</option>)}</select></label>
        <label className="check"><input name="consent" type="checkbox" />The guardian has consented to the institute keeping these details</label>
      </Act>
    </section>}
  </>;
}
