import { Artifact, ChangeProposal, Deliverable, Task, TaskEvent, TaskSummary } from '@research-agent-platform/contracts'
import type {
  PlanModel, TaskChainContentRef, TaskChainDetail, TaskChainDisplayStatus, TaskChainEdge, TaskChainHeader, TaskChainIndex,
  TaskChainNode, TaskChainPoint, TaskChainStatusCounts, TaskModel,
} from '@research-agent-platform/contracts'
import type { ChatService } from './chat.js'
import { fail } from './errors.js'
import { personalWork } from './workspace.js'

type ChainRow = {
  id: string
  scope: 'personal' | 'lab'
  owner_id: string
  lab_id: string | null
  unit_id: string
  source_version: number
  version: number
  created_at: string
  updated_at: string
}

type PointRow = {
  id: string
  chain_id: string
  seq: number
  occurred_at: string
  actor_id: string | null
  action: string
  node_ref: string | null
  from_status: string | null
  to_status: string | null
  source_kind: string
  source_id: string | null
  source_version: number | null
  detail: string
}

const displayByStatus: Record<string, TaskChainDisplayStatus> = {
  unassigned: 'pending',
  awaiting_acceptance: 'pending',
  ready: 'pending',
  in_progress: 'active',
  running: 'active',
  blocked: 'blocked',
  in_review: 'in_review',
  awaiting_review: 'in_review',
  changes_requested: 'changes_requested',
  completed: 'completed',
  cancelled: 'cancelled',
}

function emptyStatusCounts(): TaskChainStatusCounts {
  return { pending: 0, active: 0, blocked: 0, inReview: 0, changesRequested: 0, completed: 0, cancelled: 0 }
}

function addStatusCount(counts: TaskChainStatusCounts, status: TaskChainDisplayStatus) {
  if (status === 'in_review') counts.inReview++
  else if (status === 'changes_requested') counts.changesRequested++
  else counts[status]++
}

function latestInstant(values: (string | null | undefined)[]): string {
  let latest = ''
  let latestAt = -Infinity
  for (const value of values) {
    if (!value) continue
    const parsed = Date.parse(value)
    if (Number.isFinite(parsed) && parsed > latestAt) {
      latestAt = parsed
      latest = value
    }
  }
  return latest
}

function point(row: PointRow, contentRefs?: TaskChainContentRef[]): TaskChainPoint {
  return {
    id: row.id,
    chainId: row.chain_id,
    seq: row.seq,
    occurredAt: row.occurred_at,
    actorId: row.actor_id,
    action: row.action,
    nodeRef: row.node_ref,
    fromStatus: row.from_status,
    toStatus: row.to_status,
    sourceKind: row.source_kind,
    sourceId: row.source_id,
    sourceVersion: row.source_version,
    detail: row.detail,
    ...(contentRefs?.length ? { contentRefs } : {}),
  }
}

function teamContentRefs(s: ChatService, row: PointRow, fullTasks: Map<string, TaskModel>): TaskChainContentRef[] | undefined {
  if (!row.source_id) return undefined
  if (row.source_kind === 'deliverable' && ['submitted', 'reviewed'].includes(row.action)) {
    const deliveryRow = s.db.prepare('SELECT task_id,document FROM deliverables WHERE id=?').get(row.source_id) as { task_id: string; document: string } | undefined
    if (!deliveryRow || !fullTasks.has(String(deliveryRow.task_id))) return undefined
    const delivery = Deliverable.parse(JSON.parse(String(deliveryRow.document)))
    if (row.action === 'submitted') {
      const refs: TaskChainContentRef[] = [{ kind: 'deliverable', id: delivery.id, version: delivery.version, label: `交付 v${delivery.revision}` }]
      for (const artifactId of delivery.artifactRefs) {
        const artifactRow = s.db.prepare('SELECT task_id,status,document FROM artifacts WHERE id=?').get(artifactId) as { task_id: string; status: string; document: string } | undefined
        if (!artifactRow || artifactRow.status !== 'available' || artifactRow.task_id !== delivery.taskId) continue
        const artifact = Artifact.parse(JSON.parse(String(artifactRow.document)))
        refs.push({ kind: 'artifact', id: artifact.id, version: artifact.version, label: artifact.filename })
      }
      return refs
    }
    if (delivery.review) return [{ kind: 'review', id: delivery.id, version: delivery.version, label: delivery.review.decision === 'accepted' ? '验收意见' : '修改意见' }]
    return undefined
  }
  if (row.source_kind === 'change_proposal') {
    const proposalRow = s.db.prepare('SELECT task_id,document FROM change_proposals WHERE id=?').get(row.source_id) as { task_id: string; document: string } | undefined
    if (!proposalRow || !fullTasks.has(String(proposalRow.task_id))) return undefined
    const proposal = ChangeProposal.parse(JSON.parse(String(proposalRow.document)))
    return [{ kind: 'change_proposal', id: proposal.id, version: proposal.version, label: row.detail }]
  }
  if (row.source_kind === 'task_event' && ['cancelled', 'withdrawn', 'access_revoked', 'declined'].includes(row.action)) {
    const eventRow = s.db.prepare('SELECT document FROM task_events WHERE id=?').get(row.source_id) as { document: string } | undefined
    if (!eventRow) return undefined
    const event = TaskEvent.parse(JSON.parse(String(eventRow.document)))
    if (!fullTasks.has(event.taskId)) return undefined
    return [{ kind: 'task_event', id: event.id, version: event.resourceVersion, label: row.detail }]
  }
  return undefined
}

function personalContentRefs(row: PointRow, work: ReturnType<typeof personalWork>): TaskChainContentRef[] | undefined {
  if (work.summaryOnly || row.source_kind !== 'personal_task' || !['submitted', 'reviewed'].includes(row.action)) return undefined
  const messageId = work.result?.messageId
  if (!messageId) return undefined
  return [{ kind: 'message', id: messageId, version: null, label: row.action === 'submitted' ? '个人任务结果' : work.result?.reviewComment ? '验收意见' : '验收结果' }]
}

function indexOf(detail: TaskChainDetail): TaskChainIndex {
  return { id: detail.id, scope: detail.scope, unitId: detail.unitId, version: detail.version, header: detail.header }
}

function readTeam(s: ChatService, chain: ChainRow): TaskChainDetail | null {
  const collab = s.c
  let labId: string
  try { labId = collab.labId } catch { return null }
  if (chain.scope !== 'lab' || chain.lab_id !== labId) return null
  const planRow = s.db.prepare('SELECT owner_id,document FROM plans WHERE id=? AND lab_id=?').get(chain.unit_id, labId) as { owner_id: string; document: string } | undefined
  if (!planRow) return null
  let plan: PlanModel | null = null
  if (planRow.owner_id === collab.actor.id) {
    try { plan = collab.plan(chain.unit_id) } catch { plan = null }
  }
  const visibility = collab.visible('lab')
  const rows = s.db.prepare(`SELECT t.id,json_extract(t.document,'$.updatedAt') AS updated_at,t.document,t.summary_document ${visibility.sql} AND t.plan_id=? ORDER BY t.created_at,t.id`)
    .all(...visibility.values, chain.unit_id) as { id: string; updated_at: string; document: string; summary_document: string }[]
  const fullTasks = new Map<string, TaskModel>()
  const nodes: TaskChainNode[] = []
  const members = new Set<string>()
  const statusCounts = emptyStatusCounts()
  const updated: (string | null | undefined)[] = [chain.updated_at]
  for (const row of rows) {
    let access: 'full' | 'summary'
    try { access = collab.access(row.id) } catch { continue }
    updated.push(row.updated_at)
    if (access === 'full') {
      const task = Task.parse(JSON.parse(String(row.document)))
      fullTasks.set(task.id, task)
      const displayStatus = displayByStatus[task.status] ?? 'pending'
      addStatusCount(statusCounts, displayStatus)
      nodes.push({ id: task.id, title: task.title, status: task.status, displayStatus, ownerId: task.leadId, dependsOn: task.dependencies.map(dependency => dependency.taskId), summaryOnly: false })
      for (const memberId of [task.initiatorId, task.reviewerId, task.leadId, ...task.participantIds]) if (memberId) members.add(memberId)
    } else {
      const summary = TaskSummary.parse(JSON.parse(String(row.summary_document)))
      const status = summary.visibleStatus ?? 'awaiting_acceptance'
      const displayStatus = displayByStatus[status] ?? 'pending'
      addStatusCount(statusCounts, displayStatus)
      nodes.push({ id: summary.id, title: summary.title, status, displayStatus, ownerId: null, dependsOn: [], summaryOnly: true })
      members.add(summary.initiatorId)
      members.add(summary.reviewerId)
    }
  }
  if (!nodes.length && !plan) return null
  const edges: TaskChainEdge[] = []
  for (const task of fullTasks.values()) for (const dependency of task.dependencies) {
    if (fullTasks.has(dependency.taskId)) edges.push({ from: dependency.taskId, to: task.id, kind: 'depends_on' })
  }
  const storedPoints = s.db.prepare(`SELECT id,chain_id,seq,occurred_at,actor_id,action,node_ref,from_status,to_status,source_kind,source_id,source_version,detail
    FROM task_chain_points WHERE chain_id=? ORDER BY seq`).all(chain.id) as PointRow[]
  const visiblePoints = storedPoints.filter(row => row.node_ref !== null ? fullTasks.has(row.node_ref) : plan !== null)
  for (const row of visiblePoints) updated.push(row.occurred_at)
  const header: TaskChainHeader = {
    title: plan ? plan.goal.slice(0, 200) : null,
    goal: plan ? plan.goal : null,
    memberIds: [...members].slice(0, 100),
    statusCounts,
    updatedAt: latestInstant(updated) || chain.updated_at,
  }
  return {
    id: chain.id,
    scope: 'lab',
    unitId: chain.unit_id,
    version: chain.version,
    header,
    route: { nodes, edges, points: visiblePoints.map(row => point(row, teamContentRefs(s, row, fullTasks))) },
  }
}

function readPersonal(s: ChatService, chain: ChainRow): TaskChainDetail | null {
  if (chain.scope !== 'personal') return null
  let work
  try { work = personalWork(s, chain.unit_id) } catch { return null }
  if (work.personalTodo) return null
  const displayStatus: TaskChainDisplayStatus = work.result?.changesRequested && work.status === 'ready'
    ? 'changes_requested'
    : displayByStatus[work.status] ?? 'pending'
  const statusCounts = emptyStatusCounts()
  addStatusCount(statusCounts, displayStatus)
  const node: TaskChainNode = {
    id: work.id,
    title: work.title,
    status: work.status,
    displayStatus,
    ownerId: work.summaryOnly ? null : work.owner.contactId,
    dependsOn: [],
    summaryOnly: work.summaryOnly,
  }
  const storedPoints = work.summaryOnly ? [] : s.db.prepare(`SELECT id,chain_id,seq,occurred_at,actor_id,action,node_ref,from_status,to_status,source_kind,source_id,source_version,detail
    FROM task_chain_points WHERE chain_id=? ORDER BY seq`).all(chain.id) as PointRow[]
  const points = storedPoints.filter(row => row.node_ref === null || row.node_ref === work.id)
  const header: TaskChainHeader = {
    title: work.title,
    goal: work.summaryOnly ? null : work.goal,
    memberIds: work.participants.map(person => person.contactId).slice(0, 100),
    statusCounts,
    updatedAt: latestInstant([work.updatedAt, ...points.map(row => row.occurred_at)]) || chain.updated_at,
  }
  return {
    id: chain.id,
    scope: 'personal',
    unitId: chain.unit_id,
    version: chain.version,
    header,
    route: { nodes: [node], edges: [], points: points.map(row => point(row, personalContentRefs(row, work))) },
  }
}

function buildDetail(s: ChatService, chain: ChainRow): TaskChainDetail | null {
  return chain.scope === 'lab' ? readTeam(s, chain) : readPersonal(s, chain)
}

export function readTaskChain(s: ChatService, id: string): TaskChainDetail {
  const chain = s.db.prepare('SELECT id,scope,owner_id,lab_id,unit_id,source_version,version,created_at,updated_at FROM task_chains WHERE id=?').get(id) as ChainRow | undefined
  const detail = chain ? buildDetail(s, chain) : null
  if (!detail) fail('NOT_FOUND')
  return detail
}

export function listTaskChains(s: ChatService, query: { scope?: 'personal' | 'lab'; limit?: number }): TaskChainIndex[] {
  const rows = (query.scope
    ? s.db.prepare('SELECT id,scope,owner_id,lab_id,unit_id,source_version,version,created_at,updated_at FROM task_chains WHERE scope=? ORDER BY updated_at DESC,id DESC').all(query.scope)
    : s.db.prepare('SELECT id,scope,owner_id,lab_id,unit_id,source_version,version,created_at,updated_at FROM task_chains ORDER BY updated_at DESC,id DESC').all()) as ChainRow[]
  const result: TaskChainIndex[] = []
  const limit = query.limit ?? 30
  for (const row of rows) {
    if (result.length >= limit) break
    const detail = buildDetail(s, row)
    if (detail) result.push(indexOf(detail))
  }
  return result
}
