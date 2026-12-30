-- Rules that must hold for every table and function, including ones added later.
begin;
create extension if not exists pgtap with schema extensions;
select plan(10);

select is_empty(
  $$ select c.relname::text from pg_class c
     where c.relnamespace = 'public'::regnamespace
       and c.relkind in ('r', 'p') and not c.relrowsecurity $$,
  'every table has row level security on');

select is_empty(
  $$ select c.relname::text || ' ' || p.priv from pg_class c
     cross join unnest(array['SELECT','INSERT','UPDATE','DELETE','TRUNCATE']) as p(priv)
     where c.relnamespace = 'public'::regnamespace and c.relkind in ('r', 'p', 'v', 'm')
       and has_table_privilege('anon', c.oid, p.priv) $$,
  'people who are not signed in cannot touch any table');

select is_empty(
  $$ select c.relname::text || ' ' || p.priv from pg_class c
     cross join unnest(array['INSERT','UPDATE','DELETE','TRUNCATE']) as p(priv)
     where c.relnamespace = 'public'::regnamespace and c.relkind in ('r', 'p', 'v', 'm')
       and has_table_privilege('authenticated', c.oid, p.priv) $$,
  'signed-in people cannot write to any table directly');

select ok(
  not has_table_privilege('authenticated', 'public.allowed_signups', 'SELECT'),
  'signed-in people cannot read the approved list');

select is_empty(
  $$ select p.oid::regprocedure::text from pg_proc p
     where p.pronamespace in ('public'::regnamespace, 'private'::regnamespace)
       and has_function_privilege('anon', p.oid, 'EXECUTE') $$,
  'people who are not signed in cannot call any function');

select results_eq(
  $$ select p.proname::text collate "C" from pg_proc p
     where p.pronamespace = 'public'::regnamespace
       and has_function_privilege('authenticated', p.oid, 'EXECUTE') order by 1 $$,
  $$ values ('create_room' collate "C"), ('get_my_account'), ('get_room'),
            ('join_room'), ('leave_room') $$,
  'signed-in people can call only the intended functions');

select ok(
  not has_function_privilege('authenticated', 'private.room_state(uuid)', 'EXECUTE'),
  'room contents cannot be read around the membership check');

select is_empty(
  $$ select p.oid::regprocedure::text from pg_proc p
     where p.pronamespace in ('public'::regnamespace, 'private'::regnamespace)
       and p.prosecdef
       and not coalesce(p.proconfig::text like '%search_path=%', false) $$,
  'every elevated function pins its search path');

select ok(
  has_function_privilege('supabase_auth_admin', 'public.before_user_created(jsonb)', 'EXECUTE'),
  'Supabase Auth can call the signup hook');

select results_eq(
  $$ select cmd::text collate "C" from pg_policies
     where schemaname = 'realtime' and tablename = 'messages'
       and policyname like 'members %' order by 1 $$,
  $$ values ('INSERT' collate "C"), ('SELECT') $$,
  'live channels have a read rule and a presence rule');

select * from finish();
rollback;
