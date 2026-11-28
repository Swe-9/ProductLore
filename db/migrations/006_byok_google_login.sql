-- Bring-your-own AI key (per workspace) and Google sign-in.
--
-- workspace_ai_keys holds an encrypted provider key per workspace. Tenant
-- roles get NO grants on it: the key is read and written only by the server
-- through the owner connection after an admin check, so a SQL injection or a
-- compromised tenant session can never read another workspace's key.
create table workspace_ai_keys (
  workspace_id uuid primary key references workspaces (id) on delete cascade,
  provider text not null check (provider in ('gemini', 'openai', 'anthropic')),
  model text,
  key_ciphertext text not null,
  key_hint text not null default '',
  added_by uuid references users (id) on delete set null,
  verified_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
alter table workspace_ai_keys enable row level security;

-- Google accounts linked to Productlore users (OpenID Connect "sub").
create table user_identities (
  provider text not null check (provider in ('google')),
  subject text not null,
  user_id uuid not null references users (id) on delete cascade,
  email text not null,
  created_at timestamptz not null default now(),
  primary key (provider, subject)
);
create index user_identities_user_idx on user_identities (user_id);
alter table user_identities enable row level security;

-- Users created through Google have no password: a random, unusable hash is
-- stored so password sign-in always fails until they set one.

-- Deleted-workspace log. Audit events are stored per workspace and are
-- removed with it, so deletions are recorded here, outside the workspace,
-- and kept even after the workspace is gone. Owner-only (no tenant grants).
create table workspace_deletions (
  id bigint generated always as identity primary key,
  workspace_id uuid not null,
  name text not null,
  deleted_by uuid references users (id) on delete set null,
  deleted_by_email text,
  member_count int not null default 0,
  decision_count int not null default 0,
  deleted_at timestamptz not null default now()
);
alter table workspace_deletions enable row level security;
