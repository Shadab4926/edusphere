'use client';
import { FormEvent, ReactNode, useCallback, useEffect, useState } from 'react';
import { db } from '../lib/supabase';
import { money, setRegion, showDateTime } from './format';

const errors: Record<string, string> = { exam_closed: 'This exam is not open.', already_submitted: 'You have already submitted this exam.', already_graded: 'This work has already been marked.',
  empty_answer: 'Write an answer or add a link.', invalid_marks: 'Marks cannot be above the maximum.', invalid_questions: 'Choose at least one question.', empty_option: 'Fill in all four options.',
  subscription_inactive: 'The institute’s subscription has ended.', forbidden: 'You do not have permission to do this.' };
const say = (m: string) => errors[m] ?? (m.includes('url_check') ? 'Links must start with https://' : m);
async function rpc(fn: string, args?: object) { const r = await db.rpc(fn, args); if (r.error) throw new Error(say(r.error.message)); return r.data; }
const when = showDateTime;

function Act({ label, run, children }: { label: string; run: (v: (k: string) => string, d: FormData) => Promise<unknown>; children: ReactNode }) {
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  return <form onSubmit={async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault(); const form = e.currentTarget, d = new FormData(form); setBusy(true);
    try { await run(k => String(d.get(k) ?? ''), d); setNote('Saved.'); form.reset(); } catch (x) { setNote((x as Error).message); }
    setBusy(false);
  }}>{children}<button disabled={busy}>{label}</button>{note && <p className="note" role="status">{note}</p>}</form>;
}

export function PortalAccess({ student }: { student: string }) {
  const [list, setList] = useState<{ id: string; email: string; kind: string }[]>([]);
  const load = useCallback(() => rpc('portal_access', { student }).then(setList).catch(() => {}), [student]);
  useEffect(() => { load(); }, [load]);
  return <><h2>Student and parent logins</h2><p>They create an account with this email, then see only this student. No invitation email is sent.</p>
    <ul>{list.map(l => <li key={l.id}><b>{l.email}</b>{l.kind}<button className="link" onClick={() => { if (window.confirm(`Remove access for ${l.email}?`)) rpc('revoke_portal', { link: l.id }).then(load); }}>Remove</button></li>)}</ul>
    <Act label="Give access" run={async v => { await rpc('grant_portal', { student, portal_email: v('email'), portal_kind: v('kind') }); await load(); }}>
      <label>Email<input name="email" type="email" required /></label><label>Who is this?<select name="kind"><option>student</option><option>parent</option></select></label></Act></>;
}

type Item = { id: string; title: string; kind: string; due_on: string | null; submitted: number; opens_at: string; closes_at: string };
type Data = { assignments: Item[]; questions: { id: string; body: string }[]; exams: Item[] };
type Sub = { student_id: string; full_name: string; answer: string | null; url: string | null; marks: number | null; feedback: string | null };

export function Learning({ org }: { org: string }) {
  const [batches, setBatches] = useState<{ id: string; name: string; course: string; branch: string; organisation_id: string }[]>();
  const [batch, setBatch] = useState('');
  const [data, setData] = useState<Data>();
  const [subs, setSubs] = useState<{ id: string; rows: Sub[] }>();
  const [results, setResults] = useState<{ title: string; rows: { rank: number; full_name: string; score: number }[] }>();
  const [error, setError] = useState('');
  useEffect(() => { rpc('my_batches').then(r => { const m = r.filter((b: { organisation_id: string }) => b.organisation_id === org); setBatches(m); setBatch(m[0]?.id ?? ''); }).catch(e => setError(e.message)); }, [org]);
  const load = useCallback(async () => { if (batch) await rpc('learning', { batch }).then(setData).catch(e => setError(e.message)); }, [batch]);
  useEffect(() => { setData(undefined); setSubs(undefined); setResults(undefined); load(); }, [load]);
  const openSubs = (id: string) => rpc('submission_list', { assignment: id }).then(rows => setSubs({ id, rows })).catch(e => setError(e.message));

  if (error) return <p role="alert">{error}</p>;
  if (!batches) return <p>Loading…</p>;
  if (!batches.length) return <p>No batches are available to you yet.</p>;
  return <>
    <div className="filters"><select aria-label="Batch" value={batch} onChange={e => setBatch(e.target.value)}>{batches.map(b => <option key={b.id} value={b.id}>{b.branch} · {b.course} · {b.name}</option>)}</select></div>
    {!data ? <p>Loading…</p> : <>
      <section className="panel"><h2>Homework and study material</h2>
        <ul>{data.assignments.map(a => <li key={a.id}><b>{a.title}</b>{a.kind}{a.due_on && `, due ${a.due_on}`}{a.kind === 'homework' && <button className="link" onClick={() => openSubs(a.id)}>{a.submitted} submitted</button>}</li>)}</ul>
        {subs && <>{subs.rows.length === 0 && <p>No submissions yet.</p>}{subs.rows.map(s => <div key={subs.id + s.student_id}><h2>{s.full_name}</h2><p>{s.answer} {s.url && <a href={s.url} target="_blank" rel="noreferrer">Open link</a>}</p>
          <Act label="Save marks" run={async v => { await rpc('grade_submission', { assignment: subs.id, student: s.student_id, score: v('marks') === '' ? null : Number(v('marks')), remark: v('feedback') }); await openSubs(subs.id); }}>
            <label>Marks<input name="marks" type="number" step="0.01" min="0" defaultValue={s.marks ?? ''} required /></label><label>Feedback<input name="feedback" defaultValue={s.feedback ?? ''} /></label></Act></div>)}</>}
        <Act label="Add" run={async v => { await rpc('add_assignment', { batch, item_kind: v('kind'), item_title: v('title'), item_details: v('details'), item_url: v('url'), due: v('due') || null, marks: v('max') ? Number(v('max')) : null }); await load(); }}>
          <label>Type<select name="kind"><option>homework</option><option>material</option></select></label><label>Title<input name="title" minLength={2} required /></label><label>Instructions<input name="details" /></label>
          <label>Link to file (https://, for example Google Drive)<input name="url" type="url" /></label><label>Due date<input name="due" type="date" /></label><label>Maximum marks<input name="max" type="number" min="1" /></label></Act>
      </section>
      <section className="panel"><h2>Question bank ({data.questions.length})</h2>
        <Act label="Add question" run={async v => { await rpc('add_question', { batch, question: v('body'), choices: [0, 1, 2, 3].map(i => v('o' + i)), answer: Number(v('correct')) }); await load(); }}>
          <label>Question<input name="body" minLength={3} required /></label>{[0, 1, 2, 3].map(i => <label key={i}>Option {i + 1}<input name={'o' + i} required /></label>)}
          <label>Correct option<select name="correct">{[0, 1, 2, 3].map(i => <option key={i} value={i}>Option {i + 1}</option>)}</select></label></Act>
      </section>
      <section className="panel"><h2>Online exams</h2>
        <ul>{data.exams.map(x => <li key={x.id}><b>{x.title}</b>{when(x.opens_at)} to {when(x.closes_at)}<button className="link" onClick={() => rpc('exam_results', { exam: x.id }).then(rows => setResults({ title: x.title, rows })).catch(e => setError(e.message))}>Results</button></li>)}</ul>
        {results && <><h2>{results.title}: results</h2>{results.rows.length === 0 ? <p>No submissions yet.</p> : <ul>{results.rows.map((r, i) => <li key={i}><b>#{r.rank} {r.full_name}</b>{r.score}</li>)}</ul>}</>}
        {data.questions.length > 0 && <Act label="Publish exam" run={async (v, d) => { await rpc('add_exam', { batch, exam_title: v('title'), opens: new Date(v('opens')).toISOString(), closes: new Date(v('closes')).toISOString(), mins: Number(v('mins')), right_marks: Number(v('plus')), wrong_marks: Number(v('minus')), question_ids: d.getAll('q') }); await load(); }}>
          <label>Title<input name="title" minLength={2} required /></label><label>Opens<input name="opens" type="datetime-local" required /></label><label>Closes<input name="closes" type="datetime-local" required /></label>
          <label>Duration (minutes)<input name="mins" type="number" min="1" max="300" defaultValue="30" required /></label><label>Marks per correct answer<input name="plus" type="number" step="0.25" min="0.25" defaultValue="4" required /></label>
          <label>Negative marks per wrong answer<input name="minus" type="number" step="0.25" min="0" defaultValue="1" required /></label>
          {data.questions.map(q => <label className="check" key={q.id}><input type="checkbox" name="q" value={q.id} />{q.body}</label>)}</Act>}
      </section>
    </>}
  </>;
}

type Child = { student_id: string; full_name: string; institute: string; kind: string };
type View = {
  attendance: { attended: number; absent: number };
  invoices: { no: string; description: string; due: string; total: number; balance: number }[];
  assignments: { id: string; kind: string; title: string; details: string | null; url: string | null; due: string | null; answer: string | null; marks: number | null; feedback: string | null; sent: string | null }[];
  exams: { id: string; title: string; opens: string; closes: string; minutes: number; done: boolean; score: number | null; rank: number | null }[];
};
type Paper = { exam: string; ends: string; plus: number; minus: number; questions: { id: string; body: string; options: string[] }[] };

export function PortalGate({ fallback }: { fallback: ReactNode }) {
  const [children, setChildren] = useState<Child[]>();
  const [id, setId] = useState('');
  const [data, setData] = useState<View>();
  const [paper, setPaper] = useState<Paper>();
  const [note, setNote] = useState('');
  useEffect(() => { rpc('my_children').then(r => { setChildren(r); setId(r[0]?.student_id ?? ''); }).catch(() => setChildren([])); }, []);
  const load = useCallback(async () => { if (id) await rpc('portal', { student: id }).then(d => { setRegion(d.region); setData(d); }).catch(e => setNote(e.message)); }, [id]);
  useEffect(() => { setData(undefined); setPaper(undefined); load(); }, [load]);
  if (!children) return <p className="card">Loading…</p>;
  if (!children.length) return <>{fallback}</>;
  const me = children.find(c => c.student_id === id)!;
  const student = me.kind === 'student';
  return <main className="portal">
    <header><h1>{me.institute}</h1><button className="link" onClick={() => db.auth.signOut()}>Sign out</button></header>
    <div className="filters"><select aria-label="Student" value={id} onChange={e => setId(e.target.value)}>{children.map(c => <option key={c.student_id} value={c.student_id}>{c.full_name}</option>)}</select></div>
    {note && <p className="note" role="status">{note}</p>}
    {paper ? <section className="panel"><h2>Exam in progress</h2><p>Submit before {when(paper.ends)}. Correct +{paper.plus}, wrong −{paper.minus}. Late answers are not accepted.</p>
      <Act label="Submit exam" run={async (v) => {
        const answers = Object.fromEntries(paper.questions.filter(q => v(q.id) !== '').map(q => [q.id, Number(v(q.id))]));
        const score = await rpc('submit_exam', { student: id, exam: paper.exam, answers }); setPaper(undefined); setNote(`Exam submitted. Your score is ${score}.`); await load();
      }}>{paper.questions.map((q, n) => <fieldset key={q.id}><legend>{n + 1}. {q.body}</legend>{q.options.map((o, i) => <label className="check" key={i}><input type="radio" name={q.id} value={i} />{o}</label>)}</fieldset>)}</Act></section>
    : !data ? <p>Loading…</p> : <>
      <div className="stats"><div className="panel"><span>Classes attended</span><strong>{data.attendance.attended}</strong></div><div className="panel"><span>Absences</span><strong>{data.attendance.absent}</strong></div>
        <div className="panel"><span>Fees due</span><strong>{money(data.invoices.reduce((n, i) => n + Number(i.balance), 0))}</strong></div></div>
      <section className="panel"><h2>Exams and results</h2>{!data.exams.length && <p>No exams yet.</p>}<ul>{data.exams.map(x => <li key={x.id}><b>{x.title}</b>{when(x.opens)} to {when(x.closes)}, {x.minutes} minutes
        {x.done ? <span>Score {x.score}{x.rank && `, rank ${x.rank}`}</span> : student && Date.now() >= Date.parse(x.opens) && Date.now() <= Date.parse(x.closes) &&
          <button className="link" onClick={() => { if (window.confirm('Start now? The timer cannot be paused.')) rpc('start_exam', { student: id, exam: x.id }).then(p => { setNote(''); setPaper({ ...p, exam: x.id }); }).catch(e => setNote(e.message)); }}>Start</button>}</li>)}</ul></section>
      <section className="panel"><h2>Homework and study material</h2>{!data.assignments.length && <p>Nothing has been shared yet.</p>}{data.assignments.map(a => <div key={id + a.id}><h2>{a.title}</h2>
        <p>{a.details} {a.due && `Due ${a.due}.`} {a.url && <a href={a.url} target="_blank" rel="noreferrer">Open material</a>}</p>
        {a.sent && <p>Submitted {when(a.sent)}{a.marks !== null && `. Marks: ${a.marks}`}{a.feedback && `. ${a.feedback}`}</p>}
        {student && a.kind === 'homework' && a.marks === null && <Act label="Submit work" run={async v => { await rpc('submit_work', { student: id, assignment: a.id, reply: v('answer'), link: v('link') }); await load(); }}>
          <label>Your answer<input name="answer" defaultValue={a.answer ?? ''} /></label><label>Link to your file (https://)<input name="link" type="url" /></label></Act>}</div>)}</section>
      <section className="panel"><h2>Fees</h2><ul>{data.invoices.map(i => <li key={i.no}><b>{i.no}</b>{i.description}, due {i.due}. Total {money(i.total)}, balance {money(i.balance)}</li>)}</ul></section>
    </>}
  </main>;
}
