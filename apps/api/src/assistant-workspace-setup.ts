import { randomUUID } from 'node:crypto'
import type { SQLOutputValue } from 'node:sqlite'
import type { AgentTurn, ChatMessage, Conversation, RequestFor, WorkbenchSetupGrant } from '@research-agent-platform/contracts'
import type { ChatService } from './chat.js'
import { isMessageRetracted, linkMessageReply } from './chat-message-actions.js'
import { ApiError, fail } from './errors.js'
import { ResearchLibraryService } from './research-library.js'
import { createActiveAssistantWork, type StoredWork } from './workspace.js'
import { assistantWorkspaceContinuation, assistantWorkspaceNamesLibraryOriginal, assistantWorkspaceOriginalName, assistantWorkspaceRequest } from './assistant-workbench-intent.js'

type Row = Record<string, SQLOutputValue>
type Original = NonNullable<WorkbenchSetupGrant['source']>
type SetupUpdate = RequestFor<'updateAssistantWorkbenchSetup'>['body']
export type AssistantWorkspaceSetup = {
  kind: 'document' | 'paper'
  requestId: string
  original?: Original & { messageId: string }
  lease?: { deviceId: string; token: string; until: number }
  workspaceReady?: boolean
  sourceImported?: boolean
}

function read(row: Row) {
  return JSON.parse(String(row.document)) as StoredWork
}

function saveSetup(s: ChatService, row: Row, doc: StoredWork) {
  s.db.prepare('UPDATE personal_work_tasks SET document=?,updated_at=? WHERE id=?')
    .run(JSON.stringify(doc), new Date(s.clock()).toISOString(), row.id!)
}

function currentTask(s: ChatService, row: Row) {
  const doc = read(row), setup = doc.workspaceSetup
  if (!setup || !doc.sourceMessageId || !doc.agentContactId || row.status !== 'active' || row.owner_id !== s.c.actor.id) fail('NOT_FOUND')
  const group = s.conversation(String(row.conversation_id), false)
  const message = s.projectedMessage(doc.sourceMessageId)
  if (group.kind !== 'personal' || group.ownerMemberId !== s.c.actor.id || message.conversationId !== group.id ||
      message.origin !== 'human' || message.senderContactId !== s.human().id || isMessageRetracted(s, message.id)) fail('FORBIDDEN')
  const agent = s.joinedAgent(group, doc.agentContactId)
  if (agent.identity.kind !== 'personal_agent' || agent.identity.ownerMemberId !== s.c.actor.id || agent.profile.role !== 'coordinator' || agent.agentRuntime) fail('FORBIDDEN')
  return { doc, setup, group, agent }
}

function originalGrant(s: ChatService, doc: StoredWork, group: Conversation): Original | undefined {
  const original = doc.workspaceSetup?.original
  if (!original) return undefined
  try {
    const message = s.projectedMessage(original.messageId)
    if (message.conversationId !== group.id || message.origin !== 'human' || message.senderContactId !== s.human().id || isMessageRetracted(s, message.id)) return undefined
    const library = new ResearchLibraryService(s.db, s.c.actor)
    const { row, metadata } = library.pageSource(original.id, original.version)
    if (metadata.sha256 !== original.sha256 || !library.bindings(doc.agentContactId!).collectionIds.includes(String(row.collection_id))) return undefined
    const { id, version, sha256 } = original
    return { id, version, sha256 }
  } catch (error) {
    if (!(error instanceof ApiError)) throw error
    return undefined
  }
}

export function assistantWorkspaceSetupLabel(s: ChatService, row: Row) {
  if (row.owner_id !== s.c.actor.id || row.status !== 'active' || !read(row).workspaceSetup) return undefined
  try {
    const { doc, setup, group } = currentTask(s, row)
    if (!setup.workspaceReady) return '等待桌面工作台'
    if (setup.kind === 'paper') return '工作区已创建'
    if (!originalGrant(s, doc, group)) return '工作区已创建，待确认原件'
    return setup.sourceImported ? '工作区已创建，原件已添加' : '等待桌面工作台添加原件'
  } catch (error) {
    if (!(error instanceof ApiError)) throw error
    return '工作区授权已变化'
  }
}

export function pendingAssistantWorkspaceSetups(s: ChatService, deviceId: string) {
  const liveSince = new Date(s.clock() - 45_000).toISOString()
  const rows = s.db.prepare(`SELECT * FROM personal_work_tasks WHERE owner_id=? AND status='active'
    AND json_type(document,'$.workspaceSetup')='object' AND (
      json_extract(document,'$.workspaceSetup.lease.deviceId') IS NULL OR
      json_extract(document,'$.workspaceSetup.lease.deviceId')=? OR
      (json_extract(document,'$.workspaceSetup.lease.until')<=? AND NOT EXISTS (
       SELECT 1 FROM work_devices d WHERE d.actor_id=personal_work_tasks.owner_id AND
       d.device_id=json_extract(personal_work_tasks.document,'$.workspaceSetup.lease.deviceId') AND d.seen_at>?
      ))
    ) AND (coalesce(json_extract(document,'$.workspaceSetup.workspaceReady'),0)=0 OR (
      json_type(document,'$.workspaceSetup.original')='object' AND coalesce(json_extract(document,'$.workspaceSetup.sourceImported'),0)=0
    )) ORDER BY updated_at,id`).iterate(s.c.actor.id, deviceId, s.clock(), liveSince)
  const jobs: { taskId: string; requestId: string }[] = []
  for (const row of rows) {
    try {
      const { doc, setup, group } = currentTask(s, row)
      if (!setup.workspaceReady || !setup.sourceImported && originalGrant(s, doc, group)) jobs.push({ taskId: String(row.id), requestId: setup.requestId })
      if (jobs.length === 20) break
    } catch (error) {
      if (!(error instanceof ApiError)) throw error
    }
  }
  return jobs
}

export function updateAssistantWorkspaceSetup(s: ChatService, id: string, input: SetupUpdate, replay = false): WorkbenchSetupGrant {
  const row = s.db.prepare('SELECT * FROM personal_work_tasks WHERE id=? AND owner_id=?').get(id, s.c.actor.id)
  if (!row) fail('NOT_FOUND')
  const { doc, setup, group, agent } = currentTask(s, row)
  if (setup.requestId !== input.requestId) fail('VERSION_CONFLICT')
  const original = originalGrant(s, doc, group)
  const now = s.clock(), sameDevice = setup.lease?.deviceId === input.deviceId
  if (input.action === 'claim') {
    if (setup.workspaceReady && (setup.sourceImported || !original)) fail('INVALID_STATE')
    if (!sameDevice && (replay || setup.lease && (setup.lease.until > now || s.db.prepare(
      'SELECT 1 FROM work_devices WHERE actor_id=? AND device_id=? AND seen_at>?'
    ).get(s.c.actor.id, setup.lease.deviceId, new Date(now - 45_000).toISOString())))) fail('ALREADY_CLAIMED')
    if (!replay) {
      setup.lease = { deviceId: input.deviceId, token: sameDevice ? setup.lease!.token : randomUUID(), until: now + 120_000 }
      if (!sameDevice) delete setup.workspaceReady
      saveSetup(s, row, doc)
    }
  } else {
    if (!sameDevice || setup.lease?.token !== input.claimToken) fail('FORBIDDEN')
    if (input.sourceSha256 && input.sourceSha256 !== original?.sha256) fail('FORBIDDEN')
    const created = !setup.workspaceReady, imported = !!input.sourceSha256 && !setup.sourceImported
    if (!replay && (created || imported)) {
      setup.workspaceReady = true
      if (imported) setup.sourceImported = true
      saveSetup(s, row, doc)
      const response = s.message(group.id, { senderContactId: agent.id, origin: 'service', text: imported
        ? '原件已添加到同一项任务的工作区，可以打开查看。'
        : '桌面工作区已为这项任务创建，可以打开查看。', mentions: [], resources: [], actionIds: [], turnId: null })
      linkMessageReply(s, response.id, imported ? setup.original!.messageId : doc.sourceMessageId!)
    }
  }
  if (!setup.lease) fail('INVALID_STATE')
  return { requestId: setup.requestId, claimToken: setup.lease.token, workspaceReady: !!setup.workspaceReady,
    ...(!setup.sourceImported && original ? { source: original } : {}) }
}

function relatedSetup(s: ChatService, message: ChatMessage, replyTo: string | undefined) {
  // An explicit reply can select an older task. An unthreaded answer only
  // follows the immediately preceding owner instruction with a setup receipt.
  const previous = replyTo ?? s.db.prepare(`SELECT id FROM chat_messages WHERE conversation_id=? AND sequence<?
    AND json_extract(document,'$.origin')='human' AND json_extract(document,'$.senderContactId')=? ORDER BY sequence DESC LIMIT 1`)
    .get(message.conversationId, message.sequence, message.senderContactId!)?.id
  if (!previous || typeof previous !== 'string' || isMessageRetracted(s, previous)) return undefined
  const target = s.projectedMessage(previous)
  if (target.conversationId !== message.conversationId || !target.turnId) return undefined
  const id = s.db.prepare(`SELECT json_extract(request_json,'$.assistantReceipt.taskId') id FROM chat_turns
    WHERE id=? AND owner_id=? AND status='succeeded'`).get(target.turnId, s.c.actor.id)?.id
  if (typeof id !== 'string') return undefined
  const row = s.db.prepare('SELECT * FROM personal_work_tasks WHERE id=? AND conversation_id=? AND owner_id=?').get(id, message.conversationId, s.c.actor.id)
  if (!row) return undefined
  try { return { row, ...currentTask(s, row) } }
  catch (error) { if (!(error instanceof ApiError)) throw error; return undefined }
}

export function assistantWorkspaceChat(s: ChatService, message: ChatMessage, agentId: string,
  replyTo: string | undefined, attachment: 'explicit' | 'inferred' | undefined, startTurn: () => AgentTurn) {
  const text = message.text ?? ''
  const kind = assistantWorkspaceRequest(text), continuation = assistantWorkspaceContinuation(text)
  const parts = kind === 'document' ? text.split(/[，,。；;\n]/u).filter(part => part.trim()) : []
  const originalAnswer = kind === 'document' ? parts[1] ?? '' : text
  const filename = assistantWorkspaceOriginalName(originalAnswer)
  const attachmentUnavailable = attachment === 'explicit' || attachment === 'inferred' && !assistantWorkspaceNamesLibraryOriginal(originalAnswer)
  const identifiesAttachment = attachmentUnavailable && (replyTo || /^(?:(?:就)?(?:是|用|改|修改))?(?:这|上面(?:的)?)?(?:份|个)?(?:原件|文档|文件|附件)?[。！!]*$/u.test(text.trim()))
  if (!kind && !continuation && !filename && !identifiesAttachment) return undefined
  const previous = relatedSetup(s, message, replyTo)
  if (!kind && !(previous && (continuation || previous.setup.kind === 'document' && (filename || identifiesAttachment)))) return undefined
  const setup = previous && (!kind || kind === previous.setup.kind) ? previous.setup : { kind: kind!, requestId: randomUUID() }
  const existing = setup === previous?.setup ? previous : undefined
  let original = existing && originalGrant(s, existing.doc, existing.group)
  if (filename && !attachmentUnavailable && setup.kind === 'document' && !original) {
    const selected = new ResearchLibraryService(s.db, s.c.actor).namedAgentOriginal(agentId, filename)
    if (selected) {
      setup.original = { ...selected, messageId: message.id }
      setup.requestId = randomUUID()
      delete setup.sourceImported
      original = selected
      if (existing) saveSetup(s, existing.row, existing.doc)
    }
  }
  const turn = startTurn()
  const taskId = existing ? String(existing.row.id) : createActiveAssistantWork(s, {
    title: setup.kind === 'paper' ? '论文写作' : '文档修改', goal: text,
    contactIds: [agentId], agentContactId: agentId,
  }, { turnId: turn.id, conversationId: message.conversationId, messageId: message.id }, setup).id
  const response = setup.kind === 'document' && !original
    ? filename || attachmentUnavailable
      ? '还没确认可用的原件。可以告诉我助理已获准访问的资料库里的完整文件名，或在同一任务的工作区添加原件。'
      : '要改哪份文档？'
    : setup.sourceImported ? '原件已在这项任务的工作区，可以打开查看。'
      : original ? '已确认原件，桌面工作台会把它添加到同一项任务的工作区。'
        : setup.workspaceReady ? '论文写作工作区已创建，可以打开查看。' : '论文写作任务已创建，等待桌面工作台创建工作区。'
  return { taskId, response, turn }
}
