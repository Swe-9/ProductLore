<div align="center">

<img src="public/icon.svg" alt="Productlore logo" width="84" height="84">

# Productlore

### Every product has a story. Keep the why.

A product-memory platform for product teams. Productlore records every decision with its context, options and rationale,<br>
watches the assumptions behind them, and answers *"why did we do X?"* from Slack, Google Drive and Jira, with a verified citation on every claim.

**[Live demo → product-lore.vercel.app](https://product-lore.vercel.app)**

<br>

![Next.js](https://img.shields.io/badge/Next.js-16.4-000000?logo=nextdotjs&logoColor=white)
![React](https://img.shields.io/badge/React-19.3-149eca?logo=react&logoColor=white)
![TypeScript](https://img.shields.io/badge/TypeScript-5.9_strict-3178c6?logo=typescript&logoColor=white)
![PostgreSQL](https://img.shields.io/badge/PostgreSQL-17_+_pgvector-4169e1?logo=postgresql&logoColor=white)
![Tailwind CSS](https://img.shields.io/badge/Tailwind_CSS-4.3-06b6d4?logo=tailwindcss&logoColor=white)
![Vitest](https://img.shields.io/badge/tests-172_passing-6e9f18?logo=vitest&logoColor=white)
![Vercel](https://img.shields.io/badge/deployed_on-Vercel-000000?logo=vercel&logoColor=white)

Designed and built by **Sweta Singh** &nbsp;·&nbsp; [![LinkedIn](https://img.shields.io/badge/LinkedIn-Sweta_Singh-0a66c2?logo=linkedin&logoColor=white)](https://www.linkedin.com/in/sweta-singh-2956b1168/)

</div>

---

## Contents

- [Features](#features)
- [Tech stack](#tech-stack)
- [Architecture](#architecture)
- [How "Ask why" works](#how-ask-why-works)
- [AI provider layer](#ai-provider-layer)
- [Data model and multi-tenancy](#data-model-and-multi-tenancy)
- [Background jobs](#background-jobs)
- [Security](#security)
- [Testing and quality](#testing-and-quality)
- [Project structure](#project-structure)
- [Getting started](#getting-started)
- [Deployment](#deployment)
- [Configuration](#configuration)
- [Commands](#commands)
- [Author](#author)

---

## Features

| Area | What it does |
| :--- | :--- |
| **Decision log** | Context, options with pros and cons, the choice, rationale, owner, date and status, linked to the assumptions it relies on. |
| **Assumption decay** | Every assumption has a confidence and a review date. Confidence decays exponentially (configurable half-life, default 90 days), and a watcher flags contradicting evidence with the exact quote. |
| **Ask why** | Grounded Q&A over everything the team has recorded or connected. Every claim cites a source verbatim; if nothing holds up, the answer is "Not enough evidence". |
| **Knowledge** | AI-drafted experiment retros and context briefs that a person reviews and approves before they are published or indexed. |
| **Blast radius** | "What breaks if this changes?": a graph walk from a decision or assumption to every linked decision, experiment, task and learning. |
| **Work** | Task board, cycles (sprints) with burndown, and a drag-to-reschedule roadmap, with two-way issue sync for Linear and Jira. |
| **Meetings** | Live notes with in-browser speech-to-text; when a meeting ends, proposed decisions, assumptions and action items go to review. |
| **Sources** | Slack, Google Drive, Jira, Linear, Notion and Confluence connectors, plus uploads (PDF, Word, Excel, CSV, Markdown, images). |
| **Teams** | Owner, admin, editor and viewer roles enforced in the database, @mention comments, notifications, activity log, share links and export. |

The UI groups pages into **Today** (Home, Ask why, Inbox), **Lore** (Decisions, Assumptions, Experiments, Knowledge), **Build** (Work, Meetings) and **Workspace** (Sources, Activity, Settings). Each area has its own colour across its icon, header and tabs. A `⌘K` / `Ctrl+K` command palette searches and navigates everything, and single-key shortcuts open the main pages.

---

## Tech stack

| Layer | Technology |
| :--- | :--- |
| **Language** | TypeScript 5.9 (`strict`, `noUncheckedIndexedAccess`), SQL, PL/pgSQL |
| **Framework** | Next.js 16.4 App Router: React Server Components, Server Actions, Route Handlers, `after()` and a `proxy.ts` auth gate |
| **UI** | React 19.3, Tailwind CSS 4.3, shadcn/ui (New York) on Radix UI primitives, class-variance-authority, tailwind-merge, lucide-react icons, cmdk command palette, sonner toasts |
| **Typography and avatars** | `next/font` (Plus Jakarta Sans and Bricolage Grotesque, self-hosted); DiceBear avatars rendered server-side to SVG |
| **Validation** | Zod 4 for environment, form input and every model output |
| **Database** | PostgreSQL 17 with pgvector (HNSW index, 1536-dimension embeddings) and built-in full-text search (GIN `tsvector`) |
| **DB access** | node-postgres (`pg`) with hand-written SQL and 20 versioned migrations; no ORM |
| **Local / test DB** | PGlite 0.5 (Postgres compiled to WebAssembly) with pgvector, served over a socket for zero-install development and tests |
| **AI** | Google Gemini (default), OpenAI, Anthropic, Ollama, plus a deterministic offline provider; structured JSON output validated with Zod |
| **File parsing** | unpdf (PDF), mammoth (DOCX), read-excel-file (XLSX), plus CSV, TSV, JSON, HTML, Markdown and plain text |
| **Browser APIs** | Web Speech API for live meeting transcription |
| **Integrations** | Slack (Socket Mode and signed HTTP), Google Drive (OAuth), Google sign-in (OpenID Connect), Jira, Linear, Notion, Confluence |
| **Jobs** | Postgres-backed queue (`FOR UPDATE SKIP LOCKED`), a standalone Node worker, and Vercel Cron for serverless hosting |
| **Testing** | Vitest 5 (unit, integration, security), Puppeteer end-to-end flows, a scripted security audit |
| **Tooling** | ESLint 9 (`eslint-config-next`), tsx, concurrently, Docker multi-stage build, Docker Compose |
| **Hosting** | Vercel, with managed PostgreSQL and pgvector |

---

## Architecture

```mermaid
flowchart LR
  subgraph Browser
    UI["React 19 UI<br/>Server Components"]
  end

  subgraph Next["Next.js 16 app (Vercel or Node)"]
    Proxy["proxy.ts<br/>auth gate"]
    Actions["Server Actions and<br/>Route Handlers"]
    Services["Domain services<br/>decisions, assumptions,<br/>Ask why, drafts, tasks"]
    AI["AI provider layer<br/>Gemini, OpenAI, Anthropic,<br/>Ollama, offline"]
    Inline["Inline job runner<br/>after() and Vercel Cron"]
  end

  subgraph PG["PostgreSQL 17"]
    RLS["Row-level security<br/>app and worker roles"]
    Search["pgvector HNSW<br/>and full-text GIN"]
    Queue["jobs table<br/>SKIP LOCKED"]
  end

  Worker["Background worker<br/>Node and tsx"]
  Sources["Slack, Google Drive, Jira,<br/>Linear, Notion, Confluence"]

  UI --> Proxy --> Actions --> Services
  Services --> AI
  Services --> RLS
  Services --> Search
  Services --> Queue
  Inline --> Queue
  Worker --> Queue
  Worker --> Sources
  Worker --> AI
```

- **Server-first rendering.** Pages are React Server Components that query Postgres directly inside a tenant-scoped transaction; mutations go through Server Actions validated with Zod.
- **Two runtimes, one codebase.** On a long-running host, a separate worker process (`npm run worker`) drains the job queue. On Vercel, queued jobs run right after the response through `after()`, and a cron call to `/api/jobs/run` handles the periodic watcher and connector syncs.
- **Everything ingested is untrusted.** Connector content and uploads are sanitised, risk-scored for prompt injection, chunked and embedded before the AI layer ever sees them.

---

## How "Ask why" works

1. **Retrieve.** Hybrid search over the workspace's chunk index runs under row-level security: pgvector cosine similarity (only against embeddings from the same model) is fused with Postgres `ts_rank_cd` as `0.6 × similarity + 0.4 × text rank`.
2. **Filter.** Chunks with a prompt-injection risk score of 0.7 or more are quarantined and never reach the model.
3. **Fence.** Trusted instructions go in the system prompt; every retrieved source, and the question itself, is passed as fenced, untrusted data.
4. **Generate.** The model must return JSON matching a strict schema. Invalid output is retried once with the validation error fed back.
5. **Verify citations.** Each claim must cite a source that was actually retrieved for this request and quote it word for word (case-, whitespace- and punctuation-insensitive). It must be lexically supported by that quote, and must not quote instruction-like text.
6. **Calibrate.** Confidence can only be lowered relative to what the model claimed. Claims without a valid citation are dropped, and if none survive the answer is "Not enough evidence".
7. **Log.** The question, the validated answer, the retrieved chunk ids and the provider that answered are logged to `qa_logs`.

Documents are split by a sentence-aware chunker (about 900 characters with 150 characters of overlap), so citation quotes stay valid substrings of a chunk.

---

## AI provider layer

| Provider | Generation model | Embedding model |
| :--- | :--- | :--- |
| Google Gemini (default) | `gemini-flash-lite-latest` | `gemini-embedding-001` |
| OpenAI or any compatible endpoint | `gpt-4o-mini` | `text-embedding-3-small` |
| Anthropic | `claude-sonnet-4-5` | server default |
| Ollama (self-hosted) | `llama3.1` | `nomic-embed-text` |
| Offline | Extractive: every sentence is copied from a source | Signed feature hashing of stemmed terms and bigrams |

- **Automatic fallback.** Remote providers are wrapped in a fallback provider. On errors, rate limits or timeouts, the call is answered offline and the remote provider is retried after a 60-second cool-down. The answer always shows which provider produced it.
- **Key resolution per request:** workspace "external AI off" switch, then the requester's personal Gemini key, then the workspace's own key, then the server default.
- **Bring your own key.** Personal and workspace keys are encrypted at rest with AES-256-GCM in tables that tenant roles cannot read. The browser only ever sees the provider, model and last four characters.
- **Human in the loop.** Retros, briefs, meeting extractions and `/decision` structuring are always saved as drafts or suggestions for a person to review; database triggers and row-level security stop unreviewed retros and briefs from being published or indexed.

---

## Data model and multi-tenancy

- **42 tables, 20 migrations** of plain SQL, applied in order, each in its own transaction.
- **Row-level security on 24 tables with 38 policies.** The app connects through two non-owner roles, `productlore_app` and `productlore_worker`, so isolation between workspaces is enforced by Postgres itself, not just by application code. Retrieval queries also keep an explicit workspace filter as a second guard.
- **11 triggers** guard invariants: drafts must be reviewed before publishing, a workspace always keeps an owner, and deletions are written to a delete log.
- **Search columns** are generated `tsvector` columns with GIN indexes, and `chunks.embedding` is a `vector(1536)` column with an HNSW (`vector_cosine_ops`) index.
- **Four seeded demo workspaces** (analytics, customer support, project management and payments products) give the demo realistic decisions, assumptions, meetings and sources.

---

## Background jobs

| Job | Purpose |
| :--- | :--- |
| `document.process` | Sanitise, risk-score, chunk and embed an ingested document |
| `decision.index` / `learning.index` | Make decisions and published learnings citable in Ask why |
| `assumptions.watch` | Compare new evidence with live assumptions and flag contradictions |
| `retro.draft` / `brief.draft` | Draft retros and context briefs for human review |
| `connector.sync` | Incremental pull from each connected source using a stored cursor; for Linear and Jira it also pushes local task edits back |

The queue lives in Postgres: jobs are claimed with `FOR UPDATE SKIP LOCKED`, deduplicated by key, retried with backoff up to a maximum number of attempts, and time-boxed at five minutes. Every job runs inside a workspace-scoped worker transaction, so row-level security applies to background work too. Worker heartbeats let Settings show whether jobs are being processed.

---

## Security

- **Passwords** are hashed with scrypt (N = 2^15, r = 8, p = 1); failed sign-ins are throttled per account and IP.
- **Sessions** are 32-byte random tokens; only a keyed SHA-256 hash is stored, so a database leak cannot be replayed. Cookies are `HttpOnly`, `SameSite=Lax` and `Secure` in production.
- **OAuth** flows use signed, single-use `state` values bound to the user and workspace. Google sign-in requests only `openid email profile`, and Drive access is `drive.readonly`.
- **Connector credentials** are AES-256-GCM encrypted and decrypted only server-side.
- **HTTP headers:** a strict Content-Security-Policy with no third-party hosts, `X-Frame-Options: DENY`, `nosniff`, a strict referrer policy, a Permissions-Policy (microphone for this site only) and HSTS on HTTPS.
- **No raw HTML.** Model output and ingested text are rendered as plain React text, and the ESLint rule `react/no-danger` is set to error.
- **Prompt-injection defence in depth:** Unicode and control-character sanitising, heuristic risk scoring per document and chunk, quarantine, fenced prompts, schema-only outputs and verbatim citation checks.
- **Slack** requests are signature-verified and rejected if older than five minutes. The cron endpoint requires a bearer secret compared in constant time.
- **Security audit** (`npm run security:audit`) runs an exhaustive cross-tenant attack on every table, HTTP checks with real sessions and forged workspace cookies, and a 17-case prompt-injection red-team corpus.

---

## Testing and quality

- **172 Vitest tests in 19 files:** 5 unit, 13 integration and 1 security suite.
- Integration tests run against a real Postgres engine. Global setup boots an in-memory **PGlite + pgvector** server on a free port, then migrates and seeds it, so the suite needs no Docker or external database.
- **End-to-end:** `npm run test:e2e` drives every main user flow in headless Chrome with Puppeteer against a running app.
- **CI gate:** `npm run ci` runs lint, type check, tests and a production build.
- **Size:** about 27,000 lines of TypeScript across 192 source files, 1,200 lines of SQL and 3,200 lines of tests.

---

## Project structure

```text
src/
  app/
    (app)/          authenticated pages: dashboard, ask, decisions, assumptions,
                    experiments, library, briefs, tasks, cycles, timeline,
                    meetings, sources, review, activity, notifications, settings
    (auth)/         login, signup, invite, onboarding
    actions/        Server Actions (auth, workspace, search, AI assists)
    api/            Route Handlers: health, jobs/run, export, avatars,
                    Google sign-in, OAuth callbacks, Slack commands and interactions
    share/[token]/  public read-only share pages
  components/       app shell, sidebar, command palette, timeline, burndown, UI kit
  lib/
    ai/             provider registry, Gemini, OpenAI, Anthropic, Ollama, offline,
                    prompts, schemas, policy, encrypted keys
    citations/      citation validation and confidence calibration
    connectors/     Slack, Drive, Jira, Linear, Notion, Confluence
    db/             connection pool, tenant / worker / owner transactions, migrator
    jobs/           queue, runner, serverless runner, heartbeats
    security/       crypto, prompt-injection scanner, security audit
    services/       domain logic: records, retrieval, Ask why, assumptions,
                    drafts, meetings, tasks, cycles, blast radius, exports
    sync/           two-way Linear and Jira issue sync
    text/ files/    chunking, tokenising, file extraction
  worker/           background worker entry point
db/migrations/      001-020 SQL migrations
scripts/            migrate, seed, reindex, local Postgres, PGlite server, security audit
tests/              unit, integration, security, e2e
```

---

## Getting started

> **Requirements:** Node.js 22.12 or later, on macOS or Linux.

```sh
git clone https://github.com/Swe-9/ProductLore.git
cd ProductLore
npm install
cp .env.example .env      # then set SESSION_SECRET and ENCRYPTION_KEY
npm run db:postgres       # Postgres 17 + pgvector on 127.0.0.1:54410 (data in ./.pgdata)
npm run db:migrate && npm run db:seed
npm run dev:all           # web on http://localhost:3100 + background worker
```

`npm run db:postgres` builds PostgreSQL 17.6 and pgvector 0.8.1 from source once (about two minutes). For a zero-install database, use `npm run db:local`, which runs PGlite on port 54320.

Open **http://localhost:3100** and click **Try the demo, no sign-up needed**, or sign in as one of the sample people listed on the sign-in page. The password for every demo account is `productlore-demo-2026`.

Connector setup (Gemini, Slack, Google Drive) is described in [docs/integrations.md](docs/integrations.md).

---

## Deployment

**Vercel** (the live demo): set `DATABASE_URL` to a managed Postgres with pgvector, `DATABASE_SSL=require`, `APP_URL`, `SESSION_SECRET`, `ENCRYPTION_KEY`, `CRON_SECRET` and, for the public demo button, `SHOW_DEMO_LOGINS=true`. On Vercel, jobs run inline (`VERCEL=1`), and [`vercel.json`](vercel.json) schedules `/api/jobs/run` daily.

**Docker:** the multi-stage `Dockerfile` (`node:24-slim`, Next.js standalone output) builds one image that runs the web app, the worker, migrations or the seed:

```sh
docker compose up --build                  # pgvector/pgvector:pg17, migrate, web and worker
docker compose run --rm migrate seed       # optional demo workspaces
```

---

## Configuration

Settings are validated with Zod at startup ([`src/lib/env.ts`](src/lib/env.ts)), and the app refuses to start with invalid config. The main ones are below; [`.env.example`](.env.example) documents every option.

| Variable | Purpose |
| :--- | :--- |
| `DATABASE_URL`, `DATABASE_SSL` | Postgres connection and TLS mode (`disable`, `require` or `no-verify`) |
| `APP_URL` | Public URL, used for OAuth redirects and HSTS |
| `SESSION_SECRET`, `ENCRYPTION_KEY` | Session-token hashing and AES-256-GCM key for stored credentials |
| `LLM_PROVIDER`, `EMBEDDING_PROVIDER` | `auto`, `gemini`, `openai`, `anthropic`, `ollama` or `local` |
| `GEMINI_API_KEY`, `OPENAI_API_KEY`, `ANTHROPIC_API_KEY` | Server-default AI keys (all optional) |
| `QUARANTINE_RISK_THRESHOLD` | Prompt-injection risk score above which chunks are excluded (default 0.7) |
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` | Google sign-in and the Drive connector |
| `SLACK_APP_TOKEN`, `SLACK_SIGNING_SECRET` | Slack Socket Mode or signed HTTP mode |
| `WORKER_CONCURRENCY` | Parallel jobs per worker (default 2) |
| `CRON_SECRET`, `PRODUCTLORE_INLINE_JOBS` | Serverless job runner settings |
| `SHOW_DEMO_LOGINS`, `ALLOW_SIGNUP` | Demo sign-in list and open sign-up |

---

## Commands

| Command | What it does |
| :--- | :--- |
| `npm run dev:all` | Web app (port 3100) and supervised background worker |
| `npm run db:postgres` / `db:postgres:stop` | Start or stop the local Postgres (port 54410) |
| `npm run db:local` | Zero-install PGlite database (port 54320) |
| `npm run db:migrate` / `db:seed` / `db:reset` | Apply migrations / load demo data / drop, migrate and seed |
| `npm run db:reindex` | Re-embed every workspace after changing the embedding provider |
| `npm test` | 172 unit, integration and security tests on in-memory Postgres |
| `npm run test:e2e` | Browser end-to-end flows (app must be running) |
| `npm run security:audit` | Tenant-isolation, HTTP and prompt-injection audit |
| `npm run lint` · `typecheck` · `build` | ESLint, TypeScript and a production build |
| `npm run ci` | Lint, type check, tests and production build in sequence |

---

## Author

<div align="center">

Productlore is designed and built by **Sweta Singh**.

[![LinkedIn](https://img.shields.io/badge/Connect_on_LinkedIn-0a66c2?style=for-the-badge&logo=linkedin&logoColor=white)](https://www.linkedin.com/in/sweta-singh-2956b1168/)

</div>
