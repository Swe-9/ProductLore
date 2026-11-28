import { z } from 'zod'

/** Structured model outputs. Free text is never accepted from a model. */

export const confidenceLabel = z.enum(['high', 'medium', 'low'])
export type ConfidenceLabel = z.infer<typeof confidenceLabel>

export const citationSchema = z.object({
  sourceId: z.string().min(1).max(120),
  quote: z.string().min(1).max(800),
})

export const claimSchema = z.object({
  text: z.string().min(1).max(1000),
  confidence: confidenceLabel,
  citations: z.array(citationSchema).max(6),
})
export type RawClaim = z.infer<typeof claimSchema>

export const answerOutputSchema = z.object({
  status: z.enum(['answered', 'insufficient_evidence']),
  claims: z.array(claimSchema).max(8),
})
export type AnswerOutput = z.infer<typeof answerOutputSchema>

export const contradictionOutputSchema = z.object({
  verdicts: z
    .array(
      z.object({
        assumptionId: z.string().min(1).max(120),
        sourceId: z.string().min(1).max(120),
        relation: z.enum(['contradicts', 'supports', 'unrelated']),
        confidence: z.number().min(0).max(1),
        quote: z.string().max(800),
        explanation: z.string().max(600),
      }),
    )
    .max(60),
})
export type ContradictionOutput = z.infer<typeof contradictionOutputSchema>

export const retroOutputSchema = z.object({
  outcome: z.array(claimSchema).max(6),
  whatWorked: z.array(claimSchema).max(6),
  whatDidNot: z.array(claimSchema).max(6),
  learnings: z.array(claimSchema).max(6),
  suggestions: z.array(z.string().max(300)).max(6),
})
export type RetroOutput = z.infer<typeof retroOutputSchema>

export const briefOutputSchema = z.object({
  summary: z.array(claimSchema).max(6),
  themes: z.array(claimSchema).max(6),
  openQuestions: z.array(z.string().max(300)).max(6),
})
export type BriefOutput = z.infer<typeof briefOutputSchema>

/** Free text ("we decided X because Y, considered Z") -> decision fields. */
export const structuredDecisionSchema = z.object({
  title: z.string().max(200),
  context: z.string().max(4000),
  options: z
    .array(z.object({ title: z.string().max(200), pros: z.string().max(500), cons: z.string().max(500) }))
    .max(8),
  choice: z.string().max(1000),
  rationale: z.string().max(4000),
  assumptions: z.array(z.string().max(300)).max(5),
})
export type StructuredDecision = z.infer<typeof structuredDecisionSchema>

export const signalSuggestionSchema = z.object({
  signals: z.array(z.string().max(200)).max(5),
})

/** Short "state of the workspace" brief shown at the top of the dashboard. */
export const workspaceSummarySchema = z.object({
  headline: z.string().min(1).max(160),
  summary: z.string().min(1).max(700),
  highlights: z.array(z.object({ kind: z.enum(['progress', 'risk', 'next']), text: z.string().min(1).max(220), sourceId: z.string().max(120) })).max(4),
})
export type WorkspaceSummary = z.infer<typeof workspaceSummarySchema>

/** Proposals extracted from a meeting transcript. Every item quotes the transcript verbatim. */
export const meetingExtractSchema = z.object({
  summary: z.string().max(800),
  decisions: z.array(z.object({ title: z.string().min(3).max(200), choice: z.string().max(1000), rationale: z.string().max(2000), quote: z.string().max(500) })).max(8),
  assumptions: z.array(z.object({ statement: z.string().min(5).max(400), quote: z.string().max(500) })).max(8),
  actionItems: z.array(z.object({ title: z.string().min(3).max(200), owner: z.string().max(120), due: z.string().max(40), quote: z.string().max(500) })).max(15),
  openQuestions: z.array(z.string().max(300)).max(8),
})
export type MeetingExtract = z.infer<typeof meetingExtractSchema>
