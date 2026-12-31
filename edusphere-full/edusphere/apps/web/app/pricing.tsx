'use client';
import { useEffect, useState } from 'react';
import { db } from '../lib/supabase';

type Plan = { code: string; name: string; monthly_price: number | null; annual_price: number | null; max_students: number | null; max_branches: number | null; max_staff: number | null };
export default function Pricing() {
  const [plans, setPlans] = useState<Plan[]>();
  const [failed, setFailed] = useState(false);
  const [yearly, setYearly] = useState(false);
  useEffect(() => {
    db.from('plans').select('code,name,monthly_price,annual_price,max_students,max_branches,max_staff').order('monthly_price', { nullsFirst: false })
      .then(r => r.error ? setFailed(true) : setPlans(r.data));
  }, []);
  if (failed) return <p role="alert">Prices could not be loaded. Please refresh the page.</p>;
  if (!plans) return <p>Loading prices…</p>;
  return <>
    <div className="toggle">{['Monthly', 'Annual'].map((l, i) => <button key={l} aria-pressed={yearly === !!i} onClick={() => setYearly(!!i)}>{l}</button>)}</div>
    <div className="grid">{plans.map(p => {
      const price = yearly ? p.annual_price : p.monthly_price;
      return <article key={p.code}><h3>{p.name}</h3>
        <p className="price">{price ? <>₹{Number(price).toLocaleString('en-IN')}<small> / {yearly ? 'year' : 'month'}</small></> : 'Custom'}</p>
        <ul><li>{p.max_students ? `Up to ${p.max_students.toLocaleString('en-IN')} active students` : 'Custom student capacity'}</li>
          <li>{p.max_branches ? `${p.max_branches} branch${p.max_branches > 1 ? 'es' : ''}` : 'Custom branches'}</li><li>{p.max_staff ? `${p.max_staff} staff accounts` : 'Custom staff accounts'}</li><li>All core coaching features</li></ul>
        <a className="cta" href={price ? '/?signup' : '/contact'}>{price ? 'Start free trial' : 'Contact us'}</a></article>;
    })}</div>
    <p>Prices are in Indian rupees. Other currencies and online payment are not available yet. The 14-day trial uses Growth plan limits.</p>
  </>;
}
