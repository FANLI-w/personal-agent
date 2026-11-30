import { z } from 'zod'
import { data, ErrorResponse, errorStatus, Id, Version } from './models.js'

export const scopedMemoryLimits = { title: 120, text: 1600 } as const

const kind = z.enum(['decision', 'progress', 'thread', 'note'])
const content = {
  title: z.string().trim().min(1).max(scopedMemoryLimits.title),
  text: z.string().trim().min(1).max(scopedMemoryLimits.text),
  kind,
}
export const ScopedMemoryWrite = z.union([
  z.strictObject({ ...content, status: z.literal('active') }),
  z.strictObject({
    ...content,
    status: z.enum(['active', 'resolved', 'revoked']),
    id: z.string().regex(/^memory_[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/),
    expectedVersion: Version,
  }),
])

export const ScopedMemoryEntry = z.strictObject({
  id: Id,
  title: z.string(),
  text: z.string(),
  kind: z.enum([...kind.options, 'preference']),
  status: z.enum(['active', 'resolved']),
  version: Version,
  editable: z.boolean(),
})
export const ScopedMemorySnapshot = z.strictObject({
  current: z.string(),
  log: z.string(),
  canWrite: z.boolean(),
  entries: z.array(ScopedMemoryEntry).max(50),
})
export type ScopedMemoryEntry = z.infer<typeof ScopedMemoryEntry>
export type ScopedMemoryWrite = z.infer<typeof ScopedMemoryWrite>

const empty = z.strictObject({})
const headers = z.strictObject({ 'Idempotency-Key': z.string().regex(/^[A-Za-z0-9_-]{16,128}$/) })
const labParams = z.strictObject({ labId: Id })
const taskParams = z.strictObject({ taskId: Id })

function route<P extends z.ZodType, B extends z.ZodType>(
  method: 'GET' | 'PUT',
  path: string,
  params: P,
  body: B,
  rule: string,
) {
  return {
    method,
    path: '/api/v1' + path,
    stage: 'MEMORY1' as const,
    implemented: true,
    access: 'session',
    status: 200,
    rule,
    idempotent: method === 'PUT',
    request: z.strictObject({ params, query: empty, headers: method === 'PUT' ? headers : empty, body }),
    response: data(ScopedMemorySnapshot),
    errors: ErrorResponse,
    errorStatuses: errorStatus,
  }
}

const personal = '/me/scoped-memory'
const lab = '/labs/{labId}/scoped-memory'
const project = '/tasks/{taskId}/scoped-memory'
const read = 'Read authorized entries and their UTF-8 memory_current.md and memory_log.md views.'
const write = 'Write a scoped entry with live permission checks. Updates require the existing ID and expected version.'

export const scopedMemoryRoutes = {
  personalScopedMemory: route('GET', personal, empty, z.null(), read),
  savePersonalScopedMemory: route('PUT', personal, empty, ScopedMemoryWrite, write),
  labScopedMemory: route('GET', lab, labParams, z.null(), read),
  saveLabScopedMemory: route('PUT', lab, labParams, ScopedMemoryWrite, write),
  projectScopedMemory: route('GET', project, taskParams, z.null(), read),
  saveProjectScopedMemory: route('PUT', project, taskParams, ScopedMemoryWrite, write),
} as const
