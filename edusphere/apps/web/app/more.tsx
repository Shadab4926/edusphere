'use client';
import { FormEvent, useCallback, useEffect, useRef, useState } from 'react';
import jsQR from 'jsqr';
import QRCode from 'qrcode';
import { db } from '../lib/supabase';

export const today = () => new Date(Date.now() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 10);
const say = (m: string) => m.includes('leave_overlap') ? 'You already have leave for some of these dates.'
  : m.includes('subscription_inactive') ? 'Your trial or subscription has ended.'
  : m.includes('forbidden') ? 'You do not have permission to do this.' : m.includes('invalid_date') ? 'You cannot mark a future date.' : m;

function useList<T>(fn: string, args: object) {
  const [list, setList] = useState<T[]>();
  const [error, setError] = useState('');
  const key = JSON.stringify(args);
  const load = useCallback(async () => {
    const r = await db.rpc(fn, JSON.parse(key));
    setError(r.error ? say(r.error.message) : ''); setList(r.data ?? []);
  }, [fn, key]);
  useEffect(() => { load(); }, [load]);
  return { list, error, load };
}

export function Scanner({ students, onScan }: { students: { student_id: string; full_name: string }[]; onScan: (id: string) => void }) {
  const video = useRef<HTMLVideoElement>(null);
  const latest = useRef({ students, onScan });
  latest.current = { students, onScan };
  const [on, setOn] = useState(false);
  const [note, setNote] = useState('');
  useEffect(() => {
    if (!on) return;
    let stream: MediaStream, timer: number, stopped = false, last = '';
    const canvas = document.createElement('canvas');
    navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' } }).then(async s => {
      stream = s;
      if (stopped) return s.getTracks().forEach(t => t.stop());
      const v = video.current!; v.srcObject = s; await v.play();
      timer = window.setInterval(() => {
        if (!v.videoWidth) return;
        canvas.width = v.videoWidth; canvas.height = v.videoHeight;
        const ctx = canvas.getContext('2d')!; ctx.drawImage(v, 0, 0);
        const code = jsQR(ctx.getImageData(0, 0, canvas.width, canvas.height).data, canvas.width, canvas.height)?.data;
        if (!code || code === last) return;
        last = code;
        const found = latest.current.students.find(x => code === `edu:${x.student_id}`);
        if (found) latest.current.onScan(found.student_id);
        setNote(found ? `${found.full_name} marked present. Save when you finish.` : 'This card is not in this batch.');
      }, 300);
    }).catch(() => setNote('Camera unavailable. Allow camera access and try again.'));
    return () => { stopped = true; clearInterval(timer); stream?.getTracks().forEach(t => t.stop()); };
  }, [on]);
  return <div><button type="button" onClick={() => { setNote(''); setOn(!on); }}>{on ? 'Stop scanning' : 'Scan QR cards'}</button>
    {on && <video ref={video} className="camera" muted playsInline />}{note && <p className="note" role="status">{note}</p>}</div>;
}

export function QrCards({ students }: { students: { student_id: string; full_name: string; admission_no: string }[] }) {
  const [cards, setCards] = useState<string[]>();
  const make = async () => setCards(await Promise.all(students.map(s => QRCode.toDataURL(`edu:${s.student_id}`, { width: 180 }))));
  useEffect(() => { setCards(undefined); }, [students]);
  return <section className="panel print"><h2>Student QR cards</h2>
    <div className="filters"><button onClick={make}>Show cards</button>{cards && <button onClick={() => window.print()}>Print</button>}</div>
    <div className="cards">{cards?.map((src, i) => <figure key={students[i].student_id}><img src={src} alt={`QR code for ${students[i].full_name}`} /><figcaption>{students[i].full_name}<br />{students[i].admission_no}</figcaption></figure>)}</div>
  </section>;
}

export function Absentees({ org, day }: { org: string; day: string }) {
  const { list, error } = useList<{ student: string; batch: string; guardian: string | null; phone: string | null; absences: number }>('absentees', { org, on_day: day });
  return <section className="panel"><h2>Absence alerts for {day}</h2>
    {error ? <p role="alert">{error}</p> : !list ? <p>Loading…</p> : list.length === 0 ? <p>No absences recorded.</p> : <ul>{list.map((a, i) => <li key={i}>
      <b>{a.student}</b>{a.batch} · {a.absences} absences in 30 days
      {a.phone && <a target="_blank" rel="noreferrer" href={`https://wa.me/${a.phone.replace(/\D/g, '')}?text=${encodeURIComponent(`Dear ${a.guardian}, ${a.student} was absent from ${a.batch} on ${day}.`)}`}>Message guardian on WhatsApp</a>}
    </li>)}</ul>}
  </section>;
}

export function TodayCard({ org }: { org: string }) {
  const [text, setText] = useState('…');
  useEffect(() => {
    const q = () => db.from('attendance_records').select('status,attendance_sessions!inner(session_date)', { count: 'exact', head: true }).eq('organisation_id', org).eq('attendance_sessions.session_date', today());
    Promise.all([q(), q().in('status', ['present', 'late'])]).then(([all, in_]) =>
      setText(all.error || in_.error ? 'Unavailable' : all.count ? `${in_.count} of ${all.count}` : 'Not marked'));
  }, [org]);
  return <div className="stats"><div className="panel"><span>Present today (all batches)</span><strong>{text}</strong></div></div>;
}

export function Staff({ org, manager }: { org: string; manager: boolean }) {
  const [day, setDay] = useState(today());
  const staff = useList<{ membership_id: string; full_name: string; role: string; status: string | null }>('staff_roster', { org, on_day: day });
  const leaves = useList<{ id: string; full_name: string; from_day: string; to_day: string; reason: string; status: string; can_decide: boolean }>('leave_list', { org });
  const [note, setNote] = useState('');
  async function run(fn: string, args: object, done: () => Promise<void>, ok: string) {
    const { error } = await db.rpc(fn, args);
    setNote(error ? say(error.message) : ok);
    if (!error) await done();
    return !error;
  }
  async function ask(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget, v = new FormData(form);
    if (await run('request_leave', { org, first_day: v.get('from'), last_day: v.get('to'), why: v.get('reason') }, leaves.load, 'Leave requested.')) form.reset();
  }
  return <>
    {note && <p className="note" role="status">{note}</p>}
    {manager && <section className="panel"><h2>Staff attendance</h2>
      <input aria-label="Date" type="date" value={day} max={today()} onChange={e => setDay(e.target.value)} />
      {staff.error && <p role="alert">{staff.error}</p>}
      {!staff.list ? <p>Loading…</p> : staff.list.length === 0 ? <p>No staff to mark.</p> : <ul>{staff.list.map(s => <li key={s.membership_id}><b>{s.full_name}</b>{s.role.replace('_', ' ')}
        <select aria-label={`Attendance for ${s.full_name}`} value={s.status ?? ''} onChange={e => run('mark_staff', { org, member: s.membership_id, on_day: day, new_status: e.target.value }, staff.load, 'Attendance saved.')}>
          <option value="" disabled>Not marked</option>{['present', 'absent', 'late', 'leave'].map(x => <option key={x}>{x}</option>)}</select></li>)}</ul>}
    </section>}
    <section className="panel"><h2>Leave requests</h2>
      {leaves.error && <p role="alert">{leaves.error}</p>}
      {!leaves.list ? <p>Loading…</p> : leaves.list.length === 0 ? <p>No leave requests.</p> : <ul>{leaves.list.map(l => <li key={l.id}><b>{l.full_name}</b>{l.from_day} to {l.to_day} · {l.reason} · {l.status}
        {l.can_decide && [true, false].map(ok => <button className="link" key={String(ok)} onClick={() => { if (window.confirm(`${ok ? 'Approve' : 'Reject'} this leave?`)) run('decide_leave', { leave: l.id, approve: ok }, leaves.load, 'Leave updated.'); }}>{ok ? 'Approve' : 'Reject'}</button>)}</li>)}</ul>}
      <form onSubmit={ask}>
        <label>From<input name="from" type="date" required /></label><label>To<input name="to" type="date" required /></label>
        <label>Reason<input name="reason" minLength={3} maxLength={500} required /></label><button>Request leave</button>
      </form>
    </section>
  </>;
}
