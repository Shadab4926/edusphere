'use client';
import { useCallback, useEffect, useState } from 'react';
import { db } from '../lib/supabase';
import { Absentees, QrCards, Scanner } from './more';

type Batch = { id: string; organisation_id: string; name: string; course: string; branch: string };
type Row = { student_id: string; admission_no: string; full_name: string; status: string | null };
type Summary = { full_name: string; attended: number; absent: number; on_leave: number };
type Teacher = { membership_id: string; full_name: string; assigned: boolean };
const today = () => new Date(Date.now() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 10);
const say = (m: string) => m.includes('subscription_inactive') ? 'Your trial or subscription has ended.'
  : m.includes('forbidden') ? 'You do not have permission to do this.' : m.includes('invalid_date') ? 'You cannot mark a future date.' : m;

export function Attendance({ org, role }: { org: string; role: string }) {
  const canAssign = ['owner', 'director', 'branch_manager', 'administrator'].includes(role);
  const [batches, setBatches] = useState<Batch[]>();
  const [batch, setBatch] = useState('');
  const [day, setDay] = useState(today());
  const [rows, setRows] = useState<Row[]>();
  const [marks, setMarks] = useState<Record<string, string>>({});
  const [report, setReport] = useState<Summary[]>([]);
  const [teachers, setTeachers] = useState<Teacher[]>([]);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    db.rpc('my_batches').then(r => {
      if (r.error) return setNote(say(r.error.message));
      const mine = (r.data as Batch[]).filter(b => b.organisation_id === org);
      setBatches(mine); setBatch(mine[0]?.id ?? '');
    });
  }, [org]);

  const load = useCallback(async () => {
    if (!batch || !day) return;
    setRows(undefined);
    const [r, s, t] = await Promise.all([
      db.rpc('roster', { batch, day }),
      db.rpc('attendance_report', { batch, from_day: day.slice(0, 8) + '01', to_day: day }),
      canAssign ? db.rpc('batch_teacher_options', { batch }) : Promise.resolve({ data: [], error: null }),
    ]);
    const failed = r.error || s.error || t.error;
    if (failed) return setNote(say(failed.message));
    const list = r.data as Row[];
    setRows(list); setReport(s.data as Summary[]); setTeachers(t.data as Teacher[]);
    setMarks(Object.fromEntries(list.filter(x => x.status).map(x => [x.student_id, x.status!])));
  }, [batch, day, canAssign]);
  useEffect(() => { setNote(''); load(); }, [load]);

  async function save() {
    setBusy(true);
    const { error } = await db.rpc('mark_attendance', { batch, day, marks });
    if (!error) await load();
    setNote(error ? say(error.message) : 'Attendance saved.');
    setBusy(false);
  }
  async function assign(t: Teacher) {
    const { error } = await db.rpc('assign_teacher', { batch, teacher: t.membership_id, assigned: !t.assigned });
    if (error) return setNote(say(error.message));
    load();
  }

  if (!batches) return <p>{note || 'Loading…'}</p>;
  if (batches.length === 0) return <section className="panel"><p>{role === 'teacher' ? 'No batches are assigned to you yet.' : 'Add a batch under Courses first.'}</p></section>;

  return <>
    <section className="panel">
      <div className="filters">
        <select aria-label="Batch" value={batch} onChange={e => setBatch(e.target.value)}>{batches.map(b => <option key={b.id} value={b.id}>{b.branch} · {b.course} · {b.name}</option>)}</select>
        <input aria-label="Date" type="date" value={day} max={today()} onChange={e => setDay(e.target.value)} />
        {!!rows?.length && <button className="link" onClick={() => setMarks(Object.fromEntries(rows.map(r => [r.student_id, 'present'])))}>Mark all present</button>}
      </div>
      {!!rows?.length && <Scanner students={rows} onScan={id => setMarks(m => ({ ...m, [id]: 'present' }))} />}
      {!rows ? <p>Loading…</p> : rows.length === 0 ? <p>No students are enrolled in this batch.</p> : <>
        <div className="wide"><table><thead><tr><th>No.</th><th>Student</th><th>Attendance</th></tr></thead>
          <tbody>{rows.map(r => <tr key={r.student_id}><td>{r.admission_no}</td><td>{r.full_name}</td>
            <td><select aria-label={`Attendance for ${r.full_name}`} value={marks[r.student_id] ?? ''} onChange={e => setMarks({ ...marks, [r.student_id]: e.target.value })}>
              <option value="" disabled>Not marked</option>{['present', 'absent', 'late', 'leave'].map(s => <option key={s} value={s}>{s}</option>)}</select></td></tr>)}</tbody></table></div>
        <div className="filters"><button disabled={busy || rows.some(r => !marks[r.student_id])} onClick={save}>{busy ? 'Saving…' : 'Save attendance'}</button>
          <span>{Object.keys(marks).length} of {rows.length} marked</span></div>
      </>}
      {note && <p className="note" role="status">{note}</p>}
    </section>
    {role !== 'teacher' && rows && <Absentees key={rows.map(r => r.status).join()} org={org} day={day} />}
    {!!rows?.length && <QrCards students={rows} />}
    {report.length > 0 && <section className="panel"><h2>This month, up to the selected date</h2>
      <div className="wide"><table><thead><tr><th>Student</th><th>Present or late</th><th>Absent</th><th>Leave</th><th>Attendance</th></tr></thead>
        <tbody>{report.map((s, i) => <tr key={i}><td>{s.full_name}</td><td>{s.attended}</td><td>{s.absent}</td><td>{s.on_leave}</td>
          <td>{s.attended + s.absent ? `${Math.round(100 * s.attended / (s.attended + s.absent))}%` : '–'}</td></tr>)}</tbody></table></div></section>}
    {canAssign && <section className="panel"><h2>Teachers for this batch</h2>
      {teachers.length === 0 ? <p>No teachers in this branch yet. Invite one under Team.</p> : teachers.map(t =>
        <label className="check" key={t.membership_id}><input type="checkbox" checked={t.assigned} onChange={() => assign(t)} />{t.full_name}</label>)}
    </section>}
  </>;
}
