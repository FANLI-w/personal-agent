import { z } from 'zod'
import { Id, Version, Instant, ErrorResponse, errorStatus, data, page } from './models.js'

/**
 * Assistant topics are the personal-assistant domain's topic sub-item. They are
 * owner and agent scoped, not conversation scoped: one personal assistant has one
 * conversation. Preferences stay in personal_memories and assistant notes stay in
 * assistant_memories; a topic body never becomes either of them automatically.
 */
export const AssistantTopicState = z.enum(['active', 'paused', 'closed'])
export const AssistantTopicTitleStatus = z.enum(['provisional', 'final'])
export const AssistantTopicOrigin = z.enum(['curator', 'owner'])

export const AssistantTopicDecision = z.strictObject({
  text: z.string().trim().min(1).max(300),
  status: z.enum(['confirmed', 'superseded']).default('confirmed'),
})

export const AssistantTopicNote = z.strictObject({
  kind: z.enum(['observation', 'idea', 'risk', 'reference', 'other']).default('observation'),
  text: z.string().trim().min(1).max(300),
  importance: z.enum(['low', 'medium', 'high']).default('medium'),
  status: z.enum(['observed', 'confirmed', 'obsolete']).default('observed'),
  sourceRefs: z.array(Id).max(5).default([]),
})

/** Fixed six sections; notes stays semi-open. Byte limits are enforced by the service. */
export const AssistantTopicBody = z.strictObject({
  context: z.string().trim().max(1000).default(''),
  decisions: z.array(AssistantTopicDecision).max(20).default([]),
  openQuestions: z.array(z.string().trim().min(1).max(300)).max(10).default([]),
  next: z.array(z.string().trim().min(1).max(300)).max(10).default([]),
  constraints: z.array(z.string().trim().min(1).max(300)).max(10).default([]),
  notes: z.array(AssistantTopicNote).max(10).default([]),
})
export const emptyAssistantTopicBody = AssistantTopicBody.parse({})

/** One topic assertion. Entries are the read source; body stays as a legacy projection. */
export const AssistantTopicEntry = z.strictObject({
  id: Id,
  section: z.enum(['decision', 'open_question', 'next', 'constraint']),
  text: z.string().trim().min(1).max(300),
  status: z.enum(['active', 'resolved', 'revoked']),
  resolution: z.enum(['superseded', 'done', 'obsolete']).nullable(),
  position: z.number().int().nonnegative(),
})

export const AssistantTopic = z.strictObject({
  id: Id,
  assistantId: Id,
  title: z.string().trim().min(1).max(60),
  titleStatus: AssistantTopicTitleStatus,
  summary: z.string().trim().min(1).max(300),
  /** Defaults keep revisions written before the entry migration readable. */
  context: z.string().trim().max(400).default(''),
  entries: z.array(AssistantTopicEntry).max(100).default([]),
  /** Legacy projection kept only so revisions written before the cutover still parse. */
  body: AssistantTopicBody.optional(),
  state: AssistantTopicState,
  origin: AssistantTopicOrigin,
  version: Version,
  lastActiveAt: Instant,
  createdAt: Instant,
  updatedAt: Instant,
  allowedActions: z.array(z.enum(['edit', 'close', 'resume'])).max(3),
})

/** Retrieval projection: title and summary only; detail is fetched by id. */
export const AssistantTopicIndex = z.strictObject({
  id: Id,
  assistantId: Id,
  title: z.string().min(1).max(60),
  titleStatus: AssistantTopicTitleStatus,
  summary: z.string().min(1).max(300),
  state: AssistantTopicState,
  origin: AssistantTopicOrigin,
  version: Version,
  lastActiveAt: Instant,
  updatedAt: Instant,
})

export const AssistantTopicAdd = z.strictObject({
  section: z.enum(['decision', 'open_question', 'next', 'constraint']),
  text: z.string().trim().min(1).max(300),
  sourceMessageId: z.string().trim().min(1).max(128).optional(),
})
export const AssistantTopicReplace = z.strictObject({
  id: z.string().regex(/^[dqnc][1-9]\d{0,2}$/),
  text: z.string().trim().min(1).max(300),
})
export const AssistantTopicRetire = z.strictObject({
  id: z.string().regex(/^[dqnc][1-9]\d{0,2}$/),
  resolution: z.enum(['superseded', 'done', 'obsolete']),
})

export const AssistantTopicInput = z.strictObject({
  assistantId: Id,
  title: z.string().trim().min(1).max(60),
  summary: z.string().trim().min(1).max(300),
  context: z.string().trim().max(400).optional(),
  add: z.array(AssistantTopicAdd).max(3).optional(),
  body: AssistantTopicBody.optional(),
})

export const AssistantTopicUpdate = z.strictObject({
  expectedVersion: Version,
  title: z.string().trim().min(1).max(60).optional(),
  summary: z.string().trim().min(1).max(300).optional(),
  context: z.string().trim().max(400).optional(),
  add: z.array(AssistantTopicAdd).max(3).optional(),
  replace: z.array(AssistantTopicReplace).max(3).optional(),
  retire: z.array(AssistantTopicRetire).max(3).optional(),
  body: AssistantTopicBody.optional(),
}).refine(value => (value.replace?.length ?? 0) + (value.retire?.length ?? 0) <= 3, {
  message: 'replace 与 retire 合计不超过 3 条',
})

export const AssistantTopicHistory = z.strictObject({
  topic: AssistantTopic,
  revisions: z.array(AssistantTopic).max(100),
})

export type AssistantTopicState = z.infer<typeof AssistantTopicState>
export type AssistantTopicBody = z.infer<typeof AssistantTopicBody>
export type AssistantTopic = z.infer<typeof AssistantTopic>
export type AssistantTopicIndex = z.infer<typeof AssistantTopicIndex>
export type AssistantTopicInput = z.infer<typeof AssistantTopicInput>
export type AssistantTopicUpdate = z.infer<typeof AssistantTopicUpdate>
export type AssistantTopicHistory = z.infer<typeof AssistantTopicHistory>

const empty = z.strictObject({})
const id = z.strictObject({ id: Id })
const headers = z.strictObject({ 'Idempotency-Key': z.string().regex(/^[A-Za-z0-9_-]{16,128}$/) })
const pagination = z.strictObject({ cursor: z.string().max(2048).optional(), limit: z.number().int().min(1).max(100).default(30) })
function route<P extends z.ZodType, Q extends z.ZodType, B extends z.ZodType, R extends z.ZodType>(
  method: 'GET' | 'POST',
  path: string,
  params: P,
  query: Q,
  body: B,
  response: R,
  status: number,
  rule: string,
) {
  return {
    method,
    path: `/api/v1${path}`,
    stage: 'CHAT1' as const,
    implemented: true,
    access: 'session' as const,
    status,
    rule,
    idempotent: method !== 'GET',
    request: z.strictObject({ params, query, headers: method === 'GET' ? empty : headers, body }),
    response,
    errors: ErrorResponse,
    errorStatuses: errorStatus,
  }
}

export const assistantTopicRoutes = {
  assistantTopics: route('GET', '/me/assistant-topics', empty, pagination.extend({ assistantId: Id, state: z.enum(['active', 'paused', 'closed', 'all']).default('all') }), z.null(), page(AssistantTopicIndex), 200, 'Current owner only. Lists own agent topics by state; index fields only, no body.'),
  assistantTopic: route('GET', '/me/assistant-topics/{id}', id, empty, z.null(), data(AssistantTopic), 200, 'Current owner only. Full topic including body; closed topics stay readable.'),
  createAssistantTopic: route('POST', '/me/assistant-topics', empty, empty, AssistantTopicInput, data(AssistantTopic), 201, 'Owner manual creation for an owned personal_agent. Joins the single active topic slot; no model call.'),
  updateAssistantTopic: route('POST', '/me/assistant-topics/{id}', id, empty, AssistantTopicUpdate, data(AssistantTopic), 200, 'Current owner only; exact version; title, summary or body. Body stays within 4KB and notes within 10 items.'),
  closeAssistantTopic: route('POST', '/me/assistant-topics/{id}/close', id, empty, z.strictObject({ expectedVersion: Version }), data(AssistantTopic), 200, 'Current owner only; exact version. Closes the topic without deleting it; closed topics are never injected and stay readable and resumable.'),
  resumeAssistantTopic: route('POST', '/me/assistant-topics/{id}/resume', id, empty, z.strictObject({ expectedVersion: Version }), data(AssistantTopic), 200, 'Current owner only; exact version. Resumes a paused or closed topic and pauses the previous active topic for this assistant.'),
  assistantTopicHistory: route('GET', '/me/assistant-topics/{id}/history', id, empty, z.null(), data(AssistantTopicHistory), 200, 'Current owner only. At most 100 revisions, newest first after reverse; closed topics keep history.'),
} as const
