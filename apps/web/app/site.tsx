import type { ReactNode } from 'react';
import Pricing from './pricing';
import './site.css';

const email = 'farooqui.here4u@gmail.com';
const features = [['Students and admissions', 'Profiles, guardians, consent records and batch enrolment.'], ['Attendance', 'Manual or QR card marking, staff attendance, leave and absentee lists.'],
  ['Fees', 'Invoices, instalments, discounts, partial payments, receipts and refunds.'], ['Enquiries', 'Leads, follow-ups, demo classes and conversion to admission.'],
  ['Homework and exams', 'Shared material, submissions and multiple-choice tests with negative marking.'], ['Student and parent access', 'Each login sees only the linked student.'],
  ['Multiple branches', 'Branch staff are limited to their own branch.'], ['Dashboard', 'Collections, attendance and enquiry charts from your own records.']];
const cards = <div className="grid">{features.map(([t, d]) => <article key={t}><h3>{t}</h3><p>{d}</p></article>)}</div>;
const steps = <ol><li>Create your account and confirm your email.</li><li>Name your institute and first branch to start a 14-day trial.</li><li>Add courses, batches and staff.</li><li>Admit students, then record attendance and fees.</li></ol>;
const draft = <p className="draft">Draft for review. This text has not been checked by a lawyer and is not yet final.</p>;

export const pages: Record<string, { title: string; summary: string; body: ReactNode }> = {
  home: { title: 'Run your coaching institute in one place', summary: 'Admissions, attendance, fees, enquiries, exams and parent access for coaching institutes and tuition centres.',
    body: <><p><a className="cta" href="/?signup">Start 14-day free trial</a> <a href="/pricing">See pricing</a></p>{cards}</> },
  features: { title: 'Features', summary: 'What EduSphere does today.', body: cards },
  pricing: { title: 'Pricing', summary: 'Plans based on your active student numbers.', body: <Pricing /> },
  'how-it-works': { title: 'How it works', summary: 'From sign-up to your first admission.', body: steps },
  about: { title: 'About EduSphere', summary: 'Management software for coaching institutes.', body: <p>EduSphere is built for tuition centres and coaching institutes, from a single classroom to several branches, with India as its first market.</p> },
  contact: { title: 'Contact', summary: 'Questions about plans or setup.', body: <p>Email <a href={`mailto:${email}`}>{email}</a>.</p> },
  faq: { title: 'Frequently asked questions', summary: 'Trials, students and data.', body: <>{[['Who counts as a student?', 'An active student enrolled in at least one batch, counted once.'], ['Can I pay online?', 'Not yet. Online subscription payment is still being built.'],
    ['What happens when a trial ends?', 'Your records stay readable, but changes are blocked.'], ['Is there an Android app?', 'Not yet. The website works in phone browsers.']].map(([q, a]) => <details key={q}><summary>{q}</summary><p>{a}</p></details>)}</> },
  terms: { title: 'Terms of Service', summary: 'Terms for using EduSphere.', body: <>{draft}<p>You are responsible for the accuracy of the records you enter, for having permission to store personal details, including parental consent for minors, and for keeping your login secure.</p><p>Do not misuse the service or try to access another institute’s data. The service may change or be interrupted.</p></> },
  privacy: { title: 'Privacy Policy', summary: 'What data EduSphere handles.', body: <>{draft}<p>Institutes enter details of staff, students, guardians and enquirers, with attendance, fee and academic records. These are used to provide the service and are not sold.</p><p>Data is stored with Supabase in Mumbai, India, and the website is hosted by Vercel. Emails are sent through Google’s mail service. To ask for access, correction or deletion, contact your institute or email {email}.</p></> },
  refunds: { title: 'Refund and Cancellation Policy', summary: 'Cancellations and refunds.', body: <>{draft}<p>Online payments are not yet accepted. Refund, cancellation and renewal terms will be published here before any payment is taken.</p></> },
  cookies: { title: 'Cookie Policy', summary: 'Browser storage used by EduSphere.', body: <>{draft}<p>EduSphere keeps your sign-in session in your browser’s local storage. We do not add advertising or tracking cookies.</p></> },
};

export default function Site({ slug }: { slug: string }) {
  const page = pages[slug];
  const nav = [['features', 'Features'], ['pricing', 'Pricing'], ['how-it-works', 'How it works'], ['faq', 'FAQ'], ['contact', 'Contact']].map(([h, l]) => <a key={h} href={`/${h}`} aria-current={h === slug ? 'page' : undefined}>{l}</a>);
  return <div className="site">
    <header><a className="logo" href="/home">EduSphere</a><nav className="wideNav">{nav}<a href="/">Login</a><a className="cta" href="/?signup">Register</a></nav>
      <details className="mobileNav"><summary>Menu</summary><nav>{nav}<a href="/">Login</a><a href="/?signup">Register</a></nav></details></header>
    <div className={slug === 'home' ? 'hero' : 'hero small'}><h1>{page.title}</h1><p>{page.summary}</p></div>
    <main>{page.body}</main>
    <footer>{[['about', 'About'], ['terms', 'Terms'], ['privacy', 'Privacy'], ['refunds', 'Refunds'], ['cookies', 'Cookies']].map(([h, l]) => <a key={h} href={`/${h}`}>{l}</a>)}<span>© 2026 EduSphere</span></footer>
  </div>;
}
