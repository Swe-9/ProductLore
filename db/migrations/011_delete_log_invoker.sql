-- The delete-log trigger does not need elevated rights: the row it writes is
-- in the same workspace, attributed to the acting user (or the worker), which
-- the normal audit_events insert policy already allows. Run it as the caller
-- so the set of SECURITY DEFINER functions stays minimal and reviewed.
create or replace function log_record_delete() returns trigger
language plpgsql security invoker set search_path = public as $$
begin
  -- Whole-workspace deletes cascade; their record is kept in workspace_deletions.
  if not exists (select 1 from workspaces w where w.id = old.workspace_id) then
    return old;
  end if;
  insert into audit_events (workspace_id, actor_id, action, entity, entity_id, data)
  values (
    old.workspace_id,
    nullif(current_setting('app.user_id', true), '')::uuid,
    tg_table_name || '.deleted_row',
    tg_table_name,
    old.id,
    jsonb_build_object('title', left(coalesce(to_jsonb(old)->>'title', to_jsonb(old)->>'statement', to_jsonb(old)->>'name', to_jsonb(old)->>'file_name', ''), 200))
  );
  return old;
end
$$;
