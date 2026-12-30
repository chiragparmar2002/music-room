-- Only approved Google accounts get in, and losing approval locks people out.
begin;
create extension if not exists pgtap with schema extensions;
select plan(22);

create function pg_temp.hook(p_email text, p_provider text default 'google')
returns text language sql as $$
  select coalesce(public.before_user_created(jsonb_build_object('user', jsonb_build_object(
    'email', p_email, 'app_metadata', jsonb_build_object('provider', p_provider)
  ))) -> 'error' ->> 'message', 'allowed');
$$;

create function pg_temp.add_user(p_id uuid, p_email text, p_provider text default 'google')
returns void language sql as $$
  insert into auth.users (id, email, email_confirmed_at, raw_app_meta_data, raw_user_meta_data)
  values (p_id, p_email, now(), jsonb_build_object('provider', p_provider),
    jsonb_build_object('full_name', '  Asha Rao ', 'avatar_url',
      'https://lh3.googleusercontent.com/a/asha'));
$$;

create function pg_temp.sign_in(p_id uuid) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims',
    json_build_object('sub', p_id, 'role', 'authenticated')::text, true);
  perform set_config('role', 'authenticated', true);
end; $$;

-- The approved list
insert into public.allowed_signups (entry) values (' @Company.com '), ('Friend@Gmail.com');
select set_eq('select entry from public.allowed_signups',
  array['company.com', 'friend@gmail.com'], 'entries are tidied up when added');
select throws_ok($$ insert into public.allowed_signups (entry) values ('gmail.com') $$,
  '23514', null, 'a public email domain cannot be approved');
select throws_ok($$ insert into public.allowed_signups (entry) values ('not an entry') $$,
  '23514', null, 'nonsense entries are refused');

-- The signup hook
select is(pg_temp.hook('asha@company.com'), 'allowed', 'company address is allowed');
select is(pg_temp.hook('ASHA@Company.Com'), 'allowed', 'capital letters do not matter');
select is(pg_temp.hook('friend@gmail.com'), 'allowed', 'single approved address is allowed');
select is(pg_temp.hook('other@gmail.com'), 'not_approved', 'other addresses are refused');
select is(pg_temp.hook('asha@evil-company.com'), 'not_approved', 'similar domain is refused');
select is(pg_temp.hook('asha@sub.company.com'), 'not_approved', 'subdomain is refused');
select is(pg_temp.hook('asha@company.com@evil.com'), 'not_approved', 'two @ signs are refused');
select is(pg_temp.hook('company.com'), 'not_approved', 'a bare domain is not an address');
select is(pg_temp.hook(null), 'not_approved', 'a missing address is refused');
select is(pg_temp.hook('asha@company.com', 'email'), 'google_only', 'password signup is refused');

-- The same rule without the hook
select throws_ok(
  $$ select pg_temp.add_user('00000000-0000-4000-8000-000000000009', 'other@gmail.com') $$,
  '42501', 'not_approved', 'the database refuses unapproved accounts on its own');
select throws_ok(
  $$ select pg_temp.add_user('00000000-0000-4000-8000-000000000009', 'x@company.com', 'email') $$,
  '42501', 'google_only', 'the database refuses password accounts on its own');

-- Profiles
select lives_ok(
  $$ select pg_temp.add_user('00000000-0000-4000-8000-000000000001', 'asha@company.com') $$,
  'an approved account is created');
select results_eq(
  $$ select display_name, avatar_url from public.profiles
     where id = '00000000-0000-4000-8000-000000000001' $$,
  $$ values ('Asha Rao', 'https://lh3.googleusercontent.com/a/asha') $$,
  'the profile is copied from Google');
update auth.users set raw_user_meta_data =
  '{"full_name": "Asha R", "avatar_url": "https://tracker.example/x.png"}'
where id = '00000000-0000-4000-8000-000000000001';
select results_eq(
  $$ select display_name, avatar_url from public.profiles
     where id = '00000000-0000-4000-8000-000000000001' $$,
  $$ values ('Asha R', null::text) $$,
  'name changes are followed, and photos from other sites are dropped');

-- Losing access
select pg_temp.sign_in('00000000-0000-4000-8000-000000000001');
select is(public.get_my_account() ->> 'approved', 'true', 'an approved person gets in');
reset role;
update auth.users set banned_until = now() + interval '1 day'
where id = '00000000-0000-4000-8000-000000000001';
select pg_temp.sign_in('00000000-0000-4000-8000-000000000001');
select is(public.get_my_account() ->> 'approved', 'false', 'a banned person is locked out');
reset role;
update auth.users set banned_until = null;
delete from public.allowed_signups where entry = 'company.com';
select pg_temp.sign_in('00000000-0000-4000-8000-000000000001');
select is(public.get_my_account() ->> 'approved', 'false', 'a removed person is locked out');
select throws_ok($$ select public.create_room('Nope') $$,
  '42501', 'not_approved', 'a removed person cannot change anything');
reset role;

select * from finish();
rollback;
