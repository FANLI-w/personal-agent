import type { WorkbenchJob } from '@research-agent-platform/contracts'
import { workbenchHtmlEditMaxBytes } from '@research-agent-platform/contracts'
import { Parser } from 'htmlparser2'
import type { ChatService } from './chat.js'
import { automaticEditTask, recordAssistantWorkspaceResult } from './assistant-workspace-setup.js'
import { readAssistantChatOriginal } from './assistant-chat-originals.js'
import { ApiError, fail } from './errors.js'
import { ResearchLibraryService } from './research-library.js'

type Failure = NonNullable<WorkbenchJob['failure']>
type BlockReason = Extract<Failure, 'unsupported_input' | 'missing_output' | 'invalid_output'>

function storedEdit(s: ChatService, taskId: string) {
  return s.db.prepare(`SELECT status, json_extract(document,'$.workspaceSetup.requestId') request_id,
    json_extract(document,'$.resultMessageId') result_id
    FROM personal_work_tasks WHERE id=? AND owner_id=? AND json_type(document,'$.workspaceSetup.automaticEdit')='object'`)
    .get(taskId, s.c.actor.id)
}

function phase(s: ChatService, taskId: string, requestId: string) {
  return s.db.prepare("SELECT phase FROM work_executions WHERE kind='personal' AND task_id=? AND actor_id=? AND request_id=?")
    .get(taskId, s.c.actor.id, requestId)?.phase
}

export function automaticEditJob(s: ChatService, taskId: string): WorkbenchJob | undefined {
  const row = storedEdit(s, taskId)
  if (!row) return
  const requestId = String(row.request_id)
  const base = { requestId, format: 'html' as const, instructions: '按原委托修改网页。', acceptanceCriteria: '保存一份修订后的 HTML 文件。' }
  if (row.status === 'completed' || row.status === 'cancelled') return { ...base, status: row.status }
  try {
    const { doc, edit, original } = automaticEditTask(s, taskId)
    if (row.result_id) return { ...base, status: 'awaiting_review' }
    const run = phase(s, taskId, requestId)
    const failure = edit.failure ?? (run === 'failed' ? 'execution_failed' : run === 'stopped' ? 'execution_stopped' : undefined)
    if (failure) return { ...base, status: 'blocked', failure }
    return { ...base, instructions: doc.goal, chatSource: original.metadata,
      status: ['claimed', 'running', 'uncertain'].includes(String(run)) ? 'running' : 'pending_device' }
  } catch (error) {
    if (!(error instanceof ApiError)) throw error
    return { ...base, status: 'blocked', failure: 'authority_changed' }
  }
}

export function automaticEditJobs(s: ChatService, limit: number) {
  const jobs: { taskId: string; requestId: string }[] = []
  if (limit < 1) return jobs
  const rows = s.db.prepare(`SELECT id FROM personal_work_tasks WHERE owner_id=? AND status='active'
    AND json_type(document,'$.workspaceSetup.automaticEdit')='object' AND json_extract(document,'$.resultMessageId') IS NULL
    AND json_extract(document,'$.workspaceSetup.automaticEdit.failure') IS NULL ORDER BY updated_at,id`).iterate(s.c.actor.id)
  for (const row of rows) {
    const taskId = String(row.id), job = automaticEditJob(s, taskId)
    if (job?.status === 'pending_device' || job?.status === 'running') jobs.push({ taskId, requestId: job.requestId })
    if (jobs.length >= limit) break
  }
  return jobs
}

export function authorizeAutomaticEditExecution(s: ChatService, taskId: string, requestId: string, deviceId: string) {
  const job = automaticEditJob(s, taskId)
  if (!job) return
  if (job.requestId !== requestId || !['running', 'pending_device'].includes(job.status)) fail('FORBIDDEN')
  const { setup, original } = automaticEditTask(s, taskId)
  if (!setup.sourceImported || setup.lease?.deviceId !== deviceId || original.metadata.byteLength > workbenchHtmlEditMaxBytes) fail('FORBIDDEN')
}

export function recordAutomaticEditOutcome(s: ChatService, taskId: string, requestId: string, reason: BlockReason) {
  const { row, doc, setup, edit, original } = automaticEditTask(s, taskId)
  if (doc.resultMessageId || edit.failure || setup.requestId !== requestId) fail('INVALID_STATE')
  if (reason === 'unsupported_input' ? original.metadata.byteLength <= workbenchHtmlEditMaxBytes
    : phase(s, taskId, requestId) !== 'finished') fail('INVALID_STATE')
  edit.failure = reason
  s.db.prepare('UPDATE personal_work_tasks SET document=?,updated_at=? WHERE id=?')
    .run(JSON.stringify(doc), new Date(s.clock()).toISOString(), row.id!)
  edit.failureMessageId = recordAssistantWorkspaceResult(s, row, reason === 'unsupported_input'
    ? '网页文件超过了自动修改的大小限制。可以打开任务继续处理。'
    : '这次没能生成可交付的修订稿。可以打开任务查看原因。')
  s.db.prepare('UPDATE personal_work_tasks SET document=? WHERE id=?').run(JSON.stringify(doc), row.id!)
  return automaticEditJob(s, taskId)!
}

export function notifyAutomaticEditFailure(s: ChatService, taskId: string, requestId: string) {
  if (!storedEdit(s, taskId)) return
  try {
    const { row, doc, setup, edit } = automaticEditTask(s, taskId)
    if (setup.requestId !== requestId || doc.resultMessageId || edit.failureMessageId) return
    edit.failureMessageId = recordAssistantWorkspaceResult(s, row,
      '这次修改中断了，还没有交付文件。可以打开任务查看原因。')
    s.db.prepare('UPDATE personal_work_tasks SET document=?,updated_at=? WHERE id=?')
      .run(JSON.stringify(doc), new Date(s.clock()).toISOString(), row.id!)
  } catch (error) {
    if (!(error instanceof ApiError)) throw error
  }
}

function plainHtmlHeadings(html: string) {
  const headings: { name: string; start: number; end: number; text: string }[] = []
  const opaque = new Set(['template', 'noscript', 'textarea', 'xmp', 'iframe', 'object', 'svg', 'math']);
  const pending: { name: string; start: number }[] = []
  let ignored = 0
  const parser = new Parser({
    onopentag(name) {
      if (opaque.has(name)) ignored++
      if (!ignored && (name === 'title' || name === 'h1')) pending.push({ name, start: parser.endIndex + 1 })
    },
    onclosetag(name, implied) {
      if (opaque.has(name)) ignored--
      if (pending.at(-1)?.name !== name) return
      const { start } = pending.pop()!
      const end = parser.startIndex, text = html.slice(start, end)
      if (!implied && /^[^&<>\r\n]+$/u.test(text)) headings.push({ name, start, end, text })
    },
  })
  parser.end(html)
  return headings
}

function summarizeHtmlChanges(original: string, revised: string) {
  const before = plainHtmlHeadings(original), after = plainHtmlHeadings(revised)
  if (before.length && before.length <= 2 && before.length === after.length) {
    const allUnique = new Set(after.map(heading => heading.name)).size === after.length
    const changes = after.filter((heading, index) => heading.text !== before[index]!.text)
    const value = changes[0]?.text.trim()
    const rebuild = [...after].reverse().reduce((text, heading, index) =>
      text.slice(0, heading.start) + before[after.length - index - 1]!.text + text.slice(heading.end), revised)
    if (allUnique && value && value.length <= 100 && !/[「」\p{Cc}\p{Cf}]/u.test(value) &&
        changes.every(heading => heading.text.trim() === value) && rebuild === original) {
      const label = changes.length === 2 ? '网页标题和页面主标题' : changes[0]!.name === 'h1' ? '页面主标题' : '网页标题'
      return `${label}已改成「${value}」，其余内容保持原样。`
    }
  }
  return '网页修订稿已交回，可以打开查看。'
}

export function recordAutomaticEditResult(s: ChatService, taskId: string, requestId: string, locator: string) {
  const { row, doc, setup, original } = automaticEditTask(s, taskId)
  if (doc.resultMessageId || setup.requestId !== requestId || !setup.sourceImported ||
    phase(s, taskId, requestId) !== 'finished') fail('INVALID_STATE')
  const [, id, version, digest] = /^research-library:([A-Za-z0-9_-]+):v([1-9][0-9]*):([a-f0-9]{64})$/.exec(locator) ?? []
  if (!id || original.metadata.sha256 === digest || original.metadata.byteLength > workbenchHtmlEditMaxBytes) fail('VALIDATION_ERROR')
  const library = new ResearchLibraryService(s.db, s.c.actor, s.config.blobRoot)
  if (library.pageSource(id, Number(version)).metadata.byteLength > workbenchHtmlEditMaxBytes) fail('VALIDATION_ERROR')
  const result = library.content(id, Number(version))
  const decode = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true })
  let summary: string
  try {
    const html = decode.decode(result.bytes)
    if (html.includes('\0') || !/<[a-z][a-z0-9-]*(?:\s|\/?>)/i.test(html)) fail('VALIDATION_ERROR')
    summary = summarizeHtmlChanges(decode.decode(readAssistantChatOriginal(original)), html)
  } catch (error) {
    if (error instanceof ApiError) throw error
    fail('VALIDATION_ERROR')
  }
  return recordAssistantWorkspaceResult(s, row, summary)
}
