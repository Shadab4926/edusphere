'use client';
import { FormEvent, useCallback, useEffect, useState } from 'react';
import type { Session } from '@supabase/supabase-js';
import { db, explain } from '../lib/supabase';

const extra: Record<string, string> = {
  already_member: 'That person is already on your team.',
  staff_limit_reached: 'Your plan has no more staff places.',
  invitation_invalid: 'This invitation is no longer valid.',
  last_branch: 'You cannot archive your only branch.',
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

type Field = { name: string; label: string; type?: string; min?: number };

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
          <input name={f.name} type={f.type ?? 'text'} minLength={f.min ?? 2} required />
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
      {mode !== 'in' && <button className="link" onClick={() => setMode('in')}>Sign in instead</button>}
      {mode === 'forgot' && <>{' · '}<button className="link" onClick={() => setMode('up')}>Create account</button></>}
      {mode === 'in' && <><button className="link" onClick={() => setMode('up')}>Create account</button>{' · '}
        <button className="link" onClick={() => setMode('forgot')}>Forgot password?</button></>}
    </div>
  );
}

type Data = {
  org: { id: string; name: string } | null;
  branches: { id: string; name: string }[];
  team: { id: string; user_id: string; status: string; roles: { key: string }; profiles: { full_name: string | null } | null }[];
  sub: { status: string; trial_ends_at: string | null; plans: { name: string; max_branches: number | null } } | null;
};

function Dashboard({ userId }: { userId: string }) {
  const [data, setData] = useState<Data>();
  const [error, setError] = useState('');
  const load = useCallback(async () => {
    setError('');
    const orgs = await db.from('organisations').select('id,name').order('created_at').limit(1);
    if (orgs.error) return setError(orgs.error.message);
    const org = orgs.data[0] ?? null;
    if (!org) return setData({ org, branches: [], team: [], sub: null });
    const [b, t, s] = await Promise.all([
      db.from('campuses').select('id,name').eq('organisation_id', org.id).order('created_at'),
      db.from('memberships').select('id,user_id,status,roles(key),profiles(full_name)').eq('organisation_id', org.id),
      db.from('subscriptions').select('status,trial_ends_at,plans(name,max_branches)').eq('organisation_id', org.id).maybeSingle(),
    ]);
    const failed = b.error || t.error || s.error;
    if (failed) return setError(failed.message);
    setData({ org, branches: b.data!, team: t.data as unknown as Data['team'], sub: s.data as unknown as Data['sub'] });
  }, []);
  useEffect(() => { load(); }, [load]);
  const signOut = <button className="link" onClick={() => db.auth.signOut()}>Sign out</button>;

  if (error) return <div className="card"><p role="alert">{error}</p><button onClick={load}>Try again</button> {signOut}</div>;
  if (!data) return <p className="card">Loading…</p>;
  const { org, branches, team, sub } = data;
  if (!org) return (
    <div className="card">
      <Invites done={load} />
      <h1>Set up your institute</h1>
      <Form fields={[{ name: 'org', label: 'Institute name' }, { name: 'branch', label: 'First branch name' }]} action="Start 14-day trial" run={async v => {
        const base = v.org.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+/, '').slice(0, 30);
        const { error } = await db.rpc('register_organisation', { org_name: v.org, org_slug: `${base || 'inst'}-${crypto.randomUUID().slice(0, 6)}`, campus_name: v.branch });
        if (error) throw error;
        await load();
      }} />
      {signOut}
    </div>
  );
  const role = team.find(m => m.user_id === userId)?.roles.key;
  const manager = role === 'owner' || role === 'director';
  const full = !!sub?.plans.max_branches && branches.length >= sub.plans.max_branches;
  const act = (name: string, args: object) => call(name, args).then(load).catch(e => window.alert(say(e.message)));
  return (
    <div className="shell">
      <aside><h2>EduSphere</h2><p>{org.name}</p>{signOut}</aside>
      <main>
        <h1>{org.name}</h1>
        {sub && <p>{sub.plans.name} plan, {sub.status}{sub.status === 'trialing' && sub.trial_ends_at && ` until ${new Date(sub.trial_ends_at).toLocaleDateString('en-IN')}`}</p>}
        <h2>Branches ({branches.length}{sub?.plans.max_branches ? ` of ${sub.plans.max_branches}` : ''})</h2>
        {branches.length === 0 ? <p>No branches to show.</p> : <ul>{branches.map(b => <li key={b.id}>{b.name}
          {manager && <>{' '}<button className="link" onClick={() => {
            const name = window.prompt('New name', b.name)?.trim();
            if (name) act('edit_campus', { org: org.id, campus: b.id, new_name: name, archive: false });
          }}>Rename</button>{' '}<button className="link" onClick={() => {
            if (window.confirm(`Archive ${b.name}? Staff assigned only to this branch will lose access to it.`))
              act('edit_campus', { org: org.id, campus: b.id, new_name: null, archive: true });
          }}>Archive</button></>}</li>)}</ul>}
        {manager && full && <p className="note">You are using all the branches in your plan.</p>}
        {manager && !full && (
          <Form fields={[{ name: 'name', label: 'New branch name' }]} action="Add branch" run={async v => {
            const { error } = await db.rpc('create_campus', { org: org.id, campus_name: v.name });
            if (error) throw error;
            await load();
            return 'Branch added.';
          }} />
        )}
        <h2>Team</h2>
        <div className="wide"><table><thead><tr><th>Name</th><th>Role</th><th>Status</th><th></th></tr></thead>
          <tbody>{team.map(m => <tr key={m.id}><td>{m.profiles?.full_name ?? 'Unnamed'}</td><td>{m.roles.key.replace('_', ' ')}</td><td>{m.status}</td><td>{manager && m.roles.key !== 'owner' && m.status === 'active' &&
            <button className="link" onClick={() => window.confirm('Remove this person’s access?') && act('disable_member', { org: org.id, target: m.user_id })}>Disable</button>}</td></tr>)}</tbody></table></div>
        {manager && <><h2>Invite staff</h2>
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
          </form></>}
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
