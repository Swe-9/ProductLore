-- ---------------------------------------------------------------------------
-- Cycles (sprints): time-boxed sets of tasks with a capacity in points.
-- ---------------------------------------------------------------------------
create table cycles (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references workspaces (id) on delete cascade,
  number int not null,
  name text not null check (length(name) between 1 and 80),
  goal text not null default '' check (length(goal) <= 500),
  start_date date not null,
  end_date date not null,
  capacity int check (capacity is null or capacity between 0 and 1000),
  status text not null default 'planned' check (status in ('planned', 'active', 'completed')),
  completed_at timestamptz,
  created_by uuid references users (id) on delete set null,
  created_at timestamptz not null default now(),
  check (end_date > start_date),
  unique (workspace_id, id),
  unique (workspace_id, number)
);

alter table tasks add column cycle_id uuid;
alter table tasks add column start_date date;
alter table tasks add constraint tasks_cycle_fk foreign key (workspace_id, cycle_id) references cycles (workspace_id, id) on delete set null (cycle_id);
alter table tasks add constraint tasks_dates_ck check (start_date is null or due_date is null or start_date <= due_date);

-- Two-way sync with Linear / Jira: a task can mirror one external issue.
alter table tasks add column external_source text check (external_source in ('linear', 'jira'));
alter table tasks add column external_id text;
alter table tasks add column external_key text;
alter table tasks add column external_url text;
alter table tasks add column connector_id uuid;
alter table tasks add column external_updated_at timestamptz;
alter table tasks add column synced_at timestamptz;
alter table tasks add constraint tasks_connector_fk foreign key (workspace_id, connector_id) references connectors (workspace_id, id) on delete set null (connector_id);
create unique index tasks_external_idx on tasks (workspace_id, external_source, external_id) where external_id is not null;

-- ---------------------------------------------------------------------------
-- Comments with @mentions on tasks, decisions and assumptions. Every member,
-- including read-only viewers, can comment; only the author edits / deletes.
-- ---------------------------------------------------------------------------
create table comments (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references workspaces (id) on delete cascade,
  target text not null check (target in ('task', 'decision', 'assumption')),
  target_id uuid not null,
  author_id uuid references users (id) on delete set null,
  body text not null check (length(body) between 1 and 5000),
  mentions uuid[] not null default '{}',
  created_at timestamptz not null default now(),
  edited_at timestamptz,
  unique (workspace_id, id)
);
create index comments_target_idx on comments (workspace_id, target, target_id, created_at);

alter table cycles enable row level security;
grant select, insert, update, delete on cycles to productlore_app, productlore_worker;
create policy cycles_read on cycles for select using (app_can_read(workspace_id));
create policy cycles_insert on cycles for insert with check (app_can_write(workspace_id));
create policy cycles_update on cycles for update using (app_can_write(workspace_id)) with check (app_can_write(workspace_id));
create policy cycles_delete on cycles for delete using (app_can_write(workspace_id));

alter table comments enable row level security;
grant select, insert, update, delete on comments to productlore_app;
grant select on comments to productlore_worker;
create policy comments_read on comments for select using (app_can_read(workspace_id));
create policy comments_insert on comments for insert with check (app_can_read(workspace_id) and author_id = app_user_id());
create policy comments_update on comments for update using (app_can_read(workspace_id) and author_id = app_user_id()) with check (app_can_read(workspace_id) and author_id = app_user_id());
create policy comments_delete on comments for delete using (app_can_read(workspace_id) and (author_id = app_user_id() or app_can_admin(workspace_id)));

create trigger cycles_log_delete after delete on cycles for each row execute function log_record_delete();
create trigger comments_log_delete after delete on comments for each row execute function log_record_delete();
