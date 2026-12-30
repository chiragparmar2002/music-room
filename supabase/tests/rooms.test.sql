-- Creating, joining and leaving rooms, and who can read what.
-- Asha creates a room, Ben joins it, Chen stays outside.
begin;
create extension if not exists pgtap with schema extensions;
select plan(32);

insert into public.allowed_signups (entry) values ('company.com');
insert into auth.users (id, email, email_confirmed_at, raw_app_meta_data, raw_user_meta_data)
select id::uuid, email, now(), '{"provider": "google"}', jsonb_build_object('full_name', name)
from (values
  ('00000000-0000-4000-8000-00000000000a', 'asha@company.com', 'Asha'),
  ('00000000-0000-4000-8000-00000000000b', 'ben@company.com', 'Ben'),
  ('00000000-0000-4000-8000-00000000000c', 'chen@company.com', 'Chen')
) as people(id, email, name);

create function pg_temp.sign_in(p_letter text) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', json_build_object(
    'sub', '00000000-0000-4000-8000-00000000000' || p_letter, 'role', 'authenticated')::text, true);
  perform set_config('role', 'authenticated', true);
end; $$;

-- Asha creates a room
select pg_temp.sign_in('a');
select set_config('test.room', public.create_room('  Design   team ')::text, true) is not null as created;
select is(current_setting('test.room')::jsonb ->> 'name', 'Design team', 'room name is tidied up');
select matches(current_setting('test.room')::jsonb ->> 'invite_code',
  '^[A-HJ-NP-Z2-9]{8}$', 'invite code has no look-alike characters');
select is(jsonb_array_length(current_setting('test.room')::jsonb -> 'members'), 1,
  'the creator is a member');
select throws_ok($$ select public.create_room('   ') $$, '22023', 'invalid_room_name',
  'an empty name is refused');
select throws_ok($$ select public.create_room(repeat('x', 61)) $$, '22023', 'invalid_room_name',
  'a name over 60 characters is refused');
select set_config('test.id', current_setting('test.room')::jsonb ->> 'id', true) is not null as saved;
reset role;

-- Ben is outside
select pg_temp.sign_in('b');
select is(jsonb_array_length(public.get_my_account() -> 'rooms'), 0, 'an outsider has no rooms listed');
select is_empty('select 1 from public.rooms', 'an outsider cannot read the room');
select is_empty('select 1 from public.room_members', 'an outsider cannot read the members');
select is_empty('select 1 from public.playback_state', 'an outsider cannot read playback');
select is_empty('select 1 from public.activity_log', 'an outsider cannot read the activity');
select results_eq('select display_name from public.profiles', array['Ben'],
  'an outsider sees only their own profile');
select throws_ok(
  $$ select public.get_room(current_setting('test.id')::uuid) $$,
  '42501', 'not_a_member', 'an outsider cannot open the room');
select ok(not private.can_use_room_topic('room:' || current_setting('test.id')),
  'an outsider cannot listen to the live channel');
select throws_ok($$ select public.join_room('WRONG234') $$, 'P0002', 'room_not_found',
  'a wrong code is refused');
select throws_ok($$ select public.join_room(null) $$, 'P0002', 'room_not_found',
  'a missing code is refused');

-- Ben joins, typing the code in lower case with a dash
select lives_ok($$ select public.join_room(lower(
    left(current_setting('test.room')::jsonb ->> 'invite_code', 4) || '-' ||
    right(current_setting('test.room')::jsonb ->> 'invite_code', 4))) $$,
  'a code works in lower case with a dash');
select is(jsonb_array_length(public.get_room(current_setting('test.id')::uuid) -> 'members'), 2,
  'the new member is in the room');
select is((public.get_room(current_setting('test.id')::uuid) ->> 'version')::int, 1,
  'joining raises the room version');
select lives_ok(
  $$ select public.join_room(current_setting('test.room')::jsonb ->> 'invite_code') $$,
  'joining twice is harmless');
select is((public.get_room(current_setting('test.id')::uuid) ->> 'version')::int, 1,
  'joining twice changes nothing');
select set_eq('select display_name from public.profiles', array['Asha', 'Ben'],
  'members see each other');
select ok(private.can_use_room_topic('room:' || current_setting('test.id')),
  'a member can listen to the live channel');
select ok(not private.can_use_room_topic('room:not-a-room'), 'a malformed channel is refused');
select ok(not private.can_use_room_topic(null), 'a missing channel is refused');

-- No way around the functions
select throws_ok($$ insert into public.rooms (name, invite_code) values ('x', 'ABCDEFGH') $$,
  '42501', null, 'members cannot write to tables directly');
select throws_ok($$ update public.playback_state set version = 99 $$,
  '42501', null, 'members cannot change shared state directly');
reset role;

-- Chen shares no room with the others
select pg_temp.sign_in('c');
select is_empty('select 1 from public.rooms', 'someone else still sees nothing');
reset role;

-- Ben leaves
select pg_temp.sign_in('b');
select lives_ok($$ select public.leave_room(current_setting('test.id')::uuid) $$, 'a member can leave');
select is_empty('select 1 from public.rooms', 'after leaving, the room cannot be read');
select ok(not private.can_use_room_topic('room:' || current_setting('test.id')),
  'after leaving, the live channel is closed');
select lives_ok($$ select public.leave_room(current_setting('test.id')::uuid) $$,
  'leaving twice is harmless');
reset role;

select results_eq('select action from public.activity_log order by id',
  array['room_created', 'member_joined', 'member_left'], 'each step is logged once');

select * from finish();
rollback;
