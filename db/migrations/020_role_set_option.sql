-- Postgres 16+ splits role membership into ADMIN / INHERIT / SET options. On
-- managed Postgres (Neon, RDS, Supabase) the connecting owner is not a
-- superuser, and the membership created in 002 can lack SET, so `SET ROLE
-- productlore_app` fails with "permission denied to set role". Grant SET explicitly
-- (and keep INHERIT off, so the owner never silently gains tenant privileges).
do $$
begin
  if current_setting('server_version_num')::int >= 160000 then
    execute format('grant productlore_app to %I with set true, inherit false', current_user);
    execute format('grant productlore_worker to %I with set true, inherit false', current_user);
  end if;
end
$$;
