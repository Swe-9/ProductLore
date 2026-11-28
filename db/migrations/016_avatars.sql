-- Profile pictures. `avatar` is one of:
--   * 'style:<style>:<seed>' - a generated illustrated avatar (DiceBear, CC0 art), or
--   * 'data:image/(png|jpeg|webp);base64,...' - an uploaded photo, resized in the
--     browser to 256 px and capped at ~200 KB.
-- Users change their own avatar through the owner connection (like their name);
-- tenant roles may read it for people they share a workspace with.
alter table users add column avatar text
  check (avatar is null
         or avatar ~ '^style:(notionists|lorelei):[A-Za-z0-9 ._-]{1,64}$'
         or (avatar ~ '^data:image/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$' and length(avatar) <= 280000));
alter table users add column avatar_updated_at timestamptz;
grant select (avatar, avatar_updated_at) on users to productlore_app, productlore_worker;
