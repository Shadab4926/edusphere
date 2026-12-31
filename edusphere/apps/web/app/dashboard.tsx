'use client';
import { useEffect, useState } from 'react';
import { db } from '../lib/supabase';
import { today } from './more';

const paths: Record<string, string> = {
  Overview: 'M3 3h8v8H3zM13 3h8v5h-8zM13 10h8v11h-8zM3 13h8v8H3z',
  Enquiries: 'M4 5h16v11H9l-5 4z', Students: 'M2 9l10-5 10 5-10 5zM6 12v5c3 2 9 2 12 0v-5',
  Courses: 'M4 4h7v16H4zM13 4h7v16h-7z', Attendance: 'M4 5h16v16H4zM4 10h16M9 15l2 2 4-4',
  'Homework & exams': 'M6 3h9l4 4v14H6zM9 12h7M9 16h7', Fees: 'M7 5h10M7 9h10M8 5c7 0 7 8 0 8l7 7',
  'Staff & leave': 'M4 7h16v13H4zM9 7V4h6v3M4 12h16', Branches: 'M4 21V4h10v17M14 10h6v11M2 21h20M8 8h2M8 12h2M8 16h2',
  Team: 'M9 11a4 4 0 100-8 4 4 0 000 8zM2 21c0-8 14-8 14 0M17 5a3 3 0 010 6M18 14c3 1 4 3 4 7',
  Settings: 'M4 7h10M18 7h2M4 17h2M10 17h10M16 5v4M8 15v4', menu: 'M4 6h16M4 12h16M4 18h16',
  'Super Admin': 'M12 3l8 3v6c0 5-4 8-8 9-4-1-8-4-8-9V6z',
};
export const Icon = ({ name }: { name: string }) => <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={paths[name]} /></svg>;

type Bar = { label: string; value: number; text: string };
function Chart({ title, load }: { title: string; load: () => Promise<Bar[]> }) {
  const [bars, setBars] = useState<Bar[]>();
  const [failed, setFailed] = useState(false);
  useEffect(() => { load().then(setBars).catch(() => setFailed(true)); }, []);
  const max = Math.max(1, ...(bars ?? []).map(b => b.value));
  return <section className="panel"><h2>{title}</h2>
    {failed ? <p role="alert">Could not load this chart.</p> : !bars ? <p>Loading…</p> : bars.every(b => !b.value) ? <p className="empty">No data yet.</p> :
      <div className="bars">{bars.map(b => <div key={b.label}><small>{b.text}</small><i style={{ height: `${Math.round(140 * b.value / max)}px` }} /><span>{b.label}</span></div>)}</div>}
  </section>;
}

const iso = (d: Date) => new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
async function allRows(table: string, column: string, org: string, from: string) {
  const out: Record<string, string>[] = [];
  for (let page = 0; ; page++) {
    const r = await db.from(table).select(`amount,${column}`).eq('organisation_id', org).gte(column, from).order(column).order('id').range(page * 1000, page * 1000 + 999);
    if (r.error) throw r.error;
    out.push(...(r.data as unknown as Record<string, string>[]));
    if (r.data.length < 1000) return out;
  }
}

export function Charts({ org, money, office, crm }: { org: string; money: boolean; office: boolean; crm: boolean }) {
  const collections = async () => {
    const now = new Date();
    const months = [5, 4, 3, 2, 1, 0].map(n => new Date(now.getFullYear(), now.getMonth() - n, 1));
    const from = iso(months[0]);
    const [paid, back] = await Promise.all([allRows('payments', 'paid_on', org, from), allRows('refunds', 'created_at', org, from)]);
    return months.map(m => {
      const key = iso(m).slice(0, 7);
      const sum = (rows: Record<string, string>[], c: string) => rows.filter(r => r[c].startsWith(key)).reduce((t, r) => t + Number(r.amount), 0);
      const value = sum(paid, 'paid_on') - sum(back, 'created_at');
      return { label: m.toLocaleString('en-IN', { month: 'short' }), value: Math.max(0, value), text: '₹' + Math.round(value).toLocaleString('en-IN') };
    });
  };
  const attendance = () => Promise.all([6, 5, 4, 3, 2, 1, 0].map(async n => {
    const day = iso(new Date(Date.parse(today()) - n * 86400000));
    const q = () => db.from('attendance_records').select('status,attendance_sessions!inner(session_date)', { count: 'exact', head: true }).eq('organisation_id', org).eq('attendance_sessions.session_date', day);
    const [all, here] = await Promise.all([q(), q().in('status', ['present', 'late'])]);
    if (all.error || here.error) throw new Error('load');
    const pct = all.count ? Math.round(100 * (here.count ?? 0) / all.count) : 0;
    return { label: day.slice(8), value: pct, text: all.count ? `${pct}%` : '–' };
  }));
  const pipeline = () => Promise.all(['new', 'contacted', 'demo', 'converted', 'lost'].map(async s => {
    const r = await db.from('enquiries').select('id', { count: 'exact', head: true }).eq('organisation_id', org).eq('status', s);
    if (r.error) throw r.error;
    return { label: s, value: r.count ?? 0, text: String(r.count ?? 0) };
  }));
  return <div className="charts">
    {money && <Chart title="Fee collections, last 6 months" load={collections} />}
    {office && <Chart title="Attendance, last 7 days" load={attendance} />}
    {crm && <Chart title="Enquiry pipeline" load={pipeline} />}
  </div>;
}

export function SeatNotice({ org }: { org: string }) {
  const [u, setU] = useState<{ used: number; seats: number | null; plan: string }>();
  const [plans, setPlans] = useState<{ name: string; monthly_price: number | null; max_students: number | null }[]>([]);
  useEffect(() => {
    db.rpc('seat_usage', { org }).then(r => setU(r.data?.[0]));
    db.from('plans').select('name,monthly_price,max_students').order('max_students', { nullsFirst: false }).then(r => setPlans(r.data ?? []));
  }, [org]);
  if (!u?.seats) return null;
  const pct = Math.floor(100 * u.used / u.seats);
  const bigger = plans.filter(p => !p.max_students || p.max_students > u.seats!);
  return <section className="panel"><h2>Student capacity</h2>
    <p>{u.used} of {u.seats} billable students on the {u.plan} plan ({pct}%)</p>
    <progress value={u.used} max={u.seats} aria-label="Student capacity used" />
    {pct >= 80 && <><p className="note" role="status">{pct >= 100 ? 'Your plan is full. New enrolments are blocked; existing records stay available.' : pct >= 90 ? 'You have used 90% of your student capacity.' : 'You have used 80% of your student capacity.'}</p>
      <ul>{bigger.map(p => <li key={p.name}><b>{p.name}</b>{p.max_students ? `${p.max_students} students, ₹${p.monthly_price?.toLocaleString('en-IN')} a month` : 'Custom capacity and price'}</li>)}</ul>
      <p>Online upgrade is not available yet.</p></>}
  </section>;
}
