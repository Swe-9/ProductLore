-- ---------------------------------------------------------------------------
-- Activity tracker: every delete of a workspace record is logged by the
-- database itself, whichever code path (UI, API, Slack, worker, admin script)
-- performed it. Rows go to audit_events (append-only for tenant roles), with
-- the record's title so the log stays meaningful after the row is gone.
-- Not fired when a whole workspace is deleted (the cascade removes its log;
-- workspace deletions are kept in workspace_deletions instead).
-- ---------------------------------------------------------------------------
create or replace function log_record_delete() returns trigger
language plpgsql security definer set search_path = public as $$
begin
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
revoke all on function log_record_delete() from public;

do $$
declare t text;
begin
  foreach t in array array['decisions', 'assumptions', 'experiments', 'learnings', 'briefs', 'documents', 'product_areas', 'connectors'] loop
    execute format('drop trigger if exists %I on %I', t || '_log_delete', t);
    execute format('create trigger %I after delete on %I for each row execute function log_record_delete()', t || '_log_delete', t);
  end loop;
end
$$;
