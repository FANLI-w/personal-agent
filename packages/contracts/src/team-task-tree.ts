import { z } from 'zod'
import { DateValue, Id, Version } from './models.js'

const NodeTitle = z.string().trim().min(1).max(200)
const DraftText = z.string().trim().min(1).max(8000).nullable()
const TeamTaskNodeKind = z.enum(['direction', 'project', 'task'])

export const TeamTaskDraft = z.strictObject({
  goal: DraftText,
  deliverable: DraftText,
  acceptanceCriteria: DraftText,
  memberId: Id.nullable(),
  deadline: DateValue.nullable(),
})
export const TeamTaskNode = z.strictObject({
  id: Id,
  parentId: Id.nullable(),
  kind: TeamTaskNodeKind,
  title: NodeTitle,
  version: Version,
  canEdit: z.boolean(),
  createdBy: Id,
  taskId: Id.nullable(),
  draft: TeamTaskDraft.nullable(),
})
export type TeamTaskNodeModel = z.infer<typeof TeamTaskNode>
export type TeamTaskDraftModel = z.infer<typeof TeamTaskDraft>

export const CreateTeamTaskNode = z.strictObject({
  kind: TeamTaskNodeKind,
  title: NodeTitle,
  parentId: Id.nullable(),
})
export const EditTeamTaskNode = z.strictObject({
  expectedVersion: Version,
  title: NodeTitle.optional(),
  parentId: Id.nullable().optional(),
  draft: TeamTaskDraft.partial().optional(),
})
