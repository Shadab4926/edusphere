'use client';
import { useState } from 'react';
import { db } from '../lib/supabase';

const countries: [string, string, string][] = [['IN', 'India', 'INR'], ['SA', 'Saudi Arabia', 'SAR'], ['AE', 'United Arab Emirates', 'AED'], ['QA', 'Qatar', 'QAR'], ['US', 'United States', 'USD'], ['GB', 'United Kingdom', 'GBP'],
  ['IE', 'Ireland', 'EUR'], ['CA', 'Canada', 'CAD'], ['AU', 'Australia', 'AUD'], ['SG', 'Singapore', 'SGD'], ['MY', 'Malaysia', 'MYR'], ['PK', 'Pakistan', 'PKR'], ['BD', 'Bangladesh', 'BDT'], ['NP', 'Nepal', 'NPR'], ['LK', 'Sri Lanka', 'LKR'], ['NG', 'Nigeria', 'NGN'], ['ZA', 'South Africa', 'ZAR'], ['EG', 'Egypt', 'EGP']];
const errors: Record<string, string> = { currency_locked: 'Currency cannot change once invoices exist.', invalid_timezone: 'That timezone is not supported.', forbidden: 'Only the owner can change this.', subscription_inactive: 'Your trial or subscription has ended.' };

export function RegionSettings({ org, value }: { org: string; value: { country: string; currency: string; timezone: string } }) {
  const [v, setV] = useState(value);
  const [note, setNote] = useState('');
  const zones: string[] = Intl.supportedValuesOf('timeZone');
  return <section className="panel"><h2>Country, currency and time</h2>
    <form onSubmit={async e => {
      e.preventDefault();
      const { error } = await db.rpc('set_region', { org, new_country: v.country, new_currency: v.currency, new_timezone: v.timezone });
      if (error) return setNote(errors[error.message] ?? error.message);
      window.location.reload();
    }}>
      <label>Country<select value={v.country} onChange={e => setV({ ...v, country: e.target.value, currency: countries.find(c => c[0] === e.target.value)![2] })}>{countries.map(c => <option key={c[0]} value={c[0]}>{c[1]}</option>)}</select></label>
      <label>Fee currency<select value={v.currency} onChange={e => setV({ ...v, currency: e.target.value })}>{[...new Set(countries.map(c => c[2]))].map(c => <option key={c}>{c}</option>)}</select></label>
      <label>Timezone<select value={v.timezone} onChange={e => setV({ ...v, timezone: e.target.value })}>{[...new Set([v.timezone, ...zones])].map(z => <option key={z}>{z}</option>)}</select></label>
      <button>Save regional settings</button>
    </form>{note && <p className="note" role="status">{note}</p>}</section>;
}
