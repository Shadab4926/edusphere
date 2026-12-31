# EduSphere
Multi-tenant coaching institute management: Next.js web app (apps/web) and Supabase database (supabase/).
## Database
- supabase/migrations: applied in order to the Supabase project. Do not re-run them there.
- After 0011, grant yourself platform administration (replace the address):
      insert into public.platform_admins (user_id) select id from auth.users where email='you@example.com';
- supabase/tests: 0001_isolation.sql ends with an error on purpose to roll back; success reads TESTS_PASSED 21.
  local_auth_stub.sql is only for replaying migrations on a plain local PostgreSQL. Never run it on Supabase.
- Tests for migrations 0002-0011 were run but are not saved here yet.
## Run the web app
    cd apps/web && npm install && npm run dev
## Not built
Online subscription payments, public website, country/currency/timezone settings, Android app, AI features.
