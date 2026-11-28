-- File attachments (images, PDFs, spreadsheets) on decisions, assumptions,
-- experiments and sources. Text files are also ingested as sources so they
-- are searchable and citable; images are stored here only (never sent to AI).
create table attachments (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references workspaces (id) on delete cascade,
  target text not null check (target in ('decision', 'assumption', 'experiment', 'document')),
  target_id uuid not null,
  file_name text not null check (length(file_name) between 1 and 200),
  mime text not null check (mime ~ '^[a-z]+/[a-z0-9.+-]+$'),
  bytes int not null check (bytes > 0 and bytes <= 3145728),
  caption text not null default '' check (length(caption) <= 300),
  data_url text check (data_url is null or data_url like 'data:image/%'),
  document_id uuid,
  created_by uuid references users (id) on delete set null,
  created_at timestamptz not null default now(),
  unique (workspace_id, id),
  foreign key (workspace_id, document_id) references documents (workspace_id, id) on delete set null (document_id)
);
create index attachments_target_idx on attachments (workspace_id, target, target_id);
alter table attachments enable row level security;
grant select, insert, update, delete on attachments to productlore_app, productlore_worker;
create policy attachments_read on attachments for select using (app_can_read(workspace_id));
create policy attachments_insert on attachments for insert with check (app_can_write(workspace_id));
create policy attachments_update on attachments for update using (app_can_write(workspace_id)) with check (app_can_write(workspace_id));
create policy attachments_delete on attachments for delete using (app_can_write(workspace_id));

create trigger attachments_log_delete after delete on attachments for each row execute function log_record_delete();
