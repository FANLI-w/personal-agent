import { randomUUID } from 'node:crypto'
import type { SQLOutputValue } from 'node:sqlite'
import type { AgentTurn, ChatMessage, Conversation, RequestFor, WorkbenchSetupGrant } from '@research-agent-platform/contracts'
import type { ChatService } from './chat.js'
import { isMessageRetracted, linkMessageReply } from './chat-message-actions.js'
import { ApiError, fail } from './errors.js'
import { ResearchLibraryService } from './research-library.js'
import { createActiveAssistantWork, type StoredWork } from './workspace.js'
import { assistantWorkspaceContinuation, assistantWorkspaceNamesLibraryOriginal, assistantWorkspaceOriginalName, assistantWorkspaceRequest } from './assistant-workbench-intent.js'
import { assistantChatOriginal, readAssistantChatOriginal } from './assistant-chat-originals.js'

type Row = Record<string, SQLOutputValue>
type Original = NonNullable<WorkbenchSetupGrant['source']>
type ChatOriginal = NonNullable<WorkbenchSetupGrant['chatSource']>
type SetupUpdate = RequestFor<'updateAssistantWorkbenchSetup'>['body']
type Originals = RequestFor<'updateAssistantWorkbenchSetup'>['query']['originals']
export type AssistantWorkspaceSetup = {
  kind: 'document' | 'paper'
  requestId: string
  original?: Original & { messageId: string }
  chatOriginal?: Pick<ChatOriginal, 'messageId' | 'sha256'> & { html?: true }
  lease?: { deviceId: string; token: string; until: number; htmlOriginals?: true }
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

function chatOriginalGrant(s: ChatService, setup: AssistantWorkspaceSetup, group: Conversation) {
  const selected = setup.chatOriginal
  if (!selected) return undefined
  const original = assistantChatOriginal(s, group.id, selected.messageId)
  return original?.metadata.sha256 === selected.sha256 ? original : undefined
}

function isHtmlOriginal(original?: ChatOriginal) {
  return original !== undefined && /\.html?$/i.test(original.filename)
}

function heldByAnotherDevice(s: ChatService, setup: AssistantWorkspaceSetup, deviceId: string, upgradingHtmlOriginal: boolean) {
  const lease = setup.lease
  if (!lease || lease.deviceId === deviceId || upgradingHtmlOriginal && !lease.htmlOriginals) return false
  return lease.until > s.clock() || !!s.db.prepare('SELECT 1 FROM work_devices WHERE actor_id=? AND device_id=? AND seen_at>?')
    .get(s.c.actor.id, lease.deviceId, new Date(s.clock() - 45_000).toISOString())
}

export function assistantWorkspaceChatSource(s: ChatService, id: string, messageId: string, originals?: Originals) {
  const { setup, group } = readCurrentTask(s, id)
  const original = chatOriginalGrant(s, setup, group)
  if (!original || original.metadata.messageId !== messageId || isHtmlOriginal(original.metadata) && originals !== 'chat-v2') fail('NOT_FOUND')
  return original.metadata
}

export function assistantWorkspaceChatSourceContent(s: ChatService, id: string, input: RequestFor<'assistantWorkbenchChatSourceContent'>['body']) {
  const { setup, group } = readCurrentTask(s, id)
  if (setup.requestId !== input.requestId || setup.lease?.deviceId !== input.deviceId ||
      setup.lease.token !== input.claimToken || setup.lease.until <= s.clock() || !setup.workspaceReady || setup.sourceImported) fail('FORBIDDEN')
  const original = chatOriginalGrant(s, setup, group)
  if (!original || isHtmlOriginal(original.metadata) && !setup.lease.htmlOriginals) fail('NOT_FOUND')
  return readAssistantChatOriginal(original)
}

export function assistantWorkspaceSetupLabel(s: ChatService, row: Row) {
  if (row.owner_id !== s.c.actor.id || row.status !== 'active' || !read(row).workspaceSetup) return undefined
  try {
    const { doc, setup, group } = currentTask(s, row)
    if (!setup.workspaceReady) return '等待桌面工作台'
    if (setup.kind === 'paper') return '工作区已创建'
    if (!originalGrant(s, doc, group) && !chatOriginalGrant(s, setup, group)) return '工作区已创建，待确认原件'
    return setup.sourceImported ? '工作区已创建，原件已添加' : '等待桌面工作台添加原件'
  } catch (error) {
    if (!(error instanceof ApiError)) throw error
    return '工作区授权已变化'
  }
}

export function pendingAssistantWorkspaceSetups(s: ChatService, deviceId: string, originals?: Originals) {
  const liveSince = new Date(s.clock() - 45_000).toISOString()
  const rows = s.db.prepare(`SELECT * FROM personal_work_tasks WHERE owner_id=? AND status='active'
    AND json_type(document,'$.workspaceSetup')='object' AND (
      json_extract(document,'$.workspaceSetup.lease.deviceId') IS NULL OR
      json_extract(document,'$.workspaceSetup.lease.deviceId')=? OR
      (?=1 AND json_extract(document,'$.workspaceSetup.chatOriginal.html')=1 AND
       coalesce(json_extract(document,'$.workspaceSetup.lease.htmlOriginals'),0)=0) OR
      (json_extract(document,'$.workspaceSetup.lease.until')<=? AND NOT EXISTS (
       SELECT 1 FROM work_devices d WHERE d.actor_id=personal_work_tasks.owner_id AND
       d.device_id=json_extract(personal_work_tasks.document,'$.workspaceSetup.lease.deviceId') AND d.seen_at>?
      ))
    ) AND (coalesce(json_extract(document,'$.workspaceSetup.workspaceReady'),0)=0 OR (
      (json_type(document,'$.workspaceSetup.original')='object' OR
       (?=1 AND json_type(document,'$.workspaceSetup.chatOriginal')='object')) AND
      coalesce(json_extract(document,'$.workspaceSetup.sourceImported'),0)=0
    )) ORDER BY updated_at,id`).iterate(s.c.actor.id, deviceId, Number(originals === 'chat-v2'), s.clock(), liveSince, Number(originals !== undefined))
  const jobs: { taskId: string; requestId: string }[] = []
  for (const row of rows) {
    try {
      const { doc, setup, group } = currentTask(s, row)
      const chatSource = chatOriginalGrant(s, setup, group)?.metadata
      const html = isHtmlOriginal(chatSource)
      if (html && originals !== 'chat-v2' || heldByAnotherDevice(s, setup, deviceId, html)) continue
      if (!setup.workspaceReady || !setup.sourceImported && (originalGrant(s, doc, group) || originals && chatSource))
        jobs.push({ taskId: String(row.id), requestId: setup.requestId })
      if (jobs.length === 20) break
    } catch (error) {
      if (!(error instanceof ApiError)) throw error
    }
  }
  return jobs
}

function readCurrentTask(s: ChatService, id: string) {
  const row = s.db.prepare('SELECT * FROM personal_work_tasks WHERE id=? AND owner_id=?').get(id, s.c.actor.id)
  if (!row) fail('NOT_FOUND')
  return { row, ...currentTask(s, row) }
}

export function updateAssistantWorkspaceSetup(s: ChatService, id: string, input: SetupUpdate, originals?: Originals, replay = false): WorkbenchSetupGrant {
  const { row, doc, setup, group, agent } = readCurrentTask(s, id)
  if (setup.requestId !== input.requestId) fail('VERSION_CONFLICT')
  const original = originalGrant(s, doc, group)
  const chatFile = chatOriginalGrant(s, setup, group)?.metadata
  const html = isHtmlOriginal(chatFile)
  if (html && originals !== 'chat-v2') fail('FORBIDDEN')
  const chatSource = originals ? chatFile : undefined
  const now = s.clock(), sameDevice = setup.lease?.deviceId === input.deviceId
  if (input.action === 'claim') {
    if (setup.workspaceReady && (setup.sourceImported || !original && !chatSource)) fail('INVALID_STATE')
    if (!sameDevice && (replay || heldByAnotherDevice(s, setup, input.deviceId, html))) fail('ALREADY_CLAIMED')
    if (!replay) {
      setup.lease = { deviceId: input.deviceId, token: sameDevice ? setup.lease!.token : randomUUID(), until: now + 120_000,
        ...(originals === 'chat-v2' ? { htmlOriginals: true } : {}) }
      if (!sameDevice) delete setup.workspaceReady
      saveSetup(s, row, doc)
    }
  } else {
    if (!sameDevice || setup.lease?.token !== input.claimToken) fail('FORBIDDEN')
    if (input.sourceSha256 && input.sourceSha256 !== (original ?? chatSource)?.sha256) fail('FORBIDDEN')
    const created = !setup.workspaceReady, imported = !!input.sourceSha256 && !setup.sourceImported
    if (!replay && (created || imported)) {
      setup.workspaceReady = true
      if (imported) setup.sourceImported = true
      saveSetup(s, row, doc)
      const response = s.message(group.id, { senderContactId: agent.id, origin: 'service', text: imported
        ? '原件已添加到同一项任务的工作区，可以打开查看。'
        : '桌面工作区已为这项任务创建，可以打开查看。', mentions: [], resources: [], actionIds: [], turnId: null })
      linkMessageReply(s, response.id, imported ? (original ? setup.original!.messageId : chatSource!.messageId) : doc.sourceMessageId!)
    }
  }
  if (!setup.lease) fail('INVALID_STATE')
  return { requestId: setup.requestId, claimToken: setup.lease.token, workspaceReady: !!setup.workspaceReady,
    ...(!setup.sourceImported && original ? { source: original } : {}), ...(!setup.sourceImported && chatSource ? { chatSource } : {}) }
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

function adjacentChatUpload(s: ChatService, message: ChatMessage) {
  const recent = s.db.prepare(`SELECT m.id,m.sequence,json_extract(m.document,'$.createdAt') created_at,
    json_extract(m.document,'$.turnId') turn_id,
    EXISTS(SELECT 1 FROM chat_turns t WHERE t.id=json_extract(m.document,'$.turnId') AND t.owner_id=?
      AND json_type(t.request_json,'$.fileDocument')='object') has_file
    FROM chat_messages m WHERE m.conversation_id=? AND m.sequence<? AND json_extract(m.document,'$.origin')='human'
    AND json_extract(m.document,'$.senderContactId')=? ORDER BY m.sequence DESC LIMIT 2`)
    .all(s.c.actor.id, message.conversationId, message.sequence, message.senderContactId!)
  const [last, before] = recent
  const fresh = (row: Row | undefined) => {
    const elapsed = Date.parse(message.createdAt) - Date.parse(String(row?.created_at))
    return elapsed >= 0 && elapsed <= 120_000
  }
  if (last?.has_file !== 1 || !fresh(last) || before?.has_file === 1 && fresh(before)) return undefined
  // A reply to this upload may sit between the file and the request. Other
  // conversation traffic makes the intended source uncertain.
  const intervening = s.db.prepare(`SELECT 1 FROM chat_messages WHERE conversation_id=? AND sequence>? AND sequence<?
    AND json_extract(document,'$.turnId') IS NOT ? LIMIT 1`).get(message.conversationId, last.sequence!, message.sequence, last.turn_id!)
  return intervening ? undefined : String(last.id)
}

export function assistantWorkspaceChat(s: ChatService, message: ChatMessage, agentId: string,
  replyTo: string | undefined, selectedFile: string | undefined, startTurn: () => AgentTurn, replyUnavailable = false) {
  const text = message.text ?? ''
  const kind = assistantWorkspaceRequest(text), continuation = assistantWorkspaceContinuation(text)
  const parts = kind === 'document' ? text.split(/[，,。；;\n]/u).filter(part => part.trim()) : []
  const originalAnswer = kind === 'document' ? parts[1] ?? '' : text
  const filename = assistantWorkspaceOriginalName(originalAnswer)
  const identifiesAttachment = (selectedFile || replyTo) && /^(?:(?:就)?(?:是|用|改|修改))?(?:这|上面(?:的)?)?(?:份|个)?(?:原件|文档|文件|附件)?[。！!]*$/u.test(text.replace(/^\s*>[^\n]*$/gmu, '').trim())
  if (!kind && !continuation && !filename && !identifiesAttachment) return undefined
  const previous = replyUnavailable ? undefined : relatedSetup(s, message, replyTo)
  if (!kind && !(previous && (continuation || previous.setup.kind === 'document' && (filename || identifiesAttachment)))) return undefined
  const setup = previous && (!kind || kind === previous.setup.kind) ? previous.setup : { kind: kind!, requestId: randomUUID() }
  const existing = setup === previous?.setup ? previous : undefined
  const turn = startTurn()
  let hasOriginal = !!existing && !!(originalGrant(s, existing.doc, existing.group) || chatOriginalGrant(s, setup, existing.group))
  if (setup.kind === 'document' && !hasOriginal) {
    const namesLibrary = assistantWorkspaceNamesLibraryOriginal(originalAnswer)
    const upload = selectedFile ?? (replyUnavailable ? undefined : replyTo ?? (!filename && kind ? adjacentChatUpload(s, message) : undefined))
    const chatOriginal = upload && !namesLibrary ? assistantChatOriginal(s, message.conversationId, upload)?.metadata : undefined
    const libraryOriginal = filename && !selectedFile && (!replyTo || namesLibrary || !s.fileDocumentForMessage(replyTo, message.conversationId))
      ? new ResearchLibraryService(s.db, s.c.actor).namedAgentOriginal(agentId, filename) : undefined
    if (chatOriginal && (!filename || filename.normalize('NFC').toLowerCase() === chatOriginal.filename.normalize('NFC').toLowerCase())) {
      setup.chatOriginal = { messageId: chatOriginal.messageId, sha256: chatOriginal.sha256,
        ...(isHtmlOriginal(chatOriginal) ? { html: true } : {}) }
      delete setup.original
      hasOriginal = true
    } else if (libraryOriginal) {
      setup.original = { ...libraryOriginal, messageId: message.id }
      delete setup.chatOriginal
      hasOriginal = true
    }
    if (hasOriginal) {
      setup.requestId = randomUUID()
      delete setup.sourceImported
      if (existing) saveSetup(s, existing.row, existing.doc)
    }
  }
  const taskId = existing ? String(existing.row.id) : createActiveAssistantWork(s, {
    title: setup.kind === 'paper' ? '论文写作' : '文档修改', goal: text,
    contactIds: [agentId], agentContactId: agentId,
  }, { turnId: turn.id, conversationId: message.conversationId, messageId: message.id }, setup).id
  const response = setup.kind === 'document' && !hasOriginal
    ? '要改哪份文档？'
    : setup.sourceImported ? '原件已在这项任务的工作区，可以打开查看。'
      : hasOriginal ? existing ? '工作台接手后会把原件加到这项任务的工作区。' : '文档修改任务建好了，工作台接手后会把原件放进去。'
        : setup.workspaceReady ? '论文写作工作区已创建，可以打开查看。' : '论文写作任务已创建，等待桌面工作台创建工作区。'
  return { taskId, response, turn }
}
