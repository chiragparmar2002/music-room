-- All tables. Every table has row level security on, and nothing is reachable
-- through the API until a later migration grants it.

alter default privileges for role postgres in schema public
  revoke all on tables from anon, authenticated, service_role;
alter default privileges for role postgres in schema public
  revoke all on sequences from anon, authenticated, service_role;
alter default privileges for role postgres in schema public
  revoke all on functions from anon, authenticated, service_role;

-- People ---------------------------------------------------------------------

-- Who may sign up: a company domain ("company.com") or one address
-- ("name@gmail.com"). Edited only from the Supabase dashboard.
create table public.allowed_signups (
  entry text primary key,
  note text,
  created_at timestamptz not null default now(),
  constraint allowed_signups_format check (
    entry = lower(entry)
    and entry ~ '^([^@[:space:]]+@)?[^@[:space:]]+\.[^@[:space:]]+$'
  ),
  -- Approving one of these as a domain would let in anyone at all.
  constraint allowed_signups_not_a_public_domain check (
    entry not in (
      'gmail.com', 'googlemail.com', 'outlook.com', 'hotmail.com', 'live.com',
      'msn.com', 'yahoo.com', 'yahoo.co.in', 'ymail.com', 'rediffmail.com',
      'icloud.com', 'me.com', 'aol.com', 'proton.me', 'protonmail.com',
      'zoho.com', 'gmx.com', 'mail.com'
    )
  )
);

create table public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  display_name text not null check (char_length(display_name) between 1 and 80),
  avatar_url text check (avatar_url like 'https://%'),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- Rooms ----------------------------------------------------------------------

create table public.rooms (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(name) between 1 and 60),
  invite_code text not null unique check (invite_code ~ '^[A-HJ-NP-Z2-9]{8}$'),
  created_by uuid references public.profiles (id) on delete set null,
  created_at timestamptz not null default now()
);
create index rooms_created_by_idx on public.rooms (created_by);

create table public.room_members (
  room_id uuid not null references public.rooms (id) on delete cascade,
  user_id uuid not null references public.profiles (id) on delete cascade,
  joined_at timestamptz not null default now(),
  sound_on boolean not null default false,
  last_seen_at timestamptz,
  primary key (room_id, user_id)
);
create index room_members_user_id_idx on public.room_members (user_id);

-- Songs and queue --------------------------------------------------------------

create table public.songs (
  youtube_id text primary key check (youtube_id ~ '^[A-Za-z0-9_-]{11}$'),
  title text not null,
  channel text,
  thumbnail_url text check (thumbnail_url like 'https://%'),
  duration_seconds integer check (duration_seconds > 0),
  created_at timestamptz not null default now()
);

-- Rows are never deleted, only moved to another status, so history survives.
create table public.queue_items (
  id uuid primary key default gen_random_uuid(),
  room_id uuid not null references public.rooms (id) on delete cascade,
  song_id text not null references public.songs (youtube_id),
  added_by uuid references public.profiles (id) on delete set null,
  status text not null default 'queued'
    check (status in ('queued', 'playing', 'played', 'removed')),
  sort_order double precision not null,
  added_at timestamptz not null default now(),
  played_at timestamptz
);
create unique index queue_items_one_playing_per_room
  on public.queue_items (room_id) where status = 'playing';
create index queue_items_room_status_idx
  on public.queue_items (room_id, status, sort_order);
create index queue_items_song_id_idx on public.queue_items (song_id);
create index queue_items_added_by_idx on public.queue_items (added_by);

-- One row per room. The live position is position_seconds plus the time since
-- updated_at while is_playing. version goes up on every change to the room.
create table public.playback_state (
  room_id uuid primary key references public.rooms (id) on delete cascade,
  current_item_id uuid references public.queue_items (id) on delete set null,
  is_playing boolean not null default false,
  position_seconds double precision not null default 0
    check (position_seconds >= 0),
  updated_at timestamptz not null default now(),
  version bigint not null default 0,
  play_id uuid,
  played_seconds double precision not null default 0
    check (played_seconds >= 0)
);
create index playback_state_current_item_idx
  on public.playback_state (current_item_id);

-- History ----------------------------------------------------------------------

create table public.add_events (
  id bigint generated always as identity primary key,
  room_id uuid not null references public.rooms (id) on delete cascade,
  song_id text not null references public.songs (youtube_id),
  queue_item_id uuid references public.queue_items (id) on delete set null,
  user_id uuid references public.profiles (id) on delete set null,
  added_at timestamptz not null default now()
);
create index add_events_room_time_idx on public.add_events (room_id, added_at);
create index add_events_song_id_idx on public.add_events (song_id);
create index add_events_user_id_idx on public.add_events (user_id);
create index add_events_queue_item_idx on public.add_events (queue_item_id);

-- play_id is the primary key, so one play can only ever be counted once.
create table public.play_events (
  play_id uuid primary key,
  room_id uuid not null references public.rooms (id) on delete cascade,
  song_id text not null references public.songs (youtube_id),
  queue_item_id uuid references public.queue_items (id) on delete set null,
  added_by uuid references public.profiles (id) on delete set null,
  played_at timestamptz not null default now()
);
create index play_events_room_time_idx on public.play_events (room_id, played_at);
create index play_events_song_id_idx on public.play_events (song_id);
create index play_events_added_by_idx on public.play_events (added_by);
create index play_events_queue_item_idx on public.play_events (queue_item_id);

create table public.activity_log (
  id bigint generated always as identity primary key,
  room_id uuid not null references public.rooms (id) on delete cascade,
  actor_id uuid references public.profiles (id) on delete set null,
  action text not null check (action ~ '^[a-z_]+$'),
  details jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);
create index activity_log_room_idx on public.activity_log (room_id, id desc);
create index activity_log_actor_idx on public.activity_log (actor_id);

create table public.app_config (
  key text primary key,
  value text not null,
  updated_at timestamptz not null default now()
);

-- Row level security -------------------------------------------------------------

alter table public.allowed_signups enable row level security;
alter table public.profiles enable row level security;
alter table public.rooms enable row level security;
alter table public.room_members enable row level security;
alter table public.songs enable row level security;
alter table public.queue_items enable row level security;
alter table public.playback_state enable row level security;
alter table public.add_events enable row level security;
alter table public.play_events enable row level security;
alter table public.activity_log enable row level security;
alter table public.app_config enable row level security;

-- Older projects grant everything on new tables automatically. Take it back.
revoke all on all tables in schema public from anon, authenticated, service_role;
revoke all on all sequences in schema public from anon, authenticated, service_role;
