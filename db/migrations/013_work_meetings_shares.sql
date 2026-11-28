-- ---------------------------------------------------------------------------
-- Native work management: tasks linked to the decisions and assumptions they
-- implement or depend on. Replaces the need for a separate tracker.
-- ---------------------------------------------------------------------------
create table tasks (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references workspaces (id) on delete cascade,
  key int not null,
  title text not null check (length(title) between 2 and 200),
  description text not null default '' check (length(description) <= 10000),
  status text not null default 'todo' check (status in ('backlog', 'todo', 'in_progress', 'in_review', 'done', 'cancelled')),
  priority text not null default 'medium' check (priority in ('urgent', 'high', 'medium', 'low')),
  assignee_id uuid references users (id) on delete set null,
  due_date date,
  estimate int check (estimate is null or estimate between 0 and 100),
  area_id uuid,
  decision_id uuid,
  assumption_id uuid,
  experiment_id uuid,
  meeting_id uuid,
  labels text[] not null default '{}',
  position double precision not null default 0,
  created_by uuid references users (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  completed_at timestamptz,
  unique (workspace_id, id),
  unique (workspace_id, key),
  foreign key (workspace_id, area_id) references product_areas (workspace_id, id) on delete set null (area_id),
  foreign key (workspace_id, decision_id) references decisions (workspace_id, id) on delete set null (decision_id),
  foreign key (workspace_id, assumption_id) references assumptions (workspace_id, id) on delete set null (assumption_id),
  foreign key (workspace_id, experiment_id) references experiments (workspace_id, id) on delete set null (experiment_id)
);
create index tasks_ws_status_idx on tasks (workspace_id, status, position);

-- Task dependencies ("blocked by").
create table task_links (
  workspace_id uuid not null references workspaces (id) on delete cascade,
  task_id uuid not null,
  blocked_by_id uuid not null,
  primary key (task_id, blocked_by_id),
  check (task_id <> blocked_by_id),
  foreign key (workspace_id, task_id) references tasks (workspace_id, id) on delete cascade,
  foreign key (workspace_id, blocked_by_id) references tasks (workspace_id, id) on delete cascade
);

-- ---------------------------------------------------------------------------
-- Meetings: live notes / transcript capture. Extracted decisions,
-- assumptions and action items are proposals until a human accepts them.
-- ---------------------------------------------------------------------------
create table meetings (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references workspaces (id) on delete cascade,
  title text not null check (length(title) between 2 and 200),
  status text not null default 'live' check (status in ('live', 'ended')),
  transcript text not null default '' check (length(transcript) <= 200000),
  attendees text[] not null default '{}',
  area_id uuid,
  extracted jsonb not null default '{}'::jsonb,
  document_id uuid,
  created_by uuid references users (id) on delete set null,
  started_at timestamptz not null default now(),
  ended_at timestamptz,
  unique (workspace_id, id),
  foreign key (workspace_id, area_id) references product_areas (workspace_id, id) on delete set null (area_id),
  foreign key (workspace_id, document_id) references documents (workspace_id, id) on delete set null (document_id)
);
alter table tasks add constraint tasks_meeting_fk foreign key (workspace_id, meeting_id) references meetings (workspace_id, id) on delete set null (meeting_id);

-- ---------------------------------------------------------------------------
-- Shareable read-only links. The token is stored hashed; the link shows one
-- record (decision, brief, learning, timeline) and nothing else.
-- ---------------------------------------------------------------------------
create table share_links (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references workspaces (id) on delete cascade,
  token_hash text not null unique,
  target text not null check (target in ('decision', 'brief', 'learning', 'timeline', 'assumption')),
  target_id uuid,
  title text not null default '',
  created_by uuid references users (id) on delete set null,
  expires_at timestamptz,
  revoked_at timestamptz,
  views int not null default 0,
  last_viewed_at timestamptz,
  created_at timestamptz not null default now()
);
create index share_links_ws_idx on share_links (workspace_id, created_at desc);

-- RLS: tasks / links / meetings follow the normal read / write rules.
do $$
declare t text;
begin
  foreach t in array array['tasks', 'task_links', 'meetings'] loop
    execute format('alter table %I enable row level security', t);
    execute format('grant select, insert, update, delete on %I to productlore_app, productlore_worker', t);
    execute format('create policy %I on %I for select using (app_can_read(workspace_id))', t || '_read', t);
    execute format('create policy %I on %I for insert with check (app_can_write(workspace_id))', t || '_insert', t);
    execute format('create policy %I on %I for update using (app_can_write(workspace_id)) with check (app_can_write(workspace_id))', t || '_update', t);
    execute format('create policy %I on %I for delete using (app_can_write(workspace_id))', t || '_delete', t);
  end loop;
end
$$;

-- Share links: members can list them; editors create and revoke. The public
-- view reads them on the owner connection by token hash only.
alter table share_links enable row level security;
grant select, insert, update on share_links to productlore_app;
create policy share_links_read on share_links for select using (app_can_read(workspace_id));
create policy share_links_insert on share_links for insert with check (app_can_write(workspace_id) and created_by = app_user_id());
create policy share_links_update on share_links for update using (app_can_write(workspace_id)) with check (app_can_write(workspace_id));

-- Deletions of tasks and meetings are logged like other records.
create trigger tasks_log_delete after delete on tasks for each row execute function log_record_delete();
create trigger meetings_log_delete after delete on meetings for each row execute function log_record_delete();
