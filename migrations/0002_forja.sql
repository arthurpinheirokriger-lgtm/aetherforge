create table if not exists machines (
  id text primary key,
  user_id text not null,
  name text not null,
  steps_per_sec double precision not null default 0,
  created_at timestamptz not null default now()
);

create index if not exists machines_user_idx on machines (user_id);

create table if not exists versions (
  id text primary key,
  user_id text not null,
  base_id text not null,
  base_params bigint not null,
  name text not null,
  method text not null,
  remembered integer not null default 0,
  total integer not null default 6,
  steps integer not null default 0,
  created_at timestamptz not null default now()
);

create index if not exists versions_user_idx on versions (user_id);
