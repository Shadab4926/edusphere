-- Minimal stand-in for Supabase's auth schema, for local replay only.
create role anon; create role authenticated;
create schema auth;
create table auth.users (id uuid primary key, email text, email_confirmed_at timestamptz, raw_user_meta_data jsonb);
create function auth.uid() returns uuid language sql stable as $$ select (nullif(current_setting('request.jwt.claims',true),'')::jsonb->>'sub')::uuid $$ ;
grant usage on schema public, auth to anon, authenticated;
