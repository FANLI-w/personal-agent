import { randomUUID } from 'node:crypto'
import type { SQLOutputValue } from 'node:sqlite'
import type { AgentTurn, ChatMessage, Conversation, RequestFor, WorkbenchSetupGrant } from '@research-agent-platform/contracts'
import type { ChatService, TurnInput } from './chat.js'
import { isMessageRetracted, linkMessageReply } from './chat-message-actions.js'
import { ApiError, fail } from './errors.js'
import { ResearchLibraryService } from './research-library.js'
import { createActiveAssistantWork, type StoredWork } from './workspace.js'
import { assistantWorkspaceContinuation, assistantWorkspaceNamesLibraryOriginal, assistantWorkspaceOriginalName, assistantWorkspaceRequest } from './assistant-workbench-intent.js'
import { adjacentAssistantChatUpload, assistantChatOriginal, isRecentAssistantChatMessage, readAssistantChatOriginal } from './assistant-chat-originals.js'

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

function originalGrant(s: ChatService, doc: StoredWork, group: Conversation): (Original & { filename: string }) | undefined {
  const original = doc.workspaceSetup?.original
  if (!original) return undefined
  try {
    const message = s.projectedMessage(original.messageId)
    if (message.conversationId !== group.id || message.origin !== 'human' || message.senderContactId !== s.human().id || isMessageRetracted(s, message.id)) return undefined
    const library = new ResearchLibraryService(s.db, s.c.actor)
    const { row, metadata } = library.pageSource(original.id, original.version)
    if (metadata.sha256 !== original.sha256 || !library.bindings(doc.agentContactId!).collectionIds.includes(String(row.collection_id))) return undefined
    const { id, version, sha256 } = original
    return { id, version, sha256, filename: metadata.filename }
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

function deliveryTask(s: ChatService, row: Row) {
  const task = currentTask(s, row)
  const { doc, setup, group } = task
  if (doc.sourceConversationId !== group.id || (setup.original && !originalGrant(s, doc, group)) ||
      (setup.chatOriginal && !chatOriginalGrant(s, setup, group))) fail('FORBIDDEN')
  return task
}

export function canDeliverAssistantWorkspace(s: ChatService, row: Row) {
  try {
    deliveryTask(s, row)
    return true
  } catch (error) {
    if (!(error instanceof ApiError)) throw error
    return false
  }
}

export function recordAssistantWorkspaceResult(s: ChatService, row: Row, summary: string) {
  const { doc, group, agent } = deliveryTask(s, row)
  const message = s.message(group.id, { senderContactId: agent.id, origin: 'service', text: summary,
    mentions: [], resources: [], actionIds: [], turnId: null })
  linkMessageReply(s, message.id, doc.sourceMessageId!)
  return message.id
}

export function assistantWorkspaceResultNotice(s: ChatService, message: ChatMessage) {
  // Every submitted revision has its own durable idempotency receipt. A more
  // recent submission may replace the task's current result but not its history.
  const task = s.db.prepare(`SELECT w.id FROM idempotency_results i JOIN personal_work_tasks w
    ON w.id=i.resource_id AND w.owner_id=i.actor_id WHERE i.actor_id=? AND i.command='submitPersonalWorkResult'
    AND w.conversation_id=? AND json_extract(w.document,'$.sourceConversationId')=?
    AND json_type(w.document,'$.workspaceSetup')='object' AND json_extract(w.document,'$.agentContactId')=?
    AND json_extract(i.response_json,'$.data.result.messageId')=?`).get(s.c.actor.id, message.conversationId,
      message.conversationId, message.senderContactId, message.id)
  return task ? { taskId: String(task.id), kind: 'workbench_result' as const } : null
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
        ? `「${(original ?? chatSource)!.filename}」已添加到这项任务的工作区。`
        : '桌面工作区已为这项任务创建，可以打开查看。', mentions: [], resources: [], actionIds: [], turnId: null })
      linkMessageReply(s, response.id, imported ? (original ? setup.original!.messageId : chatSource!.messageId) : doc.sourceMessageId!)
    }
  }
  if (!setup.lease) fail('INVALID_STATE')
  return { requestId: setup.requestId, claimToken: setup.lease.token, workspaceReady: !!setup.workspaceReady,
    ...(!setup.sourceImported && original ? { source: { id: original.id, version: original.version, sha256: original.sha256 } } : {}),
    ...(!setup.sourceImported && chatSource ? { chatSource } : {}) }
}

function precedingOwnerMessage(s: ChatService, message: ChatMessage) {
  const previous = s.db.prepare(`SELECT id FROM chat_messages WHERE conversation_id=? AND sequence<?
    AND json_extract(document,'$.origin')='human' AND json_extract(document,'$.senderContactId')=? ORDER BY sequence DESC LIMIT 1`)
    .get(message.conversationId, message.sequence, message.senderContactId!)?.id
  if (typeof previous === 'string' && !isMessageRetracted(s, previous)) return s.projectedMessage(previous)
  return undefined
}

function relatedSetup(s: ChatService, message: ChatMessage, target?: ChatMessage) {
  if (!target) return undefined
  if (target.conversationId !== message.conversationId || !target.turnId) return undefined
  const id = s.db.prepare(`SELECT json_extract(request_json,'$.assistantReceipt.taskId') id FROM chat_turns
    WHERE id=? AND owner_id=? AND status='succeeded'`).get(target.turnId, s.c.actor.id)?.id
  if (typeof id !== 'string') return undefined
  const row = s.db.prepare('SELECT * FROM personal_work_tasks WHERE id=? AND conversation_id=? AND owner_id=?').get(id, message.conversationId, s.c.actor.id)
  if (!row) return undefined
  try { return { row, ...currentTask(s, row) } }
  catch (error) { if (!(error instanceof ApiError)) throw error; return undefined }
}

function reviewedChatUpload(s: ChatService, message: ChatMessage, agentId: string, target?: ChatMessage) {
  if (!target?.turnId || !isRecentAssistantChatMessage(message, target)) return undefined
  const row = s.db.prepare('SELECT document, request_json, status FROM chat_turns WHERE id=? AND conversation_id=? AND owner_id=?')
    .get(target.turnId, message.conversationId, s.c.actor.id)
  if (!row) return undefined
  const turn = s.materializedTurn(row)
  if (turn.agentContactId !== agentId || target.id !== turn.inputMessageId && target.id !== turn.outputMessageId) return undefined
  const owner = target.id === turn.inputMessageId ? target : s.projectedMessage(turn.inputMessageId)
  if (owner.origin !== 'human' || owner.senderContactId !== message.senderContactId || !owner.turnId ||
      !isRecentAssistantChatMessage(message, owner)) return undefined
  const input = JSON.parse(String(row.request_json)) as TurnInput
  const upload = input.fileSource?.messageId
  if (!upload || input.fileDocument || input.assistantProjectEntry) return undefined
  // Older file reads lack the recorded selection. Recover only an already
  // grounded reply or unique adjacent upload for those turns.
  if (input.workbenchReviewSource !== upload) {
    const repliedTo = s.db.prepare('SELECT reply_to_id FROM chat_message_relations WHERE message_id=?').get(owner.id)?.reply_to_id
    if (row.status !== 'succeeded' || input.fileRead?.messageId !== upload ||
        (repliedTo ?? adjacentAssistantChatUpload(s, owner)) !== upload) return undefined
  }
  if (!s.fileDocumentForMessage(upload, message.conversationId)) return undefined
  const source = s.projectedMessage(upload)
  if (source.sequence >= owner.sequence || !isRecentAssistantChatMessage(message, source)) return undefined
  return { messageId: upload, text: owner.text }
}

function unhandledWebpageRequest(s: ChatService, message: ChatMessage, agentId: string, target?: ChatMessage) {
  if (target?.origin !== 'human' || !target.turnId || target.senderContactId !== message.senderContactId ||
      !isRecentAssistantChatMessage(message, target) || assistantWorkspaceRequest(target.text ?? '') !== 'webpage') return undefined
  // A pre-handoff server left an ordinary model reply for this instruction.
  // The ensuing move command can refer back through that one owner message.
  const old = s.db.prepare(`SELECT 1 FROM chat_turns t JOIN chat_messages m ON m.id=json_extract(t.document,'$.outputMessageId')
    WHERE t.id=? AND t.conversation_id=? AND t.owner_id=? AND t.status='succeeded'
      AND json_extract(t.document,'$.agentContactId')=? AND json_extract(t.document,'$.inputMessageId')=?
      AND json_extract(m.document,'$.origin')='model'`).get(target.turnId, message.conversationId, s.c.actor.id, agentId, target.id)
  return old ? target : undefined
}

export function assistantWorkspaceChat(s: ChatService, message: ChatMessage, agentId: string,
  replyTo: string | undefined, selectedFile: string | undefined, startTurn: () => AgentTurn, replyUnavailable = false) {
  const text = message.text ?? ''
  const request = assistantWorkspaceRequest(text), continuation = assistantWorkspaceContinuation(text)
  const handoff = request === 'webpage' || request === 'handoff'
  const kind = handoff ? 'document' : request
  const parts = request === 'document' ? text.split(/[，,。；;\n]/u).filter(part => part.trim()) : []
  const originalAnswer = kind === 'document' ? parts[1] ?? '' : text
  const filename = assistantWorkspaceOriginalName(originalAnswer)
  const identifiesAttachment = (selectedFile || replyTo) && /^(?:(?:就)?(?:是|用|改|修改))?(?:这|上面(?:的)?)?(?:份|个)?(?:原件|文档|文件|附件)?[。！!]*$/u.test(text.replace(/^\s*>[^\n]*$/gmu, '').trim())
  if (!kind && !continuation && !filename && !identifiesAttachment) return undefined
  const preceding = !replyUnavailable && (!replyTo || handoff) ? precedingOwnerMessage(s, message) : undefined
  const target = replyTo ? s.projectedMessage(replyTo) : preceding
  let previous = relatedSetup(s, message, target)
  if (!kind && !(previous && (continuation || previous.setup.kind === 'document' && (filename || identifiesAttachment)))) return undefined
  if (kind && previous?.setup.kind !== kind) previous = undefined
  const setupKind = kind ?? previous!.setup.kind
  let turn: AgentTurn | undefined
  let chatOriginal: ChatOriginal | undefined, libraryOriginal: Original | undefined
  let goal = text
  if (handoff) {
    const recentPreceding = preceding && isRecentAssistantChatMessage(message, preceding) ? preceding : undefined
    if (!replyTo && !recentPreceding) previous = undefined
    const directlySelected = selectedFile ?? (replyTo && s.fileDocumentForMessage(replyTo, message.conversationId) ? replyTo : undefined)
    const legacy = request === 'handoff' && !previous ? unhandledWebpageRequest(s, message, agentId, target) : undefined
    const reviewTarget = legacy ? precedingOwnerMessage(s, legacy) : directlySelected ? recentPreceding : target
    const review = reviewedChatUpload(s, message, agentId, reviewTarget)
    const adjacent = !replyUnavailable && (!replyTo || legacy) ? adjacentAssistantChatUpload(s, legacy ?? message) : undefined
    const recentUpload = !adjacent || !legacy || isRecentAssistantChatMessage(message, s.projectedMessage(adjacent)) ? adjacent : undefined
    const upload = directlySelected ?? review?.messageId ?? recentUpload
    if (upload === message.id) turn = startTurn()
    if (!previous && directlySelected && recentPreceding) previous = relatedSetup(s, message, recentPreceding)
    const bound = previous && chatOriginalGrant(s, previous.setup, previous.group)?.metadata
    chatOriginal = upload ? assistantChatOriginal(s, message.conversationId, upload)?.metadata : !replyUnavailable ? bound : undefined
    const wantsWebpage = request === 'webpage' || !!legacy
    if (!chatOriginal || wantsWebpage && !isHtmlOriginal(chatOriginal)) {
      const file = wantsWebpage ? '要修改的网页文件' : '要带入工作台的文件'
      return { taskId: undefined, turn: turn ?? startTurn(), response: `请发送${file}，或直接引用聊天里的原件。` }
    }
    if (bound?.messageId !== chatOriginal.messageId || bound.sha256 !== chatOriginal.sha256) previous = undefined
    const priorInstructions = [review?.messageId === chatOriginal.messageId ? review.text : undefined, legacy?.text].filter(Boolean).join('\n\n')
    const available = 8000 - text.length - 2
    if (priorInstructions && available > 0) goal = `${priorInstructions.slice(0, available)}\n\n${text}`
  } else if (setupKind === 'document') {
    const namesLibrary = assistantWorkspaceNamesLibraryOriginal(originalAnswer)
    const replyFile = replyTo && s.fileDocumentForMessage(replyTo, message.conversationId)
    const upload = selectedFile ?? (replyFile ? replyTo : !replyTo && !replyUnavailable && kind ? adjacentAssistantChatUpload(s, message) : undefined)
    const old = previous?.setup
    if (upload === message.id) {
      if (!kind && (old?.chatOriginal || old?.original)) return undefined
      // A file supplied with this same instruction is indexed by the turn.
      turn = startTurn()
    }
    const chatFile = upload && !namesLibrary ? assistantChatOriginal(s, message.conversationId, upload)?.metadata : undefined
    const comparableName = (name: string) => name.normalize('NFC').toLowerCase()
    if (chatFile && (!filename || comparableName(filename) === comparableName(chatFile.filename))) chatOriginal = chatFile
    libraryOriginal = filename && !chatOriginal && !selectedFile && !replyUnavailable && (!upload || namesLibrary)
      ? new ResearchLibraryService(s.db, s.c.actor).namedAgentOriginal(agentId, filename) : undefined

    // Never put a replacement into a workspace that may already contain a
    // different original. A fresh creation command does not implicitly select
    // the prior task's document when the latest upload has no retained bytes.
    if (old?.chatOriginal || old?.original) {
      const sameOriginal = chatOriginal ? old.chatOriginal?.messageId === chatOriginal.messageId && old.chatOriginal.sha256 === chatOriginal.sha256
        : libraryOriginal ? old.original?.id === libraryOriginal.id && old.original.version === libraryOriginal.version && old.original.sha256 === libraryOriginal.sha256
          : !filename && !upload && (!kind || !!replyTo)
      if (!sameOriginal) {
        if (!kind) return undefined
        previous = undefined
      }
    }
  }
  turn ??= startTurn()
  const setup: AssistantWorkspaceSetup = previous?.setup ?? { kind: setupKind, requestId: randomUUID() }
  if (!setup.chatOriginal && !setup.original && (chatOriginal || libraryOriginal)) {
    if (chatOriginal) setup.chatOriginal = { messageId: chatOriginal.messageId, sha256: chatOriginal.sha256,
      ...(isHtmlOriginal(chatOriginal) ? { html: true } : {}) }
    else if (libraryOriginal) setup.original = { ...libraryOriginal, messageId: message.id }
    if (previous) {
      setup.requestId = randomUUID()
      delete setup.sourceImported
      saveSetup(s, previous.row, previous.doc)
    }
  }
  const filenameInTask = chatOriginal?.filename ?? (libraryOriginal
    ? new ResearchLibraryService(s.db, s.c.actor).pageSource(libraryOriginal.id, libraryOriginal.version).metadata.filename
    : previous && (chatOriginalGrant(s, setup, previous.group)?.metadata.filename ?? originalGrant(s, previous.doc, previous.group)?.filename))
  const title = handoff && filenameInTask ? `${isHtmlOriginal(chatOriginal) ? '网页修改' : '文件处理'} · ${filenameInTask}`.slice(0, 200)
    : setup.kind === 'paper' ? '论文写作' : '文档修改'
  const taskId = previous ? String(previous.row.id) : createActiveAssistantWork(s, {
    title, goal,
    contactIds: [agentId], agentContactId: agentId,
  }, { turnId: turn.id, conversationId: message.conversationId, messageId: message.id }, setup).id
  const response = setup.kind === 'document'
    ? !filenameInTask ? '要改哪份文档？'
      : setup.sourceImported ? `「${filenameInTask}」已在这项任务的工作区。`
        : `${previous || handoff ? '' : '文档修改任务建好了。'}工作台接手后会添加「${filenameInTask}」。`
    : setup.workspaceReady ? '论文写作工作区已创建，可以打开查看。' : '论文写作任务已创建，等待桌面工作台创建工作区。'
  return { taskId, response, turn }
}
