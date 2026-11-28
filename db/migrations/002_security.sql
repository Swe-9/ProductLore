-- Row-level security: DB-enforced tenant isolation and role checks.
--
-- The application connects as the schema owner (used only for auth, migrations
-- and job-queue bookkeeping). Every tenant-scoped request runs inside a
-- transaction that does:
--     SET LOCAL ROLE productlore_app            (or productlore_worker for background jobs)
--     set_config('app.workspace_id', ..., true)
--     set_config('app.user_id', ..., true)
-- Those roles do not own any table and do not have BYPASSRLS, so the policies
-- below always apply. A bug in application code that forgets a
-- `where workspace_id = ...` clause still cannot read or write another tenant.

do $$
begin
  if not exists (select 1 from pg_roles where rolname = 'productlore_app') then
    create role productlore_app nologin noinherit;
  end if;
  if not exists (select 1 from pg_roles where rolname = 'productlore_worker') then
    create role productlore_worker nologin noinherit;
  end if;
  -- The connecting (owner) role must be able to SET ROLE into both.
  if not pg_has_role(current_user, 'productlore_app', 'MEMBER') then
    execute format('grant productlore_app to %I', current_user);
  end if;
  if not pg_has_role(current_user, 'productlore_worker', 'MEMBER') then
    execute format('grant productlore_worker to %I', current_user);
  end if;
end
$$;

grant usage on schema public to productlore_app, productlore_worker;

-- ---------------------------------------------------------------------------
-- Context helpers
-- ---------------------------------------------------------------------------

create or replace function app_workspace_id() returns uuid
language sql stable as $$
  select nullif(current_setting('app.workspace_id', true), '')::uuid
$$;

create or replace function app_user_id() returns uuid
language sql stable as $$
  select nullif(current_setting('app.user_id', true), '')::uuid
$$;

-- SECURITY DEFINER so policies can consult memberships without recursion.
create or replace function app_member_role(ws uuid) returns member_role
language sql stable security definer set search_path = public as $$
  select m.role from memberships m where m.workspace_id = ws and m.user_id = app_user_id()
$$;

create or replace function app_is_worker() returns boolean
language sql stable as $$
  select current_user = 'productlore_worker'
$$;

create or replace function app_can_read(ws uuid) returns boolean
language sql stable as $$
  select ws is not null
     and ws = app_workspace_id()
     and (app_is_worker() or app_member_role(ws) is not null)
$$;

create or replace function app_can_write(ws uuid) returns boolean
language sql stable as $$
  select ws is not null
     and ws = app_workspace_id()
     and (app_is_worker() or app_member_role(ws) in ('owner', 'admin', 'editor'))
$$;

create or replace function app_can_admin(ws uuid) returns boolean
language sql stable as $$
  select ws is not null
     and ws = app_workspace_id()
     and app_member_role(ws) in ('owner', 'admin')
$$;

create or replace function app_shares_workspace(uid uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from memberships m
    where m.user_id = uid and m.workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid
  )
$$;

revoke all on function app_member_role(uuid) from public;
revoke all on function app_shares_workspace(uuid) from public;
grant execute on function app_member_role(uuid), app_shares_workspace(uuid) to productlore_app, productlore_worker;

-- ---------------------------------------------------------------------------
-- Generic tenant tables: read = any member, write = editor+ (or worker)
-- ---------------------------------------------------------------------------

do $$
declare
  t text;
begin
  foreach t in array array[
    'product_areas', 'connectors', 'documents', 'decisions', 'assumptions',
    'decision_assumptions', 'evidence_links', 'experiments', 'experiment_metrics',
    'learnings', 'briefs', 'chunks', 'assumption_flags', 'watch_state', 'jobs'
  ]
  loop
    execute format('alter table %I enable row level security', t);
    execute format('grant select, insert, update, delete on %I to productlore_app, productlore_worker', t);
    execute format('create policy %I on %I for select using (app_can_read(workspace_id))', t || '_read', t);
    execute format('create policy %I on %I for insert with check (app_can_write(workspace_id))', t || '_insert', t);
    execute format('create policy %I on %I for update using (app_can_write(workspace_id)) with check (app_can_write(workspace_id))', t || '_update', t);
    execute format('create policy %I on %I for delete using (app_can_write(workspace_id))', t || '_delete', t);
  end loop;
end
$$;

-- Connector secrets are never readable by request-scoped code; only the
-- worker (which performs syncs) may read the ciphertext column.
revoke select on connectors from productlore_app;
grant select (id, workspace_id, kind, name, config, area_id, status, last_synced_at, last_error, cursor, created_at)
  on connectors to productlore_app;
-- Only admins manage connectors.
drop policy connectors_insert on connectors;
drop policy connectors_update on connectors;
drop policy connectors_delete on connectors;
create policy connectors_insert on connectors for insert with check (app_can_admin(workspace_id) or (app_is_worker() and app_can_write(workspace_id)));
create policy connectors_update on connectors for update using (app_can_admin(workspace_id) or (app_is_worker() and app_can_write(workspace_id)))
  with check (app_can_admin(workspace_id) or (app_is_worker() and app_can_write(workspace_id)));
create policy connectors_delete on connectors for delete using (app_can_admin(workspace_id));

-- ---------------------------------------------------------------------------
-- Workspaces, memberships, invitations, users
-- ---------------------------------------------------------------------------

alter table workspaces enable row level security;
grant select, update on workspaces to productlore_app, productlore_worker;
create policy workspaces_read on workspaces for select using (app_can_read(id));
create policy workspaces_update on workspaces for update using (app_can_admin(id)) with check (app_can_admin(id));

alter table memberships enable row level security;
grant select, insert, update, delete on memberships to productlore_app;
grant select on memberships to productlore_worker;
create policy memberships_read on memberships for select using (app_can_read(workspace_id));
create policy memberships_insert on memberships for insert with check (app_can_admin(workspace_id) and role <> 'owner');
create policy memberships_update on memberships for update using (app_can_admin(workspace_id)) with check (app_can_admin(workspace_id));
create policy memberships_delete on memberships for delete using (app_can_admin(workspace_id));

alter table invitations enable row level security;
grant select, insert, update, delete on invitations to productlore_app;
create policy invitations_all on invitations for all using (app_can_admin(workspace_id)) with check (app_can_admin(workspace_id));

alter table users enable row level security;
-- Column-level grant: password hashes are never visible to tenant roles.
grant select (id, email, name, created_at) on users to productlore_app, productlore_worker;
create policy users_read on users for select using (id = app_user_id() or app_shares_workspace(id));

-- ---------------------------------------------------------------------------
-- Append-only / per-user tables
-- ---------------------------------------------------------------------------

-- Any member may ask questions; logs are immutable.
alter table qa_logs enable row level security;
grant select, insert on qa_logs to productlore_app;
create policy qa_logs_read on qa_logs for select using (app_can_read(workspace_id));
create policy qa_logs_insert on qa_logs for insert with check (app_can_read(workspace_id) and user_id = app_user_id());

-- Audit trail is append-only for everyone except the schema owner.
alter table audit_events enable row level security;
grant select, insert on audit_events to productlore_app, productlore_worker;
create policy audit_read on audit_events for select using (app_can_read(workspace_id));
create policy audit_insert on audit_events for insert with check (
  app_can_read(workspace_id) and (app_is_worker() or actor_id = app_user_id())
);

-- Notifications are private to their recipient.
alter table notifications enable row level security;
grant select, insert, update, delete on notifications to productlore_app, productlore_worker;
create policy notifications_read on notifications for select using (
  app_can_read(workspace_id) and (app_is_worker() or user_id = app_user_id())
);
create policy notifications_insert on notifications for insert with check (app_can_write(workspace_id));
create policy notifications_update on notifications for update
  using (app_can_read(workspace_id) and user_id = app_user_id())
  with check (app_can_read(workspace_id) and user_id = app_user_id());
create policy notifications_delete on notifications for delete using (app_can_read(workspace_id) and user_id = app_user_id());

-- Viewers may poll job status but only editors (or the worker) may enqueue.
-- (jobs inherits the generic policies above.)

grant usage, select on all sequences in schema public to productlore_app, productlore_worker;

-- Sessions and throttling are owner-only (no grants to tenant roles).
alter table sessions enable row level security;

create table auth_throttle (
  key text primary key,
  failures int not null default 0,
  window_start timestamptz not null default now(),
  locked_until timestamptz
);
alter table auth_throttle enable row level security;
