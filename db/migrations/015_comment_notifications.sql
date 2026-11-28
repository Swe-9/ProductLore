-- Viewers can comment (014), so their comments must be able to notify the
-- people they mention or reply to. The general notifications_insert policy
-- requires write access; this adds a narrow path for readers:
--   * only comment notifications (comment.mention / comment.reply),
--   * only in a workspace the caller can read,
--   * only to users who are members of that same workspace.
create policy notifications_insert_comment on notifications for insert with check (
  kind in ('comment.mention', 'comment.reply')
  and app_can_read(workspace_id)
  and exists (select 1 from memberships m where m.workspace_id = notifications.workspace_id and m.user_id = notifications.user_id)
);
