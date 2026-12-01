-- Glowleaf creator outreach. Every upload is its own run, so test files that reuse INV-001 never collide.
create table if not exists gl_runs (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  file_name text,
  status text not null check (status in ('ACTIVE','COMPLETE','REJECTED')),
  errors jsonb not null default '[]',
  warnings jsonb not null default '[]',
  clock_offset_min int not null default 0,     -- fast-forward for testing timers
  completed_at timestamptz,
  summary_text text
);

create table if not exists gl_creators (
  run_id uuid not null references gl_runs(id) on delete cascade,
  creator_id text not null,
  name text not null,
  email text not null,
  niche text,
  standard_fee numeric not null,
  max_fee numeric not null,
  primary key (run_id, creator_id)
);

create table if not exists gl_invitations (
  run_id uuid not null references gl_runs(id) on delete cascade,
  invite_id text not null,
  creator_id text not null,
  campaign text not null,
  deliverables text not null,
  post_deadline text not null,
  manager_email text not null,
  status text not null default 'OPEN' check (status in ('OPEN','CONFIRMED','DECLINED','NO_RESPONSE','ESCALATED')),
  offered_fee numeric not null,
  final_fee numeric,
  max_offered boolean not null default false,
  clarification_asked boolean not null default false,
  reminder_sent boolean not null default false,
  awaiting_since timestamptz,                  -- run clock time we started waiting for a reply
  escalation_reason text,
  outcome_note text,
  thread_id text,                              -- Gmail thread
  updated_at timestamptz not null default now(),
  primary key (run_id, invite_id),
  foreign key (run_id, creator_id) references gl_creators(run_id, creator_id)
);

create table if not exists gl_messages (
  id bigserial primary key,
  run_id uuid not null references gl_runs(id) on delete cascade,
  invite_id text,
  direction text not null check (direction in ('OUT','IN')),
  kind text not null,
  to_addr text,
  from_addr text,
  subject text,
  body text not null,
  gmail_id text,
  delivered boolean,
  error text,
  analysis jsonb,
  created_at timestamptz not null default now()
);
create index if not exists gl_messages_run_idx on gl_messages(run_id, created_at);

-- Creators who asked not to be emailed again, across all runs.
create table if not exists gl_optouts (
  email text primary key,
  source_run uuid,
  created_at timestamptz not null default now()
);

-- Server-side access only (service role). No public policies.
alter table gl_runs enable row level security;
alter table gl_creators enable row level security;
alter table gl_invitations enable row level security;
alter table gl_messages enable row level security;
alter table gl_optouts enable row level security;
