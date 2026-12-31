'use client';
import { FormEvent, useCallback, useEffect, useState } from 'react';
import { db } from '../lib/supabase';
import { currency, money, showDate } from './format';

const inr = money;
const say = (m: string) => m.includes('invalid_amount') ? 'Enter an amount no larger than what is due or refundable.'
  : m.includes('invalid_fee') ? 'Check the fee, discount, instalments and date.' : m.includes('has_payments') ? 'Refund the payments before cancelling.'
  : m.includes('subscription_inactive') ? 'Your trial or subscription has ended.' : m.includes('duplicate key') ? 'That name already exists.'
  : m.includes('forbidden') ? 'You do not have permission to do this.' : m;
type Invoice = { gross: number; discount: number; tax_rate: number; tax: number; id: string; invoice_no: string; full_name: string; admission_no: string; description: string; total: number; paid: number; balance: number; due_date: string; status: string };
type Payment = { id: string; receipt_no: string; amount: number; method: string; reference: string | null; paid_on: string; refunds: { amount: number; reason: string }[] };
const SIZE = 20;
const clean = (s: string) => s.replace(/[%_\\,()]/g, ' ').trim();

export function FeeCards({ org }: { org: string }) {
  const [t, setT] = useState<{ collected: number; outstanding: number; overdue: number }>();
  useEffect(() => { db.rpc('fee_totals', { org }).then(r => setT(r.data?.[0])); }, [org]);
  return <div className="stats">{([['Collected this month', t?.collected], ['Outstanding', t?.outstanding], ['Overdue', t?.overdue]] as const).map(([l, v]) =>
    <div className="panel" key={l}><span>{l}</span><strong>{v === undefined ? '…' : inr(v)}</strong></div>)}</div>;
}

export function Fees({ org, orgName, role }: { org: string; orgName: string; role: string }) {
  const admin = ['owner', 'director', 'accountant'].includes(role);
  const [q, setQ] = useState({ search: '', due: false, page: 0 });
  const [rows, setRows] = useState<Invoice[]>();
  const [total, setTotal] = useState(0);
  const [fees, setFees] = useState<{ id: string; name: string; amount: number }[]>([]);
  const [find, setFind] = useState('');
  const [students, setStudents] = useState<{ id: string; full_name: string; admission_no: string }[]>([]);
  const [open, setOpen] = useState<Invoice>();
  const [payments, setPayments] = useState<Payment[]>([]);
  const [receipt, setReceipt] = useState<Payment>();
  const [request, setRequest] = useState('');
  const [bill, setBill] = useState(false);
  const [taxNo, setTaxNo] = useState('');
  useEffect(() => { db.from('organisations').select('tax_number').eq('id', org).single().then(r => setTaxNo(r.data?.tax_number ?? '')); }, [org]);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [version, setVersion] = useState(0);

  const query = useCallback(() => {
    let s = db.from('invoice_balances').select('*', { count: 'exact' }).eq('organisation_id', org).order('due_date').order('invoice_no');
    if (q.due) s = s.gt('balance', 0);
    if (clean(q.search)) s = s.ilike('full_name', `%${clean(q.search)}%`);
    return s;
  }, [org, q.due, q.search]);
  useEffect(() => {
    query().range(q.page * SIZE, q.page * SIZE + SIZE - 1).then(r => { if (r.error) setNote(say(r.error.message)); setRows(r.data ?? []); setTotal(r.count ?? 0); });
    db.from('fee_structures').select('id,name,amount').eq('organisation_id', org).order('name').then(r => setFees(r.data ?? []));
  }, [query, q.page, org, version]);
  useEffect(() => {
    let s = db.from('students').select('id,full_name,admission_no').eq('organisation_id', org).eq('status', 'active').order('full_name').limit(50);
    if (clean(find)) s = s.ilike('full_name', `%${clean(find)}%`);
    s.then(r => setStudents(r.data ?? []));
  }, [org, find, version]);

  async function show(i: Invoice) {
    setOpen(i); setReceipt(undefined); setBill(false); setRequest(crypto.randomUUID());
    const r = await db.from('payments').select('id,receipt_no,amount,method,reference,paid_on,refunds(amount,reason)').eq('invoice_id', i.id).order('created_at');
    if (r.error) setNote(say(r.error.message));
    setPayments((r.data ?? []) as Payment[]);
  }
  async function run(fn: string, args: object, ok: string) {
    setBusy(true);
    const { error } = await db.rpc(fn, args);
    setNote(error ? say(error.message) : ok);
    if (!error) {
      setVersion(v => v + 1);
      if (open) { const r = await db.from('invoice_balances').select('*').eq('id', open.id).single(); if (r.data) await show(r.data); }
    }
    setBusy(false);
    return !error;
  }
  const submit = (fn: string, ok: string, args: (v: (k: string) => string) => object) => async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const form = e.currentTarget, d = new FormData(form);
    if (await run(fn, args(k => String(d.get(k) ?? '')), ok)) form.reset();
  };
  async function exportCsv() {
    const r = await query().gt('balance', 0).limit(1000);
    if (r.error) return setNote(say(r.error.message));
    const cell = (v: unknown) => { const s = String(v); return `"${(/^[=+\-@]/.test(s) ? "'" + s : s).replace(/"/g, '""')}"`; };
    const csv = [['Invoice', 'Admission no', 'Student', 'Description', 'Due date', 'Total', 'Paid', 'Balance'],
      ...(r.data as Invoice[]).map(i => [i.invoice_no, i.admission_no, i.full_name, i.description, i.due_date, i.total, i.paid, i.balance])].map(l => l.map(cell).join(',')).join('\n');
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob(['\ufeff' + csv], { type: 'text/csv' })); a.download = 'outstanding-fees.csv'; a.click();
  }

  return <>
    {note && <p className="note" role="status">{note}</p>}
    <section className="panel"><h2>Invoices</h2>
      <div className="filters">
        <input aria-label="Search by student" placeholder="Search by student" value={q.search} onChange={e => setQ({ ...q, search: e.target.value, page: 0 })} />
        <label className="check"><input type="checkbox" checked={q.due} onChange={e => setQ({ ...q, due: e.target.checked, page: 0 })} />Only unpaid</label>
        <button onClick={exportCsv}>Download outstanding (CSV)</button>
      </div>
      {!rows ? <p>Loading…</p> : rows.length === 0 ? <p>No invoices found.</p> : <div className="wide"><table><thead><tr><th>Invoice</th><th>Student</th><th>Due</th><th>Total</th><th>Balance</th><th></th></tr></thead>
        <tbody>{rows.map(i => <tr key={i.id}><td>{i.invoice_no}<br />{i.description}</td><td>{i.full_name}<br />{i.admission_no}</td><td>{showDate(i.due_date)}</td><td>{inr(i.total)}</td>
          <td>{i.status === 'cancelled' ? 'Cancelled' : inr(i.balance)}</td><td><button className="link" onClick={() => { setNote(''); show(i); }}>Open</button></td></tr>)}</tbody></table></div>}
      <div className="filters"><button disabled={q.page === 0} onClick={() => setQ({ ...q, page: q.page - 1 })}>Previous</button><span>Page {q.page + 1} of {Math.max(1, Math.ceil(total / SIZE))}</span>
        <button disabled={(q.page + 1) * SIZE >= total} onClick={() => setQ({ ...q, page: q.page + 1 })}>Next</button></div>
    </section>
    {open && <section className="panel"><h2>{open.invoice_no} · {open.full_name}</h2>
      <p>Total {inr(open.total)}, paid {inr(open.paid)}, balance {inr(open.balance)}</p>
      <button onClick={() => { setBill(true); setReceipt(undefined); }}>View invoice</button>
      {bill && <div className="receipt"><h2>{orgName}</h2>{taxNo && <p>Tax registration: {taxNo}</p>}
        <p>Invoice {open.invoice_no}{open.status === 'cancelled' && ' (CANCELLED)'}</p><p>Billed to {open.full_name} ({open.admission_no})</p><p>Due date: {showDate(open.due_date)}</p>
        <table><tbody>{([[open.description, open.gross], ['Discount', 0 - open.discount], [`Tax (${open.tax_rate}%)`, open.tax], ['Total', open.total], ['Paid', open.paid], ['Balance due', open.balance]] as [string, number][])
          .map(([label, value]) => <tr key={label}><td>{label}</td><td>{inr(value)}</td></tr>)}</tbody></table>
        <button className="noprint" onClick={() => window.print()}>Download or print (PDF)</button></div>}
      {open.balance > 0 && <form key={request} onSubmit={submit('record_payment', 'Payment recorded.', v => ({ invoice: open.id, pay: Number(v('amount')), how: v('method'), ref: v('ref'), request }))}>
        <label>Amount received<input name="amount" type="number" step="0.01" min="0.01" max={open.balance} required /></label>
        <label>Method<select name="method">{['cash', ...(currency() === 'INR' ? ['upi'] : []), 'card', 'bank', 'cheque'].map(m => <option key={m}>{m}</option>)}</select></label>
        <label>Reference (optional)<input name="ref" /></label><button disabled={busy}>Record payment</button></form>}
      <ul>{payments.map(p => <li key={p.id}><b>{p.receipt_no}</b>{p.paid_on} · {inr(p.amount)} · {p.method}{p.refunds.map((r, n) => <span key={n}>refunded {inr(r.amount)} ({r.reason})</span>)}
        <button className="link" onClick={() => { setReceipt(p); setBill(false); }}>Receipt</button>
        {admin && <button className="link" onClick={() => {
          const amount = Number(window.prompt('Refund amount')); if (!amount) return;
          const why = window.prompt('Reason for refund')?.trim(); if (why) run('refund_payment', { payment: p.id, back: amount, why }, 'Refund recorded.');
        }}>Refund</button>}</li>)}</ul>
      <div className="filters">{admin && open.status === 'open' && <button className="link" onClick={() => { if (window.confirm('Cancel this invoice?')) run('cancel_invoice', { invoice: open.id }, 'Invoice cancelled.'); }}>Cancel invoice</button>}
        <button className="link" onClick={() => setOpen(undefined)}>Close</button></div>
      {receipt && <div className="receipt"><h2>{orgName}</h2><p>Receipt {receipt.receipt_no}, {receipt.paid_on}</p><p>Received from {open.full_name} ({open.admission_no})</p>
        <p>{inr(receipt.amount)} by {receipt.method}{receipt.reference && `, ref ${receipt.reference}`} towards {open.invoice_no}, {open.description}</p>
        {receipt.refunds.map((r, n) => <p key={n}>Refunded {inr(r.amount)}: {r.reason}</p>)}<button className="noprint" onClick={() => window.print()}>Print receipt</button></div>}
    </section>}
    <section className="panel"><h2>Charge a fee</h2>
      {fees.length === 0 ? <p>Add a fee type first.</p> : <form onSubmit={submit('charge_fee', 'Invoice created.', v => ({ student: v('student'), fee: v('fee'), less: Number(v('less') || 0), parts: Number(v('parts')), first_due: v('due') }))}>
        <label>Find student<input value={find} onChange={e => setFind(e.target.value)} placeholder="Type a name" /></label>
        <label>Student<select name="student" required>{students.map(s => <option key={s.id} value={s.id}>{s.full_name} ({s.admission_no})</option>)}</select></label>
        <label>Fee<select name="fee">{fees.map(f => <option key={f.id} value={f.id}>{f.name}, {inr(f.amount)}</option>)}</select></label>
        {admin && <label>Discount ({currency()})<input name="less" type="number" step="0.01" min="0" /></label>}
        <label>Instalments (monthly)<input name="parts" type="number" min="1" max="12" defaultValue="1" required /></label>
        <label>First due date<input name="due" type="date" required /></label><button disabled={busy || !students.length}>Create invoice</button></form>}
    </section>
    {admin && <section className="panel"><h2>Fee types</h2>
      <ul>{fees.map(f => <li key={f.id}><b>{f.name}</b>{inr(f.amount)}</li>)}</ul>
      <form onSubmit={submit('add_fee', 'Fee type added.', v => ({ org, fee_name: v('name'), fee_amount: Number(v('amount')) }))}>
        <label>Name<input name="name" minLength={2} required /></label><label>Amount ({currency()}, before tax)<input name="amount" type="number" step="0.01" min="0.01" required /></label><button disabled={busy}>Add fee type</button></form>
    </section>}
  </>;
}

export function TaxSettings({ org }: { org: string }) {
  const [t, setT] = useState<{ tax_rate: number; tax_number: string | null }>();
  const [note, setNote] = useState('');
  useEffect(() => { db.from('organisations').select('tax_rate,tax_number').eq('id', org).single().then(r => r.data ? setT(r.data) : setNote(say(r.error.message))); }, [org]);
  return <section className="panel"><h2>Tax on fees</h2><p>Leave at 0 for no tax. Confirm the right treatment with your accountant.</p>
    {t && <form onSubmit={async e => {
      e.preventDefault(); const d = new FormData(e.currentTarget);
      const { error } = await db.rpc('set_tax', { org, rate: Number(d.get('rate')), number: d.get('number') });
      setNote(error ? say(error.message) : 'Saved. New invoices will use this rate.');
    }}><label>Tax rate (%)<input name="rate" type="number" step="0.01" min="0" max="40" defaultValue={t.tax_rate} required /></label>
      <label>Tax registration number (optional)<input name="number" defaultValue={t.tax_number ?? ''} /></label><button>Save tax settings</button></form>}
    {note && <p className="note" role="status">{note}</p>}</section>;
}
