-- Personal AI key (one per user): used for AI work that person starts
-- (Ask, drafts they request, meeting extraction, decision assist), in every
-- workspace they belong to, ahead of the workspace key and the server key.
-- Encrypted at rest like workspace keys; tenant roles have no access at all.
create table user_ai_keys (
  user_id uuid primary key references users (id) on delete cascade,
  provider text not null check (provider in ('gemini')),
  model text,
  key_ciphertext text not null,
  key_hint text not null default '',
  verified_at timestamptz,
  last_used_at timestamptz,
  last_error text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
alter table user_ai_keys enable row level security;
revoke all on user_ai_keys from public;
