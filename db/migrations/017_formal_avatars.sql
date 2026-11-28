-- Generated avatars move to formal, business-attire styles ("professional",
-- "portrait"). Existing sketch / illustrated avatars are converted to the
-- professional style with the same seed; uploaded photos are untouched.
alter table users drop constraint users_avatar_check;
update users set avatar = regexp_replace(avatar, '^style:(notionists|lorelei):', 'style:professional:'), avatar_updated_at = now()
 where avatar ~ '^style:(notionists|lorelei):';
alter table users add constraint users_avatar_check
  check (avatar is null
         or avatar ~ '^style:(professional|portrait):[A-Za-z0-9 ._-]{1,64}$'
         or (avatar ~ '^data:image/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$' and length(avatar) <= 280000));
