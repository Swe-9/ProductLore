-- Background worker liveness. Each running worker upserts its row every
-- ~15 seconds; the app treats the worker as down when no row is fresher than
-- a minute. Written and read only by the owner connection (no tenant access).
create table worker_heartbeats (
  worker_id text primary key check (length(worker_id) between 1 and 200),
  started_at timestamptz not null default now(),
  beat_at timestamptz not null default now(),
  version text not null default '',
  concurrency int not null default 1,
  jobs_done int not null default 0
);
alter table worker_heartbeats enable row level security;
revoke all on worker_heartbeats from public;
