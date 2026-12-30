# EduSphere (status: 29 December 2026)
## Done
- Database Phase 1: applied to the Supabase project `edusphere`, 21 isolation checks passed. Do not run the migration again there.
- Web app: sign-up, sign-in, password reset, institute setup, branches, team list. Production build passes; not yet tested in a browser.
## Run it (GitHub Codespaces or any computer with Node 22)
    cd apps/web
    npm install
    npm run dev
Open port 3000. Use the email address of your Supabase account for testing: Supabase's built-in email only delivers to project team addresses.
If a confirmation or reset link opens "localhost", add your app's address in Supabase > Authentication > URL Configuration.
## Not built yet
Staff invitations (needed to finish Phase 1), students and admissions, attendance, fees, enquiry CRM, homework, exams,
portals, notifications, reports, subscription billing, Android app, AI features.
## Assumptions
Plan limits and the 14-day Growth trial are placeholders.
