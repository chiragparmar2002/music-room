-- Who can get in, and what each person can read.
-- Helpers live in "private", which the API does not expose.

create schema private;
revoke all on schema private from public;
grant usage on schema private to authenticated;

-- Approved list ------------------------------------------------------------------

create function private.clean_allowed_signup()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  -- Accept "@Company.com " and store "company.com".
  new.entry := ltrim(lower(btrim(new.entry)), '@');
  return new;
end;
$$;

create trigger clean_allowed_signup
before insert or update on public.allowed_signups
for each row execute function private.clean_allowed_signup();

create function private.is_approved_email(p_email text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select p_email like '%_@_%' and exists (
    select 1
    from public.allowed_signups a
    where a.entry = lower(p_email)
      -- the part after the last @
      or a.entry = substring(lower(p_email) from '[^@]+$')
  );
$$;

-- Checked on every read and write, so removing someone from the list, or banning
-- or deleting them in the dashboard, locks them out straight away.
create function private.is_approved()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from auth.users u
    where u.id = (select auth.uid())
      and u.email_confirmed_at is not null
      and u.deleted_at is null
      and (u.banned_until is null or u.banned_until <= now())
      and private.is_approved_email(u.email)
  );
$$;

-- Returns the caller's user id, or stops the call.
create function private.require_approved()
returns uuid
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not private.is_approved() then
    raise exception 'not_approved' using errcode = '42501';
  end if;
  return auth.uid();
end;
$$;

-- Signup -------------------------------------------------------------------------

-- Turned on in the dashboard: Authentication > Hooks > Before User Created.
-- It gives people a clear message. The trigger below enforces the same rule even
-- if the hook is off.
create function public.before_user_created(event jsonb)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if event -> 'user' -> 'app_metadata' ->> 'provider' is distinct from 'google' then
    return jsonb_build_object('error', jsonb_build_object(
      'http_code', 403, 'message', 'google_only'));
  end if;
  if not coalesce(private.is_approved_email(event -> 'user' ->> 'email'), false) then
    return jsonb_build_object('error', jsonb_build_object(
      'http_code', 403, 'message', 'not_approved'));
  end if;
  return '{}'::jsonb;
end;
$$;

create function private.check_new_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.raw_app_meta_data ->> 'provider' is distinct from 'google' then
    raise exception 'google_only' using errcode = '42501';
  end if;
  if not coalesce(private.is_approved_email(new.email), false) then
    raise exception 'not_approved' using errcode = '42501';
  end if;
  return new;
end;
$$;

create trigger check_new_user
before insert on auth.users
for each row execute function private.check_new_user();

-- Copies the Google name and photo into profiles, now and whenever they change.
create function private.sync_profile()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_meta jsonb := coalesce(new.raw_user_meta_data, '{}'::jsonb);
  v_name text;
  v_avatar text;
begin
  v_name := btrim(left(btrim(coalesce(
    nullif(btrim(v_meta ->> 'full_name'), ''),
    nullif(btrim(v_meta ->> 'name'), ''),
    split_part(new.email, '@', 1)
  )), 80));
  v_avatar := coalesce(v_meta ->> 'avatar_url', v_meta ->> 'picture');
  -- Members can edit their own metadata, so only accept Google-hosted photos.
  if v_avatar !~ '^https://[a-z0-9.-]+\.googleusercontent\.com/' or length(v_avatar) > 1000 then
    v_avatar := null;
  end if;

  insert into public.profiles as p (id, display_name, avatar_url)
  values (new.id, v_name, v_avatar)
  on conflict (id) do update
    set display_name = excluded.display_name,
        avatar_url = excluded.avatar_url,
        updated_at = now()
    where (p.display_name, p.avatar_url)
      is distinct from (excluded.display_name, excluded.avatar_url);
  return new;
end;
$$;

create trigger sync_profile
after insert or update of raw_user_meta_data on auth.users
for each row execute function private.sync_profile();

-- Room access ----------------------------------------------------------------------

create function private.is_room_member(p_room_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select private.is_approved() and exists (
    select 1
    from public.room_members m
    where m.room_id = p_room_id
      and m.user_id = (select auth.uid())
  );
$$;

create function private.can_see_profile(p_user_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select private.is_approved() and (
    p_user_id = (select auth.uid())
    or exists (
      select 1
      from public.room_members mine
      join public.room_members theirs using (room_id)
      where mine.user_id = (select auth.uid())
        and theirs.user_id = p_user_id
    )
  );
$$;

create function private.can_see_song(p_song_id text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select private.is_approved() and exists (
    select 1
    from public.queue_items q
    join public.room_members m on m.room_id = q.room_id
    where q.song_id = p_song_id
      and m.user_id = (select auth.uid())
  );
$$;

create policy "see yourself and people you share a room with"
on public.profiles for select to authenticated
using (private.can_see_profile(id));

create policy "members see their rooms"
on public.rooms for select to authenticated
using (private.is_room_member(id));

create policy "members see who is in their rooms"
on public.room_members for select to authenticated
using (private.is_room_member(room_id));

create policy "members see songs used in their rooms"
on public.songs for select to authenticated
using (private.can_see_song(youtube_id));

create policy "members see their rooms' queue"
on public.queue_items for select to authenticated
using (private.is_room_member(room_id));

create policy "members see their rooms' playback"
on public.playback_state for select to authenticated
using (private.is_room_member(room_id));

create policy "members see their rooms' add history"
on public.add_events for select to authenticated
using (private.is_room_member(room_id));

create policy "members see their rooms' play history"
on public.play_events for select to authenticated
using (private.is_room_member(room_id));

create policy "members see their rooms' activity"
on public.activity_log for select to authenticated
using (private.is_room_member(room_id));

create policy "approved people see app settings"
on public.app_config for select to authenticated
using ((select private.is_approved()));

-- Read only. All changes go through functions. allowed_signups is left out on
-- purpose: nobody can read or change it through the API.
grant select on
  public.profiles, public.rooms, public.room_members, public.songs,
  public.queue_items, public.playback_state, public.add_events,
  public.play_events, public.activity_log, public.app_config
to authenticated;

-- Live updates ------------------------------------------------------------------------

-- Each room has one private channel called "room:<room id>".
create function private.can_use_room_topic(p_topic text)
returns boolean
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if p_topic is null or p_topic !~ '^room:[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$' then
    return false;
  end if;
  return private.is_room_member(substr(p_topic, 6)::uuid);
end;
$$;

create policy "members receive room updates and presence"
on realtime.messages for select to authenticated
using (
  realtime.messages.extension in ('broadcast', 'presence')
  and (select private.can_use_room_topic((select realtime.topic())))
);

-- Presence only: "something changed" messages come from the database alone.
create policy "members share their presence"
on realtime.messages for insert to authenticated
with check (
  realtime.messages.extension = 'presence'
  and (select private.can_use_room_topic((select realtime.topic())))
);

-- Function access -----------------------------------------------------------------------

-- New functions are callable by everyone unless this is taken away.
revoke execute on all functions in schema private from public, anon, authenticated;
revoke execute on all functions in schema public from public, anon, authenticated;

-- Used inside the policies above, which run as the signed-in person.
grant execute on function
  private.is_approved(),
  private.is_room_member(uuid),
  private.can_see_profile(uuid),
  private.can_see_song(text),
  private.can_use_room_topic(text)
to authenticated;

grant execute on function public.before_user_created(jsonb) to supabase_auth_admin;
