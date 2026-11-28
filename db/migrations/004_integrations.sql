-- Integrations (Slack app installs, OAuth state), sample data, Q&A de-duplication.

-- Sample data that a workspace can add during onboarding and later remove.
alter table product_areas add column is_sample boolean not null default false;

-- Normalised question key so repeated questions can be recognised.
alter table qa_logs add column question_key text;
create index qa_logs_key_idx on qa_logs (workspace_id, question_key, created_at desc);

-- ---------------------------------------------------------------------------
-- Slack app installations: one Slack team <-> one Productlore workspace.
-- Bot tokens are AES-256-GCM encrypted and never granted to tenant roles.
-- ---------------------------------------------------------------------------
create table slack_installations (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null unique references workspaces (id) on delete cascade,
  team_id text not null unique,
  team_name text not null,
  team_domain text,
  bot_user_id text not null,
  bot_token_ciphertext text not null,
  scopes text not null default '',
  connector_id uuid,
  installed_by uuid references users (id) on delete set null,
  created_at timestamptz not null default now(),
  foreign key (workspace_id, connector_id) references connectors (workspace_id, id) on delete set null (connector_id)
);
alter table slack_installations enable row level security;
grant select (id, workspace_id, team_id, team_name, team_domain, bot_user_id, scopes, connector_id, installed_by, created_at)
  on slack_installations to productlore_app;
create policy slack_installations_read on slack_installations for select using (app_can_read(workspace_id));
create policy slack_installations_delete on slack_installations for delete using (app_can_admin(workspace_id));
grant delete on slack_installations to productlore_app;

-- Slack user -> Productlore user, resolved by verified Slack email. Owner-only.
create table slack_user_links (
  team_id text not null,
  slack_user_id text not null,
  user_id uuid references users (id) on delete cascade,
  email text,
  checked_at timestamptz not null default now(),
  primary key (team_id, slack_user_id)
);
alter table slack_user_links enable row level security;

-- Idempotency for Slack modal submissions. Owner-only.
create table slack_submissions (
  view_id text primary key,
  decision_id uuid,
  created_at timestamptz not null default now()
);
alter table slack_submissions enable row level security;

-- Pending decisions structured from `/decision <text>` awaiting the user's
-- Save / Edit click in Slack (human confirmation before anything is logged).
create table slack_drafts (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references workspaces (id) on delete cascade,
  user_id uuid not null references users (id) on delete cascade,
  team_id text not null,
  slack_user_id text not null,
  channel_id text,
  draft jsonb not null,
  provider text,
  expires_at timestamptz not null default now() + interval '1 day',
  created_at timestamptz not null default now()
);
alter table slack_drafts enable row level security;

-- Single-use OAuth state nonces. Owner-only.
create table oauth_nonces (
  nonce text primary key,
  expires_at timestamptz not null
);
alter table oauth_nonces enable row level security;
