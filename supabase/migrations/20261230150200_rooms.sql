-- Create, join, leave and read rooms. These are the only way to change them.

-- Eight characters without the look-alikes 0/O and 1/I.
create function private.new_invite_code()
returns text
language sql
volatile
set search_path = ''
as $$
  -- Bytes 6 and 8 of a random UUID are partly fixed, so they are skipped.
  with random as (select uuid_send(gen_random_uuid()) as bytes)
  select string_agg(
    substr('ABCDEFGHJKLMNPQRSTUVWXYZ23456789', (get_byte(bytes, i) & 31) + 1, 1), '')
  from random, unnest(array[0, 1, 2, 3, 4, 5, 7, 9]) as i;
$$;

-- Tells everyone in the room to fetch the new state.
create function private.room_changed(p_room_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_version bigint;
begin
  update public.playback_state
  set version = version + 1
  where room_id = p_room_id
  returning version into v_version;

  perform realtime.send(
    jsonb_build_object('version', v_version),
    'room_changed',
    'room:' || p_room_id::text,
    true
  );
end;
$$;

create function private.log_activity(
  p_room_id uuid, p_actor_id uuid, p_action text, p_details jsonb default '{}'::jsonb)
returns void
language sql
security definer
set search_path = ''
as $$
  insert into public.activity_log (room_id, actor_id, action, details)
  values (p_room_id, p_actor_id, p_action, p_details);
$$;

create function private.room_state(p_room_id uuid)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object(
    'id', r.id,
    'name', r.name,
    'invite_code', r.invite_code,
    'version', s.version,
    'server_time', now(),
    'members', (
      select jsonb_agg(jsonb_build_object(
        'user_id', p.id,
        'display_name', p.display_name,
        'avatar_url', p.avatar_url
      ) order by lower(p.display_name), p.id)
      from public.room_members m
      join public.profiles p on p.id = m.user_id
      where m.room_id = r.id
    )
  )
  from public.rooms r
  join public.playback_state s on s.room_id = r.id
  where r.id = p_room_id;
$$;

-- Called by the extension ------------------------------------------------------------

-- Works for people who are not approved too, so the extension can tell them.
create function public.get_my_account()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_user_id uuid := auth.uid();
  v_email text;
begin
  select u.email into v_email from auth.users u where u.id = v_user_id;
  if v_email is null then
    raise exception 'not_signed_in' using errcode = '42501';
  end if;
  if not private.is_approved() then
    return jsonb_build_object('approved', false, 'email', v_email);
  end if;

  return jsonb_build_object(
    'approved', true,
    'email', v_email,
    'profile', (
      select jsonb_build_object(
        'user_id', p.id, 'display_name', p.display_name, 'avatar_url', p.avatar_url)
      from public.profiles p
      where p.id = v_user_id
    ),
    'rooms', (
      select coalesce(jsonb_agg(jsonb_build_object(
        'id', r.id,
        'name', r.name,
        'member_count', (
          select count(*) from public.room_members c where c.room_id = r.id)
      ) order by lower(r.name), r.id), '[]'::jsonb)
      from public.room_members m
      join public.rooms r on r.id = m.room_id
      where m.user_id = v_user_id
    )
  );
end;
$$;

create function public.get_room(p_room_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  perform private.require_approved();
  if not private.is_room_member(p_room_id) then
    raise exception 'not_a_member' using errcode = '42501';
  end if;
  return private.room_state(p_room_id);
end;
$$;

create function public.create_room(p_name text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user_id uuid := private.require_approved();
  v_name text := btrim(regexp_replace(coalesce(p_name, ''), '\s+', ' ', 'g'));
  v_room_id uuid;
begin
  if char_length(v_name) not between 1 and 60 then
    raise exception 'invalid_room_name' using errcode = '22023';
  end if;

  -- A repeated code is about a one in a trillion chance. Try again if it happens.
  loop
    insert into public.rooms (name, invite_code, created_by)
    values (v_name, private.new_invite_code(), v_user_id)
    on conflict (invite_code) do nothing
    returning id into v_room_id;
    exit when v_room_id is not null;
  end loop;

  insert into public.playback_state (room_id) values (v_room_id);
  insert into public.room_members (room_id, user_id) values (v_room_id, v_user_id);
  perform private.log_activity(
    v_room_id, v_user_id, 'room_created', jsonb_build_object('name', v_name));
  return private.room_state(v_room_id);
end;
$$;

create function public.join_room(p_code text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user_id uuid := private.require_approved();
  v_room_id uuid;
begin
  -- People type codes in lower case, or with the dash we show.
  select r.id into v_room_id
  from public.rooms r
  where r.invite_code = regexp_replace(upper(coalesce(p_code, '')), '[^A-Z0-9]', '', 'g');
  if v_room_id is null then
    raise exception 'room_not_found' using errcode = 'P0002';
  end if;

  insert into public.room_members (room_id, user_id)
  values (v_room_id, v_user_id)
  on conflict do nothing;
  if found then
    perform private.log_activity(v_room_id, v_user_id, 'member_joined');
    perform private.room_changed(v_room_id);
  end if;
  return private.room_state(v_room_id);
end;
$$;

-- The room stays, so people can come back with the same code.
create function public.leave_room(p_room_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user_id uuid := private.require_approved();
begin
  delete from public.room_members
  where room_id = p_room_id and user_id = v_user_id;
  if found then
    perform private.log_activity(p_room_id, v_user_id, 'member_left');
    perform private.room_changed(p_room_id);
  end if;
end;
$$;

-- Function access ----------------------------------------------------------------------

revoke execute on function
  private.new_invite_code(),
  private.room_changed(uuid),
  private.log_activity(uuid, uuid, text, jsonb),
  private.room_state(uuid),
  public.get_my_account(),
  public.get_room(uuid),
  public.create_room(text),
  public.join_room(text),
  public.leave_room(uuid)
from public, anon, authenticated;

grant execute on function
  public.get_my_account(),
  public.get_room(uuid),
  public.create_room(text),
  public.join_room(text),
  public.leave_room(uuid)
to authenticated;
