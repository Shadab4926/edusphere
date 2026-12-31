'use client';
import { FormEvent, useCallback, useEffect, useState } from 'react';
import type { Session } from '@supabase/supabase-js';
import { db, explain } from '../lib/supabase';
import { Admin } from './admin';
import { setRegion } from './format';
import { RegionSettings } from './region';
import { Academics, StudentStats } from './students';
import { Attendance } from './attendance';
import { Charts, Icon, SeatNotice } from './dashboard';
import { Learning, PortalGate } from './learn';
import { CrmCards, Enquiries } from './crm';
import { FeeCards, Fees, TaxSettings } from './fees';
import { Staff, TodayCard } from './more';

const extra: Record<string, string> = {
  already_member: 'That person is already on your team.',
  staff_limit_reached: 'Your plan has no more staff places.',
  invitation_invalid: 'This invitation is no longer valid.',
  last_branch: 'You cannot archive your only branch.',
  branch_has_students: 'Deactivate this branch’s students before archiving it.',
};
const say = (m: string) => extra[m] ?? explain(m);
async function call(name: string, args: object) {
  const { error } = await db.rpc(name, args);
  if (error) throw new Error(error.message);
}

function Invites({ done }: { done: () => Promise<void> }) {
  const [list, setList] = useState<{ id: string; organisation: string; role: string }[]>([]);
  const [note, setNote] = useState('');
  useEffect(() => { db.rpc('my_invitations').then(r => r.error ? setNote(r.error.message) : setList(r.data)); }, []);
  return <>
    {list.map(i => <p className="note" key={i.id}>{i.organisation} invited you as {i.role.replace('_', ' ')}.{' '}
      <button onClick={() => call('accept_invitation', { invitation: i.id }).then(done).catch(e => setNote(say(e.message)))}>Accept</button></p>)}
    {note && <p role="alert">{note}</p>}
  </>;
}

type Field = { name: string; label: string; type?: string; min?: number; value?: string };

function Form({ fields, action, run }: { fields: Field[]; action: string; run: (v: Record<string, string>) => Promise<string | void> }) {
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState('');
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget;
    const values = Object.fromEntries(new FormData(form)) as Record<string, string>;
    setBusy(true); setNote('');
    try { setNote((await run(values)) || ''); form.reset(); }
    catch (err) { setNote(say((err as Error).message)); }
    finally { setBusy(false); }
  }
  return (
    <form onSubmit={submit}>
      {fields.map(f => (
        <label key={f.name}>{f.label}
          <input name={f.name} type={f.type ?? 'text'} minLength={f.min ?? 2} defaultValue={f.value} required />
        </label>
      ))}
      <button disabled={busy}>{busy ? 'Please wait…' : action}</button>
      {note && <p className="note" role="status">{note}</p>}
    </form>
  );
}

const email: Field = { name: 'email', label: 'Email', type: 'email' };
const password: Field = { name: 'password', label: 'Password', type: 'password', min: 8 };

function Auth() {
  const [mode, setMode] = useState<'in' | 'up' | 'forgot'>('in');
  useEffect(() => { if (new URLSearchParams(window.location.search).has('signup')) setMode('up'); }, []);
  const title = { in: 'Sign in', up: 'Create account', forgot: 'Reset password' }[mode];
  const fields = mode === 'up' ? [{ name: 'name', label: 'Your name' }, email, password] : mode === 'in' ? [email, password] : [email];
  return (
    <div className="card">
      <h1>EduSphere</h1><p>{title}</p>
      <Form key={mode} fields={fields} action={title} run={async v => {
        const redirect = window.location.origin;
        const { error } = mode === 'in' ? await db.auth.signInWithPassword({ email: v.email, password: v.password })
          : mode === 'up' ? await db.auth.signUp({ email: v.email, password: v.password, options: { data: { full_name: v.name }, emailRedirectTo: redirect } })
          : await db.auth.resetPasswordForEmail(v.email, { redirectTo: redirect });
        if (error) throw error;
        if (mode === 'forgot') return 'If an account exists for this email, a reset link is on its way. No email? Check the address, or create an account.';
        if (mode === 'up') return 'Check your email to continue.';
      }} />
      <p><a href="/home">About EduSphere, features and pricing</a></p>
      {mode !== 'in' && <button className="link" onClick={() => setMode('in')}>Sign in instead</button>}
      {mode === 'forgot' && <>{' · '}<button className="link" onClick={() => setMode('up')}>Create account</button></>}
      {mode === 'in' && <><button className="link" onClick={() => setMode('up')}>Create account</button>{' · '}
        <button className="link" onClick={() => setMode('forgot')}>Forgot password?</button></>}
    </div>
  );
}

type Data = {
  org: { id: string; name: string; country: string; currency: string; timezone: string } | null;
  branches: { id: string; name: string }[];
  team: { id: string; user_id: string; status: string; roles: { key: string }; profiles: { full_name: string | null } | null }[];
  sub: { status: string; trial_ends_at: string | null; plans: { name: string; max_branches: number | null; max_staff: number | null; monthly_price: number | null } } | null;
  invites: { id: string; email: string; expires_at: string }[];
};

function Dashboard({ userId }: { userId: string }) {
  const [data, setData] = useState<Data>();
  const [view, setView] = useState('Overview');
  const [menu, setMenu] = useState(false);
  const [mini, setMini] = useState(false);
  const [admin, setAdmin] = useState(false);
  useEffect(() => { db.rpc('is_platform_admin').then(r => setAdmin(r.data === true)); }, []);
  const [error, setError] = useState('');
  const load = useCallback(async () => {
    setError('');
    const orgs = await db.from('organisations').select('id,name,country,currency,timezone').order('created_at').limit(1);
    if (orgs.error) return setError(orgs.error.message);
    const org = orgs.data[0] ?? null;
    if (!org) return setData({ org, branches: [], team: [], sub: null, invites: [] });
    setRegion(org);
    const [b, t, s, i] = await Promise.all([
      db.from('campuses').select('id,name').eq('organisation_id', org.id).order('created_at'),
      db.from('memberships').select('id,user_id,status,roles(key),profiles(full_name)').eq('organisation_id', org.id),
      db.from('subscriptions').select('status,trial_ends_at,plans(name,max_branches,max_staff,monthly_price)').eq('organisation_id', org.id).maybeSingle(),
      db.from('invitations').select('id,email,expires_at').eq('organisation_id', org.id).is('accepted_at', null).gt('expires_at', new Date().toISOString()),
    ]);
    const failed = b.error || t.error || s.error || i.error;
    if (failed) return setError(failed.message);
    setData({ org, branches: b.data!, team: t.data as unknown as Data['team'], sub: s.data as unknown as Data['sub'], invites: i.data! });
  }, []);
  useEffect(() => { load(); }, [load]);
  const signOut = <button className="link" onClick={() => db.auth.signOut()}>Sign out</button>;

  if (error) return <div className="card"><p role="alert">{error}</p><button onClick={load}>Try again</button> {signOut}</div>;
  if (!data) return <p className="card">Loading…</p>;
  const { org, branches, team, sub, invites } = data;
  if (!org) return (
    <PortalGate fallback={<div className="card">
      <Invites done={load} />
      <h1>Set up your institute</h1>
      <Form fields={[{ name: 'org', label: 'Institute name' }, { name: 'branch', label: 'First branch name' }]} action="Start 14-day trial" run={async v => {
        const base = v.org.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+/, '').slice(0, 30);
        const { error } = await db.rpc('register_organisation', { org_name: v.org, org_slug: `${base || 'inst'}-${crypto.randomUUID().slice(0, 6)}`, campus_name: v.branch });
        if (error) throw error;
        await load();
      }} />
      {signOut}
    </div>} />
  );
  const me = team.find(m => m.user_id === userId);
  const role = me?.roles.key ?? '';
  const manager = role === 'owner' || role === 'director';
  const full = !!sub?.plans.max_branches && branches.length >= sub.plans.max_branches;
  const act = (name: string, args: object) => call(name, args).then(load).catch(e => window.alert(say(e.message)));
  const staff = team.filter(m => m.status === 'active').length;
  const of = (n: number, max?: number | null) => max ? `${n} of ${max}` : `${n}`;
  const days = sub?.trial_ends_at ? Math.max(0, Math.ceil((Date.parse(sub.trial_ends_at) - Date.now()) / 86400000)) : 0;
  const stats: [string, string | number][] = [['Branches', of(branches.length, sub?.plans.max_branches)],
    ...(manager ? [['Active staff', of(staff, sub?.plans.max_staff)], ['Pending invitations', invites.length]] as [string, string | number][] : []),
    ...(sub?.status === 'trialing' ? [['Trial days left', days] as [string, number]] : [])];
  const office = !['', 'teacher', 'student', 'parent'].includes(role);
  const marker = ['owner', 'director', 'branch_manager', 'administrator', 'teacher'].includes(role);
  const money = ['owner', 'director', 'accountant', 'branch_manager', 'administrator'].includes(role);
  const crm = ['owner', 'director', 'branch_manager', 'administrator', 'counsellor'].includes(role);
  const views = ['Overview', ...(crm ? ['Enquiries'] : []), ...(office ? ['Students', 'Courses'] : []), ...(marker ? ['Attendance', 'Homework & exams'] : []), ...(money ? ['Fees'] : []), 'Staff & leave', 'Branches', 'Team', 'Settings', ...(admin ? ['Super Admin'] : [])];

  return (
    <div className={`shell${mini ? ' mini' : ''}${menu ? ' menu' : ''}`}>
      <aside>
        <div className="brand"><b>E</b><span>EduSphere</span></div><div className="org">{org.name}</div>
        <nav>{views.map(v => <button key={v} title={v} aria-current={view === v ? 'page' : undefined} onClick={() => { setView(v); setMenu(false); }}><Icon name={v} /><span>{v}</span></button>)}</nav>
        <button className="link collapse" onClick={() => setMini(!mini)}>{mini ? '»' : '« Collapse'}</button>
        {signOut}
      </aside>
      {menu && <div className="shade" onClick={() => setMenu(false)} />}
      <main>
        <header>
          <div className="title"><button className="burger" aria-label="Open menu" onClick={() => setMenu(true)}><Icon name="menu" /></button><h1>{view}</h1></div>
          <div className="user"><b>{(me?.profiles?.full_name ?? '?').slice(0, 1).toUpperCase()}</b><span>{me?.profiles?.full_name ?? 'Add your name in Settings'}<small>{role.replace('_', ' ')}</small></span></div>
        </header>
        {view === 'Super Admin' && admin && <Admin />}
        {view === 'Overview' && <>
          <div className="stats">{stats.map(([label, value]) => <div className="panel" key={label}><span>{label}</span><strong>{value}</strong></div>)}</div>
          {office && <StudentStats org={org.id} />}
          {crm && <CrmCards org={org.id} />}
          {office && <TodayCard org={org.id} />}
          {money && <FeeCards org={org.id} />}
          {manager && <SeatNotice org={org.id} />}
          <Charts key={org.id} org={org.id} money={money} office={office} crm={crm} />
          <Invites done={load} />
        </>}
        {view === 'Staff & leave' && <Staff org={org.id} manager={manager || role === 'branch_manager' || role === 'administrator'} />}
        {view === 'Fees' && money && <Fees org={org.id} orgName={org.name} role={role} />}
        {view === 'Enquiries' && crm && <Enquiries org={org.id} branches={branches} />}
        {view === 'Homework & exams' && marker && <Learning org={org.id} />}
        {view === 'Attendance' && marker && <Attendance org={org.id} role={role} />}
        {(view === 'Students' || view === 'Courses') && office && <Academics view={view} org={org.id} role={role} branches={branches} />}
        {view === 'Branches' && <section className="panel">
          <ul>{branches.map(b => <li key={b.id}>{b.name}
          {manager && <>{' '}<button className="link" onClick={() => {
            const name = window.prompt('New name', b.name)?.trim();
            if (name) act('edit_campus', { org: org.id, campus: b.id, new_name: name, archive: false });
          }}>Rename</button>{' '}<button className="link" onClick={() => {
            if (window.confirm(`Archive ${b.name}? Staff assigned only to this branch will lose access to it.`))
              act('edit_campus', { org: org.id, campus: b.id, new_name: null, archive: true });
          }}>Archive</button></>}</li>)}</ul>
          {manager && full && <p className="note">You are using all the branches in your plan.</p>}
          {manager && !full && <Form fields={[{ name: 'name', label: 'New branch name' }]} action="Add branch" run={async v => {
            await call('create_campus', { org: org.id, campus_name: v.name });
            await load();
            return 'Branch added.';
          }} />}
        </section>}
        {view === 'Team' && <>
          <section className="panel"><div className="wide"><table><thead><tr><th>Name</th><th>Role</th><th>Status</th><th></th></tr></thead>
          <tbody>{team.map(m => <tr key={m.id}><td>{m.profiles?.full_name ?? 'Unnamed'}</td><td>{m.roles.key.replace('_', ' ')}</td><td>{m.status}</td><td>{manager && m.roles.key !== 'owner' && m.status === 'active' &&
            <button className="link" onClick={() => window.confirm('Remove this person’s access?') && act('disable_member', { org: org.id, target: m.user_id })}>Disable</button>}</td></tr>)}</tbody></table></div></section>
          {manager && <section className="panel"><h2>Invite staff</h2>
          <form onSubmit={async e => {
            e.preventDefault();
            const form = e.currentTarget, v = new FormData(form);
            try {
              await call('invite_member', { org: org.id, invite_email: v.get('email'), role_key: v.get('role'), campuses: [v.get('branch')] });
              form.reset();
              window.alert('Invitation saved. No email is sent: ask them to create an account at this address with the same email.');
            } catch (err) { window.alert(say((err as Error).message)); }
          }}>
            <label>Email<input name="email" type="email" required /></label>
            <label>Role<select name="role">{['director', 'branch_manager', 'administrator', 'accountant', 'counsellor', 'teacher'].map(r => <option key={r} value={r}>{r.replace('_', ' ')}</option>)}</select></label>
            <label>Branch (directors see all)<select name="branch">{branches.map(b => <option key={b.id} value={b.id}>{b.name}</option>)}</select></label>
            <button>Invite</button>
          </form>
            {invites.length > 0 && <><h2>Pending invitations</h2><ul>{invites.map(i => <li key={i.id}>{i.email}, expires {new Date(i.expires_at).toLocaleDateString('en-IN')}</li>)}</ul></>}
          </section>}
        </>}
        {view === 'Settings' && <>
          <section className="panel"><h2>Your profile</h2>
            <Form key={me?.profiles?.full_name} fields={[{ name: 'name', label: 'Full name', value: me?.profiles?.full_name ?? '' }]} action="Save name" run={async v => {
              const { error } = await db.from('profiles').update({ full_name: v.name.trim() }).eq('id', userId);
              if (error) throw error;
              await load();
              return 'Name saved.';
            }} />
          </section>
          <section className="panel"><h2>Password</h2>
            <Form fields={[{ ...password, label: 'New password' }]} action="Change password" run={async v => {
              const { error } = await db.auth.updateUser({ password: v.password });
              if (error) throw error;
              return 'Password changed.';
            }} />
          </section>
          {role === 'owner' && <section className="panel"><h2>Institute</h2>
            <Form key={org.name} fields={[{ name: 'name', label: 'Institute name', value: org.name }]} action="Save institute name" run={async v => {
              await call('rename_organisation', { org: org.id, new_name: v.name });
              await load();
              return 'Institute name saved.';
            }} />
          </section>}
          {role === 'owner' && <RegionSettings org={org.id} value={org} />}
          {role === 'owner' && <TaxSettings org={org.id} />}
          {sub && <section className="panel"><h2>Subscription</h2>
            <p>{sub.plans.name} plan ({sub.status}){sub.plans.monthly_price && `, ₹${sub.plans.monthly_price.toLocaleString('en-IN')} per month after the trial`}. Online payment is not available yet.</p>
          </section>}
        </>}
      </main>
    </div>
  );
}

export default function Page() {
  const [session, setSession] = useState<Session | null>();
  const [recovery, setRecovery] = useState(false);
  useEffect(() => {
    const { data } = db.auth.onAuthStateChange((event, s) => {
      if (event === 'PASSWORD_RECOVERY') setRecovery(true);
      setSession(s);
    });
    return () => data.subscription.unsubscribe();
  }, []);
  if (session === undefined) return <p className="card">Loading…</p>;
  if (!session) return <Auth />;
  if (recovery) return (
    <div className="card"><h1>Choose a new password</h1>
      <Form fields={[password]} action="Save password" run={async v => {
        const { error } = await db.auth.updateUser({ password: v.password });
        if (error) throw error;
        setRecovery(false);
      }} />
    </div>
  );
  return <Dashboard key={session.user.id} userId={session.user.id} />;
}
