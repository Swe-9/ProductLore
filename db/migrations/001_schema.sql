-- Productlore core schema.
-- Every tenant-owned table carries workspace_id. Cross-table references use
-- composite (workspace_id, id) foreign keys so a row can never point at another
-- tenant's data, even if an id leaks. Row-level security lives in 002_security.sql.

create extension if not exists vector;

create type member_role as enum ('owner', 'admin', 'editor', 'viewer');
create type source_type as enum ('slack', 'gdrive', 'jira', 'upload');
create type chunk_origin as enum ('source', 'decision', 'learning');
create type review_status as enum ('draft', 'published', 'rejected');

-- ---------------------------------------------------------------------------
-- Identity & tenancy
-- ---------------------------------------------------------------------------

create table users (
  id uuid primary key default gen_random_uuid(),
  email text not null unique check (email = lower(email) and position('@' in email) > 1),
  name text not null check (length(name) between 1 and 120),
  password_hash text not null,
  created_at timestamptz not null default now()
);

create table sessions (
  token_hash text primary key,
  user_id uuid not null references users (id) on delete cascade,
  expires_at timestamptz not null,
  created_at timestamptz not null default now(),
  last_seen_at timestamptz not null default now(),
  user_agent text
);
create index sessions_user_idx on sessions (user_id);

create table workspaces (
  id uuid primary key default gen_random_uuid(),
  name text not null check (length(name) between 1 and 120),
  slug text not null unique check (slug ~ '^[a-z0-9][a-z0-9-]{1,46}[a-z0-9]$'),
  settings jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create table memberships (
  workspace_id uuid not null references workspaces (id) on delete cascade,
  user_id uuid not null references users (id) on delete cascade,
  role member_role not null,
  created_at timestamptz not null default now(),
  primary key (workspace_id, user_id)
);
create index memberships_user_idx on memberships (user_id);

create table invitations (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references workspaces (id) on delete cascade,
  email text not null check (email = lower(email)),
  role member_role not null check (role <> 'owner'),
  token_hash text not null unique,
  invited_by uuid references users (id) on delete set null,
  expires_at timestamptz not null,
  accepted_at timestamptz,
  created_at timestamptz not null default now()
);
create index invitations_ws_idx on invitations (workspace_id);

-- ---------------------------------------------------------------------------
-- Knowledge sources
-- ---------------------------------------------------------------------------

create table product_areas (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references workspaces (id) on delete cascade,
  name text not null check (length(name) between 1 and 120),
  slug text not null check (slug ~ '^[a-z0-9][a-z0-9-]*$'),
  description text not null default '',
  created_at timestamptz not null default now(),
  unique (workspace_id, slug),
  unique (workspace_id, id)
);

create table connectors (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references workspaces (id) on delete cascade,
  kind source_type not null check (kind <> 'upload'),
  name text not null check (length(name) between 1 and 120),
  config jsonb not null default '{}'::jsonb,
  secret_ciphertext text,
  area_id uuid,
  status text not null default 'idle' check (status in ('idle', 'syncing', 'error')),
  last_synced_at timestamptz,
  last_error text,
  cursor jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  unique (workspace_id, id),
  foreign key (workspace_id, area_id) references product_areas (workspace_id, id) on delete set null (area_id)
);

create table documents (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references workspaces (id) on delete cascade,
  connector_id uuid,
  source_type source_type not null,
  external_id text not null,
  title text not null,
  url text,
  author text,
  source_created_at timestamptz,
  content text not null,
  content_hash text not null,
  area_id uuid,
  status text not null default 'pending' check (status in ('pending', 'processed', 'failed')),
  risk_score real not null default 0,
  risk_reasons text[] not null default '{}',
  metadata jsonb not null default '{}'::jsonb,
  error text,
  ingested_at timestamptz not null default now(),
  processed_at timestamptz,
  unique (workspace_id, source_type, external_id),
  unique (workspace_id, id),
  foreign key (workspace_id, connector_id) references connectors (workspace_id, id) on delete set null (connector_id),
  foreign key (workspace_id, area_id) references product_areas (workspace_id, id) on delete set null (area_id)
);
create index documents_ws_idx on documents (workspace_id, ingested_at desc);
create index documents_area_idx on documents (area_id);

-- ---------------------------------------------------------------------------
-- Decision log & assumptions
-- ---------------------------------------------------------------------------

create table decisions (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references workspaces (id) on delete cascade,
  area_id uuid,
  title text not null check (length(title) between 3 and 200),
  context text not null default '',
  options jsonb not null default '[]'::jsonb check (jsonb_typeof(options) = 'array'),
  choice text not null default '',
  rationale text not null default '',
  owner_id uuid,
  decided_at date,
  status text not null default 'decided' check (status in ('proposed', 'decided', 'superseded', 'revisit')),
  created_by uuid references users (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (workspace_id, id),
  foreign key (workspace_id, area_id) references product_areas (workspace_id, id) on delete set null (area_id),
  foreign key (workspace_id, owner_id) references memberships (workspace_id, user_id) on delete set null (owner_id)
);
create index decisions_ws_idx on decisions (workspace_id, decided_at desc nulls last);

create table assumptions (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references workspaces (id) on delete cascade,
  area_id uuid,
  statement text not null check (length(statement) between 5 and 500),
  owner_id uuid,
  confidence numeric(3, 2) not null check (confidence >= 0 and confidence <= 1),
  review_date date not null,
  invalidation_signals text[] not null default '{}',
  status text not null default 'active' check (status in ('active', 'at_risk', 'validated', 'invalidated')),
  last_validated_at timestamptz not null default now(),
  created_by uuid references users (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (workspace_id, id),
  foreign key (workspace_id, area_id) references product_areas (workspace_id, id) on delete set null (area_id),
  foreign key (workspace_id, owner_id) references memberships (workspace_id, user_id) on delete set null (owner_id)
);
create index assumptions_ws_idx on assumptions (workspace_id, review_date);

create table decision_assumptions (
  workspace_id uuid not null references workspaces (id) on delete cascade,
  decision_id uuid not null,
  assumption_id uuid not null,
  primary key (decision_id, assumption_id),
  foreign key (workspace_id, decision_id) references decisions (workspace_id, id) on delete cascade,
  foreign key (workspace_id, assumption_id) references assumptions (workspace_id, id) on delete cascade
);
create index decision_assumptions_assumption_idx on decision_assumptions (assumption_id);

create table evidence_links (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references workspaces (id) on delete cascade,
  decision_id uuid,
  assumption_id uuid,
  document_id uuid not null,
  note text not null default '',
  stance text not null default 'supports' check (stance in ('supports', 'contradicts', 'context')),
  created_by uuid references users (id) on delete set null,
  created_at timestamptz not null default now(),
  check (num_nonnulls(decision_id, assumption_id) = 1),
  foreign key (workspace_id, decision_id) references decisions (workspace_id, id) on delete cascade,
  foreign key (workspace_id, assumption_id) references assumptions (workspace_id, id) on delete cascade,
  foreign key (workspace_id, document_id) references documents (workspace_id, id) on delete cascade
);
create index evidence_links_decision_idx on evidence_links (decision_id);
create index evidence_links_assumption_idx on evidence_links (assumption_id);

-- ---------------------------------------------------------------------------
-- Experiments, learning library, context briefs
-- ---------------------------------------------------------------------------

create table experiments (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references workspaces (id) on delete cascade,
  area_id uuid,
  kind text not null default 'experiment' check (kind in ('experiment', 'launch')),
  title text not null check (length(title) between 3 and 200),
  hypothesis text not null default '',
  status text not null default 'running' check (status in ('planned', 'running', 'completed')),
  start_date date,
  end_date date,
  owner_id uuid,
  decision_id uuid,
  notes text not null default '',
  created_by uuid references users (id) on delete set null,
  created_at timestamptz not null default now(),
  unique (workspace_id, id),
  foreign key (workspace_id, area_id) references product_areas (workspace_id, id) on delete set null (area_id),
  foreign key (workspace_id, owner_id) references memberships (workspace_id, user_id) on delete set null (owner_id),
  foreign key (workspace_id, decision_id) references decisions (workspace_id, id) on delete set null (decision_id)
);
create index experiments_ws_idx on experiments (workspace_id, created_at desc);

create table experiment_metrics (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references workspaces (id) on delete cascade,
  experiment_id uuid not null,
  name text not null check (length(name) between 1 and 120),
  unit text not null default '',
  direction text not null default 'increase' check (direction in ('increase', 'decrease')),
  baseline double precision,
  predicted double precision not null,
  actual double precision,
  foreign key (workspace_id, experiment_id) references experiments (workspace_id, id) on delete cascade
);
create index experiment_metrics_exp_idx on experiment_metrics (experiment_id);

create table learnings (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references workspaces (id) on delete cascade,
  experiment_id uuid,
  area_id uuid,
  title text not null check (length(title) between 3 and 200),
  summary text not null default '',
  body jsonb not null default '{}'::jsonb,
  citations jsonb not null default '[]'::jsonb,
  origin text not null default 'ai' check (origin in ('ai', 'human')),
  status review_status not null default 'draft',
  provider text,
  created_by uuid references users (id) on delete set null,
  reviewed_by uuid references users (id) on delete set null,
  reviewed_at timestamptz,
  review_note text,
  published_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  search tsvector generated always as (
    to_tsvector('english', coalesce(title, '') || ' ' || coalesce(summary, '') || ' ' || coalesce(body::text, ''))
  ) stored,
  unique (workspace_id, id),
  foreign key (workspace_id, experiment_id) references experiments (workspace_id, id) on delete set null (experiment_id),
  foreign key (workspace_id, area_id) references product_areas (workspace_id, id) on delete set null (area_id),
  -- A human reviewer is mandatory before anything is published.
  constraint learnings_publish_requires_review
    check (status <> 'published' or (reviewed_by is not null and reviewed_at is not null and published_at is not null))
);
create index learnings_ws_idx on learnings (workspace_id, status, created_at desc);
create index learnings_search_idx on learnings using gin (search);

create table briefs (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references workspaces (id) on delete cascade,
  area_id uuid not null,
  title text not null,
  content jsonb not null,
  status review_status not null default 'draft',
  provider text,
  created_by uuid references users (id) on delete set null,
  reviewed_by uuid references users (id) on delete set null,
  reviewed_at timestamptz,
  review_note text,
  published_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (workspace_id, id),
  foreign key (workspace_id, area_id) references product_areas (workspace_id, id) on delete cascade,
  constraint briefs_publish_requires_review
    check (status <> 'published' or (reviewed_by is not null and reviewed_at is not null and published_at is not null))
);
create index briefs_area_idx on briefs (area_id, created_at desc);

-- ---------------------------------------------------------------------------
-- Retrieval index: only ingested sources (untrusted, risk-scored) and
-- human-authored / human-approved knowledge. AI drafts are never indexed.
-- ---------------------------------------------------------------------------

create table chunks (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references workspaces (id) on delete cascade,
  origin chunk_origin not null,
  document_id uuid,
  decision_id uuid,
  learning_id uuid,
  ordinal int not null default 0,
  content text not null,
  tsv tsvector generated always as (to_tsvector('english', content)) stored,
  embedding vector(1536) not null,
  embedding_model text not null,
  risk_score real not null default 0,
  risk_reasons text[] not null default '{}',
  created_at timestamptz not null default now(),
  unique (workspace_id, id),
  foreign key (workspace_id, document_id) references documents (workspace_id, id) on delete cascade,
  foreign key (workspace_id, decision_id) references decisions (workspace_id, id) on delete cascade,
  foreign key (workspace_id, learning_id) references learnings (workspace_id, id) on delete cascade,
  check (
    (origin = 'source' and document_id is not null and decision_id is null and learning_id is null) or
    (origin = 'decision' and decision_id is not null and document_id is null and learning_id is null) or
    (origin = 'learning' and learning_id is not null and document_id is null and decision_id is null)
  )
);
create index chunks_ws_idx on chunks (workspace_id, created_at);
create index chunks_document_idx on chunks (document_id);
create index chunks_decision_idx on chunks (decision_id);
create index chunks_learning_idx on chunks (learning_id);
create index chunks_tsv_idx on chunks using gin (tsv);
create index chunks_embedding_idx on chunks using hnsw (embedding vector_cosine_ops);

-- ---------------------------------------------------------------------------
-- Assumption watcher
-- ---------------------------------------------------------------------------

create table assumption_flags (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references workspaces (id) on delete cascade,
  assumption_id uuid not null,
  kind text not null check (kind in ('contradiction', 'review_overdue', 'confidence_decayed')),
  dedupe_key text not null,
  document_id uuid,
  chunk_id uuid,
  quote text,
  explanation text not null,
  confidence numeric(3, 2),
  status text not null default 'open' check (status in ('open', 'dismissed', 'confirmed')),
  resolved_by uuid references users (id) on delete set null,
  resolved_at timestamptz,
  resolution_note text,
  created_at timestamptz not null default now(),
  unique (assumption_id, kind, dedupe_key),
  foreign key (workspace_id, assumption_id) references assumptions (workspace_id, id) on delete cascade,
  foreign key (workspace_id, document_id) references documents (workspace_id, id) on delete set null (document_id),
  foreign key (workspace_id, chunk_id) references chunks (workspace_id, id) on delete set null (chunk_id)
);
create index assumption_flags_ws_idx on assumption_flags (workspace_id, status, created_at desc);

create table watch_state (
  workspace_id uuid primary key references workspaces (id) on delete cascade,
  last_chunk_at timestamptz,
  last_run_at timestamptz
);

-- ---------------------------------------------------------------------------
-- Notifications, Q&A audit, audit trail, job queue
-- ---------------------------------------------------------------------------

create table notifications (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references workspaces (id) on delete cascade,
  user_id uuid not null,
  kind text not null,
  title text not null,
  body text not null default '',
  link text,
  read_at timestamptz,
  created_at timestamptz not null default now(),
  foreign key (workspace_id, user_id) references memberships (workspace_id, user_id) on delete cascade
);
create index notifications_user_idx on notifications (workspace_id, user_id, created_at desc);

create table qa_logs (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references workspaces (id) on delete cascade,
  user_id uuid references users (id) on delete set null,
  question text not null,
  status text not null check (status in ('answered', 'insufficient_evidence', 'error')),
  answer jsonb not null,
  retrieved_chunk_ids uuid[] not null default '{}',
  provider text not null,
  created_at timestamptz not null default now()
);
create index qa_logs_ws_idx on qa_logs (workspace_id, created_at desc);

create table audit_events (
  id bigint generated always as identity primary key,
  workspace_id uuid not null references workspaces (id) on delete cascade,
  actor_id uuid references users (id) on delete set null,
  action text not null,
  entity text not null,
  entity_id uuid,
  data jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);
create index audit_events_ws_idx on audit_events (workspace_id, created_at desc);

create table jobs (
  id bigint generated always as identity primary key,
  workspace_id uuid references workspaces (id) on delete cascade,
  type text not null,
  payload jsonb not null default '{}'::jsonb,
  status text not null default 'queued' check (status in ('queued', 'running', 'succeeded', 'failed', 'dead')),
  priority int not null default 100,
  attempts int not null default 0,
  max_attempts int not null default 5,
  run_at timestamptz not null default now(),
  locked_at timestamptz,
  locked_by text,
  last_error text,
  dedupe_key text,
  created_at timestamptz not null default now(),
  finished_at timestamptz
);
create index jobs_ready_idx on jobs (priority, run_at) where status = 'queued';
create index jobs_ws_idx on jobs (workspace_id, created_at desc);
create unique index jobs_dedupe_idx on jobs (dedupe_key) where dedupe_key is not null and status in ('queued', 'running');
