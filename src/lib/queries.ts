/** Read models for pages. All functions take an RLS-scoped (withTenant) client. */
import { type Queryable, many, maybeOne } from '@/lib/db'

export interface Member {
  id: string
  name: string
  email: string
  role: string
}
export interface Area {
  id: string
  name: string
  slug: string
  description: string
}

export const listMembers = (c: Queryable) =>
  many<Member>(c, `select u.id, u.name, u.email, m.role from memberships m join users u on u.id = m.user_id order by u.name`)

export const listAreas = (c: Queryable) => many<Area>(c, `select id, name, slug, description from product_areas order by name`)

export interface DecisionRow {
  id: string
  title: string
  choice: string
  status: string
  decided_at: string | null
  owner_name: string | null
  area_name: string | null
  assumption_count: number
  at_risk_count: number
  evidence_count: number
}

export const listDecisions = (c: Queryable, opts: { q?: string; areaId?: string } = {}) =>
  many<DecisionRow>(
    c,
    `select d.id, d.title, d.choice, d.status, d.decided_at::text, u.name as owner_name, a.name as area_name,
            (select count(*)::int from decision_assumptions da where da.decision_id = d.id) as assumption_count,
            (select count(*)::int from decision_assumptions da join assumptions s on s.id = da.assumption_id
               where da.decision_id = d.id and s.status in ('at_risk', 'invalidated')) as at_risk_count,
            (select count(*)::int from evidence_links e where e.decision_id = d.id) as evidence_count
     from decisions d left join users u on u.id = d.owner_id left join product_areas a on a.id = d.area_id
     where ($1::text is null or d.title ilike '%' || $1 || '%' or d.rationale ilike '%' || $1 || '%' or d.context ilike '%' || $1 || '%')
       and ($2::uuid is null or d.area_id = $2)
     order by d.decided_at desc nulls last, d.created_at desc`,
    [opts.q || null, opts.areaId || null],
  )

export interface DecisionDetail {
  id: string
  title: string
  context: string
  options: { title: string; description?: string; pros?: string; cons?: string }[]
  choice: string
  rationale: string
  status: string
  decided_at: string | null
  owner_id: string | null
  owner_name: string | null
  area_id: string | null
  area_name: string | null
  created_at: string
  updated_at: string
}

export const getDecision = (c: Queryable, id: string) =>
  maybeOne<DecisionDetail>(
    c,
    `select d.id, d.title, d.context, d.options, d.choice, d.rationale, d.status, d.decided_at::text, d.owner_id, u.name as owner_name,
            d.area_id, a.name as area_name, d.created_at::text, d.updated_at::text
     from decisions d left join users u on u.id = d.owner_id left join product_areas a on a.id = d.area_id where d.id = $1`,
    [id],
  )

export interface EvidenceRow {
  id: string
  document_id: string
  title: string
  source_type: string
  url: string | null
  note: string
  stance: string
  created_at: string
}

export const listEvidence = (c: Queryable, target: 'decision' | 'assumption', id: string) =>
  many<EvidenceRow>(
    c,
    `select e.id, e.document_id, d.title, d.source_type, d.url, e.note, e.stance, e.created_at::text
     from evidence_links e join documents d on d.id = e.document_id
     where ${target === 'decision' ? 'e.decision_id' : 'e.assumption_id'} = $1 order by e.created_at`,
    [id],
  )

export interface AssumptionRow {
  id: string
  statement: string
  confidence: number
  review_date: string
  last_validated_at: string
  status: string
  invalidation_signals: string[]
  owner_id: string | null
  owner_name: string | null
  area_id: string | null
  area_name: string | null
  open_flags: number
  decision_count: number
}

const ASSUMPTION_SELECT = `select s.id, s.statement, s.confidence, s.review_date::text, s.last_validated_at::text, s.status, s.invalidation_signals,
  s.owner_id, u.name as owner_name, s.area_id, a.name as area_name,
  (select count(*)::int from assumption_flags f where f.assumption_id = s.id and f.status = 'open') as open_flags,
  (select count(*)::int from decision_assumptions da where da.assumption_id = s.id) as decision_count
  from assumptions s left join users u on u.id = s.owner_id left join product_areas a on a.id = s.area_id`

export const listAssumptions = (c: Queryable, opts: { status?: string; areaId?: string } = {}) =>
  many<AssumptionRow>(
    c,
    `${ASSUMPTION_SELECT} where ($1::text is null or s.status = $1) and ($2::uuid is null or s.area_id = $2)
     order by (s.status = 'at_risk') desc, s.review_date`,
    [opts.status || null, opts.areaId || null],
  )

export const getAssumption = (c: Queryable, id: string) => maybeOne<AssumptionRow>(c, `${ASSUMPTION_SELECT} where s.id = $1`, [id])

export interface FlagRow {
  id: string
  assumption_id: string
  statement: string
  kind: string
  quote: string | null
  explanation: string
  confidence: number | null
  status: string
  document_id: string | null
  document_title: string | null
  source_type: string | null
  document_url: string | null
  created_at: string
  resolved_at: string | null
  resolver_name: string | null
  resolution_note: string | null
  owner_name: string | null
}

export const listFlags = (c: Queryable, opts: { assumptionId?: string; status?: string } = {}) =>
  many<FlagRow>(
    c,
    `select f.id, f.assumption_id, s.statement, f.kind, f.quote, f.explanation, f.confidence, f.status, f.document_id,
            d.title as document_title, d.source_type, d.url as document_url, f.created_at::text, f.resolved_at::text,
            r.name as resolver_name, f.resolution_note, o.name as owner_name
     from assumption_flags f join assumptions s on s.id = f.assumption_id
     left join documents d on d.id = f.document_id left join users r on r.id = f.resolved_by left join users o on o.id = s.owner_id
     where ($1::uuid is null or f.assumption_id = $1) and ($2::text is null or f.status = $2)
     order by f.created_at desc limit 100`,
    [opts.assumptionId || null, opts.status || null],
  )

export const linkedDecisionsForAssumption = (c: Queryable, id: string) =>
  many<{ id: string; title: string; decided_at: string | null }>(
    c,
    `select d.id, d.title, d.decided_at::text from decision_assumptions da join decisions d on d.id = da.decision_id where da.assumption_id = $1 order by d.decided_at desc`,
    [id],
  )

export const linkedAssumptionsForDecision = (c: Queryable, id: string) =>
  many<AssumptionRow>(c, `${ASSUMPTION_SELECT} join decision_assumptions da on da.assumption_id = s.id where da.decision_id = $1 order by s.created_at`, [id])

export interface DocumentRow {
  id: string
  title: string
  source_type: string
  url: string | null
  author: string | null
  source_created_at: string | null
  status: string
  risk_score: number
  risk_reasons: string[]
  area_name: string | null
  ingested_at: string
  chunk_count: number
}

export const listDocuments = (c: Queryable, opts: { q?: string; type?: string; limit?: number } = {}) =>
  many<DocumentRow>(
    c,
    `select d.id, d.title, d.source_type, d.url, d.author, d.source_created_at::text, d.status, d.risk_score, d.risk_reasons,
            a.name as area_name, d.ingested_at::text, (select count(*)::int from chunks ch where ch.document_id = d.id) as chunk_count
     from documents d left join product_areas a on a.id = d.area_id
     where ($1::text is null or d.title ilike '%' || $1 || '%' or d.content ilike '%' || $1 || '%')
       and ($2::source_type is null or d.source_type = $2::source_type)
     order by d.ingested_at desc limit $3`,
    [opts.q || null, opts.type || null, opts.limit ?? 200],
  )

export const getDocument = (c: Queryable, id: string) =>
  maybeOne<DocumentRow & { content: string; error: string | null; metadata: Record<string, unknown> }>(
    c,
    `select d.id, d.title, d.source_type, d.url, d.author, d.source_created_at::text, d.status, d.risk_score, d.risk_reasons,
            a.name as area_name, d.ingested_at::text, d.content, d.error, d.metadata,
            (select count(*)::int from chunks ch where ch.document_id = d.id) as chunk_count
     from documents d left join product_areas a on a.id = d.area_id where d.id = $1`,
    [id],
  )

export interface ExperimentRow {
  id: string
  title: string
  kind: string
  hypothesis: string
  status: string
  start_date: string | null
  end_date: string | null
  owner_id: string | null
  owner_name: string | null
  area_id: string | null
  area_name: string | null
  decision_id: string | null
  decision_title: string | null
  notes: string
  metrics_met: number
  metrics_measured: number
  metric_count: number
}

const EXPERIMENT_SELECT = `select e.id, e.title, e.kind, e.hypothesis, e.status, e.start_date::text, e.end_date::text, e.owner_id, u.name as owner_name,
  e.area_id, a.name as area_name, e.decision_id, d.title as decision_title, e.notes,
  (select count(*)::int from experiment_metrics m where m.experiment_id = e.id and m.actual is not null
     and ((m.direction = 'increase' and m.actual >= m.predicted) or (m.direction = 'decrease' and m.actual <= m.predicted))) as metrics_met,
  (select count(*)::int from experiment_metrics m where m.experiment_id = e.id and m.actual is not null) as metrics_measured,
  (select count(*)::int from experiment_metrics m where m.experiment_id = e.id) as metric_count
  from experiments e left join users u on u.id = e.owner_id left join product_areas a on a.id = e.area_id left join decisions d on d.id = e.decision_id`

export const listExperiments = (c: Queryable) => many<ExperimentRow>(c, `${EXPERIMENT_SELECT} order by e.start_date desc nulls first, e.created_at desc`)
export const getExperiment = (c: Queryable, id: string) => maybeOne<ExperimentRow>(c, `${EXPERIMENT_SELECT} where e.id = $1`, [id])

export interface MetricRow {
  id: string
  name: string
  unit: string
  direction: 'increase' | 'decrease'
  baseline: number | null
  predicted: number
  actual: number | null
}
export const listMetrics = (c: Queryable, experimentId: string) =>
  many<MetricRow>(c, `select id, name, unit, direction, baseline, predicted, actual from experiment_metrics where experiment_id = $1 order by name`, [experimentId])

export interface LearningRow {
  id: string
  title: string
  summary: string
  status: string
  origin: string
  provider: string | null
  area_name: string | null
  experiment_id: string | null
  experiment_title: string | null
  created_at: string
  published_at: string | null
  reviewer_name: string | null
  rank?: number
}

const LEARNING_SELECT = `select l.id, l.title, l.summary, l.status, l.origin, l.provider, a.name as area_name, l.experiment_id, e.title as experiment_title,
  l.created_at::text, l.published_at::text, r.name as reviewer_name
  from learnings l left join product_areas a on a.id = l.area_id left join experiments e on e.id = l.experiment_id left join users r on r.id = l.reviewed_by`

/** Full-text search across published learnings. */
export const searchLearnings = (c: Queryable, q: string | undefined) =>
  q && q.trim()
    ? many<LearningRow>(
        c,
        `select * from (${LEARNING_SELECT.replace('select l.id', 'select ts_rank(l.search, websearch_to_tsquery(\'english\', $1)) as rank, l.id')}
          where l.status = 'published' and l.search @@ websearch_to_tsquery('english', $1)) x order by rank desc limit 50`,
        [q.slice(0, 200)],
      )
    : many<LearningRow>(c, `${LEARNING_SELECT} where l.status = 'published' order by l.published_at desc limit 100`)

export const listLearningsForExperiment = (c: Queryable, experimentId: string) =>
  many<LearningRow>(c, `${LEARNING_SELECT} where l.experiment_id = $1 order by l.created_at desc`, [experimentId])

export const getLearning = (c: Queryable, id: string) =>
  maybeOne<LearningRow & { body: Record<string, unknown>; review_note: string | null; reviewed_at: string | null }>(
    c,
    `${LEARNING_SELECT.replace('r.name as reviewer_name', 'r.name as reviewer_name, l.body, l.review_note, l.reviewed_at::text')} where l.id = $1`,
    [id],
  )

export interface BriefRow {
  id: string
  title: string
  status: string
  area_id: string
  area_name: string
  provider: string | null
  created_at: string
  published_at: string | null
  reviewer_name: string | null
}

const BRIEF_SELECT = `select b.id, b.title, b.status, b.area_id, a.name as area_name, b.provider, b.created_at::text, b.published_at::text, r.name as reviewer_name
  from briefs b join product_areas a on a.id = b.area_id left join users r on r.id = b.reviewed_by`

export const listBriefs = (c: Queryable) => many<BriefRow>(c, `${BRIEF_SELECT} order by b.created_at desc limit 100`)
export const getBrief = (c: Queryable, id: string) =>
  maybeOne<BriefRow & { content: Record<string, unknown>; review_note: string | null }>(c, `${BRIEF_SELECT.replace('r.name as reviewer_name', 'r.name as reviewer_name, b.content, b.review_note')} where b.id = $1`, [id])

export const listDrafts = async (c: Queryable) => ({
  learnings: await many<LearningRow>(c, `${LEARNING_SELECT} where l.status = 'draft' order by l.created_at desc`),
  briefs: await many<BriefRow>(c, `${BRIEF_SELECT} where b.status = 'draft' order by b.created_at desc`),
})

export const pendingJobs = (c: Queryable, types: string[]) =>
  many<{ id: number; type: string; status: string; payload: Record<string, unknown>; last_error: string | null }>(
    c,
    `select id, type, status, payload, last_error from jobs where type = any($1) and status in ('queued', 'running') order by created_at desc limit 20`,
    [types],
  )

export const listAttachments = (c: Queryable, target: 'decision' | 'assumption' | 'experiment' | 'document', targetId: string) =>
  many<{ id: string; file_name: string; mime: string; bytes: number; caption: string; data_url: string | null; document_id: string | null; created_at: string; author: string | null }>(
    c,
    `select a.id, a.file_name, a.mime, a.bytes, a.caption, a.data_url, a.document_id, a.created_at::text, u.name as author
     from attachments a left join users u on u.id = a.created_by where a.target = $1 and a.target_id = $2 order by a.created_at`,
    [target, targetId],
  )
