-- AI dashboard brief per workspace (cache). Any member of the workspace may
-- read or refresh it; it holds only text derived from records they can see.
create table workspace_summaries (
  workspace_id uuid primary key references workspaces (id) on delete cascade,
  content jsonb not null,
  fingerprint text not null,
  generated_at timestamptz not null default now()
);
alter table workspace_summaries enable row level security;
grant select, insert, update on workspace_summaries to productlore_app, productlore_worker;
create policy workspace_summaries_rw on workspace_summaries for all
  using (app_can_read(workspace_id)) with check (app_can_read(workspace_id));

