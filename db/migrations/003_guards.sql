-- Database-enforced human-in-the-loop guarantees.
--
-- 1. Publishing a learning or brief requires a *human* actor (app.user_id set,
--    not the background worker) who is recorded as the reviewer.
-- 2. Learnings can only enter the retrieval index (chunks) once published.
-- 3. The worker can create drafts but can never publish them.

create or replace function guard_publish() returns trigger
language plpgsql as $$
declare
  actor uuid := nullif(current_setting('app.user_id', true), '')::uuid;
begin
  if new.status = 'published' and (tg_op = 'INSERT' or old.status is distinct from 'published') then
    if current_user = 'productlore_worker' then
      raise exception 'background jobs cannot publish AI drafts' using errcode = '42501';
    end if;
    if actor is null or new.reviewed_by is distinct from actor then
      raise exception 'publishing requires a human reviewer recorded as reviewed_by' using errcode = '42501';
    end if;
  end if;
  new.updated_at := now();
  return new;
end
$$;

create trigger learnings_guard_publish before insert or update on learnings
  for each row execute function guard_publish();
create trigger briefs_guard_publish before insert or update on briefs
  for each row execute function guard_publish();

create or replace function guard_learning_chunks() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.origin = 'learning' and not exists (
    select 1 from learnings l where l.id = new.learning_id and l.workspace_id = new.workspace_id and l.status = 'published'
  ) then
    raise exception 'only published learnings may be indexed into the knowledge base' using errcode = '42501';
  end if;
  return new;
end
$$;

create trigger chunks_guard_learning before insert or update on chunks
  for each row execute function guard_learning_chunks();

-- If a learning is un-published (rejected/edited back to draft), drop it from the index.
create or replace function unindex_unpublished_learning() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if old.status = 'published' and new.status <> 'published' then
    delete from chunks where learning_id = new.id and workspace_id = new.workspace_id;
  end if;
  return new;
end
$$;

create trigger learnings_unindex after update on learnings
  for each row execute function unindex_unpublished_learning();

-- A workspace must always keep at least one owner.
create or replace function guard_last_owner() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if old.role = 'owner' and (tg_op = 'DELETE' or new.role <> 'owner') then
    if not exists (
      select 1 from memberships m
      where m.workspace_id = old.workspace_id and m.role = 'owner' and m.user_id <> old.user_id
    ) and exists (select 1 from workspaces w where w.id = old.workspace_id) then
      raise exception 'a workspace must keep at least one owner' using errcode = '23514';
    end if;
  end if;
  return coalesce(new, old);
end
$$;

create trigger memberships_guard_last_owner before update or delete on memberships
  for each row execute function guard_last_owner();

-- Only owners may grant or revoke the owner role.
-- Deliberately NOT security definer: it must observe the caller's current_user
-- (productlore_app / productlore_worker) and reads memberships through RLS.
create or replace function guard_owner_changes() returns trigger
language plpgsql set search_path = public as $$
declare
  actor uuid := nullif(current_setting('app.user_id', true), '')::uuid;
  actor_role member_role;
begin
  if current_user not in ('productlore_app', 'productlore_worker') then
    return coalesce(new, old);
  end if;
  select role into actor_role from memberships where workspace_id = coalesce(new.workspace_id, old.workspace_id) and user_id = actor;
  if (tg_op <> 'INSERT' and old.role = 'owner') or (tg_op <> 'DELETE' and new.role = 'owner') then
    if actor_role is distinct from 'owner' then
      raise exception 'only owners can change owner memberships' using errcode = '42501';
    end if;
  end if;
  return coalesce(new, old);
end
$$;

create trigger memberships_guard_owner_changes before insert or update or delete on memberships
  for each row execute function guard_owner_changes();
