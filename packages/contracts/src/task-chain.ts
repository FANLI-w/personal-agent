import { z } from 'zod'
import { Id, Instant, Text, Title, Version } from './models.js'

/**
 * Task chains are short execution records for a plan or personal work task.
 * They reference task facts and do not hold a second task-status authority.
 */
export const TaskChainScope = z.enum(['personal', 'lab'])
export type TaskChainScope = z.infer<typeof TaskChainScope>

export const TaskChain = z.strictObject({
  id: Id,
  scope: TaskChainScope,
  ownerId: Id,
  labId: Id.nullable(),
  unitId: Id,
  sourceVersion: Version,
  version: Version,
  createdAt: Instant,
  updatedAt: Instant,
})
export type TaskChain = z.infer<typeof TaskChain>

/** Display categories derived from source task status. Source status stays in nodes. */
export const TaskChainDisplayStatus = z.enum([
  'pending',
  'active',
  'blocked',
  'in_review',
  'changes_requested',
  'completed',
  'cancelled',
])
export type TaskChainDisplayStatus = z.infer<typeof TaskChainDisplayStatus>

export const TaskChainPoint = z.strictObject({
  id: Id,
  chainId: Id,
  seq: z.number().int().positive(),
  occurredAt: Instant,
  actorId: Id.nullable(),
  action: z.string().trim().min(1).max(80),
  nodeRef: Id.nullable(),
  fromStatus: z.string().trim().min(1).max(80).nullable(),
  toStatus: z.string().trim().min(1).max(80).nullable(),
  sourceKind: z.string().trim().min(1).max(64),
  sourceId: Id.nullable(),
  sourceVersion: Version.nullable(),
  detail: z.string().trim().min(1).max(2000),
})
export type TaskChainPoint = z.infer<typeof TaskChainPoint>

export const TaskChainNode = z.strictObject({
  id: Id,
  title: Title,
  status: z.string().trim().min(1).max(80),
  displayStatus: TaskChainDisplayStatus,
  ownerId: Id.nullable(),
  dependsOn: z.array(Id).max(100),
})
export type TaskChainNode = z.infer<typeof TaskChainNode>

export const TaskChainEdgeKind = z.enum(['decomposes', 'depends_on', 'produces', 'supersedes'])
export const TaskChainEdge = z.strictObject({
  from: Id,
  to: Id,
  kind: TaskChainEdgeKind,
})
export type TaskChainEdge = z.infer<typeof TaskChainEdge>

export const TaskChainStatusCounts = z.strictObject({
  pending: z.number().int().nonnegative(),
  active: z.number().int().nonnegative(),
  blocked: z.number().int().nonnegative(),
  inReview: z.number().int().nonnegative(),
  changesRequested: z.number().int().nonnegative(),
  completed: z.number().int().nonnegative(),
  cancelled: z.number().int().nonnegative(),
})
export type TaskChainStatusCounts = z.infer<typeof TaskChainStatusCounts>

export const TaskChainHeader = z.strictObject({
  title: Title.nullable(),
  goal: Text.nullable(),
  memberIds: z.array(Id).max(100),
  statusCounts: TaskChainStatusCounts,
  updatedAt: Instant,
})
export type TaskChainHeader = z.infer<typeof TaskChainHeader>
