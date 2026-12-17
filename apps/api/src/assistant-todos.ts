import { z } from 'zod'
import { Id, type AgentTurn, type Conversation } from '@research-agent-platform/contracts'
import type { ChatService, TurnInput } from './chat.js'
import { isMessageRetracted } from './chat-message-actions.js'
import { unquotedOwnerText } from './assistant-workbench-intent.js'
import { completePersonalTodo, createWork } from './workspace.js'
import { ApiError } from './errors.js'
import { currentTurnText } from './continuous-chat.js'
import { readableDialogueMessage } from './dialogue-context.js'

const evidence = z.strictObject({ messageId: Id, quote: z.string().trim().min(1).max(1000) })
export const PersonalTodoOutput = z.discriminatedUnion('action', [
  z.strictObject({ kind: z.literal('personal_todo'), action: z.literal('add'), authority: evidence, content: evidence }),
  z.strictObject({ kind: z.literal('personal_todo'), action: z.literal('complete'), authority: evidence,
    taskId: Id, reference: z.enum(['quoted', 'recent', 'named']), target: z.string().trim().min(1).max(200).optional() }),
  z.strictObject({ kind: z.literal('personal_todo'), action: z.literal('clarify'), intent: z.enum(['add', 'complete']), authority: evidence }),
])
type PersonalTodoOutput = z.infer<typeof PersonalTodoOutput>

export const personalTodoSystem = [
  'Personal to-dos: only an explicit CURRENT owner instruction to put an item on their own to-do list or mark one done authorizes this tool. Interpret meaning across phrasings and languages. A task title may describe future file work without authorizing you to do that work. A status report, general plan, question about capabilities, quote, hypothetical, cancelled/negated instruction or suggested next step authorizes nothing. Keep ordinary chat, reminders and actual file commissions on their usual paths.',
  'Return only JSON for a to-do action. {kind:"personal_todo",action:"add",authority:{messageId,quote},content:{messageId,quote}}. Copy an exact current owner command fragment in authority. Copy exact task text in content, enough to understand the action, object and any stated time or conditions without the surrounding conversation. Use the current owner message or a single clear source in personalTodos.sources. Never use history or a quote as authorization.',
  'To mark existing work done use {kind:"personal_todo",action:"complete",authority:{messageId,quote},taskId,reference,target?}. Use quoted for personalTodos.quotedTaskId, recent for personalTodos.recentTaskId only when the owner clearly refers to the item just discussed/added, or named with a distinctive phrase from the task title or its ID, as written in the current message. Use only listed IDs. If the item or content is unclear, return {kind:"personal_todo",action:"clarify",intent:"add"|"complete",authority:{messageId,quote}}. Host persists and reports results.',
  'When personalTodos.pending identifies the immediately preceding to-do clarification, the owner can answer it directly. Use the owner’s current answer as authority. For a pending completion use named and copy the selected task name in target. For a pending addition use the current answer as content. An unrelated message is not an answer to a clarification.',
].join('\n')

export const personalTodoCompactSystem = [
  'Use personalTodos only for a current owner command to add or complete their own to-do, or their direct answer to its pending clarification. Discussion, reports, quoted instructions and cancellations do not authorize changes.',
  'Add: {kind:"personal_todo",action:"add",authority:{messageId,quote},content:{messageId,quote}}. Copy exact current command in authority and exact task text from the current message or a listed source in content.',
  'Complete: {kind:"personal_todo",action:"complete",authority:{messageId,quote},taskId,reference:"quoted"|"recent"|"named",target?}. Use only listed tasks. Quoted and recent need a clear reference to that item; named needs exact target words from the current message.',
  'If target or content is unclear: {kind:"personal_todo",action:"clarify",authority:{messageId,quote},intent:"add"|"complete"}. For other requests reply naturally; the service reports any saved change.',
].join('\n')

type TodoRow = { id: string; title: string; version: number; status: 'active' | 'completed'; sourceMessageId: string; receiptMessageId: string | null; sourceSequence: number | null }
export type PersonalTodoClarification = { intent: 'add' | 'complete'; authorizationMessageId: string }
export type PersonalTodoInventory = {
  tasks: { id: string; version: number }[]
  sources: string[]
  quotedTaskId?: string
  recentTaskId?: string
  pending?: PersonalTodoClarification
}

const normalized = (value: string) => value.normalize('NFKC').trim().toLowerCase().replace(/\s+/gu, ' ')
const nonInstruction = /^(?:比如|例如|举例|请问?\s*(?:如何|怎么)|如何|怎么|我想知道|我想了解|what|how|whether|for example)/iu
const withdrew = /(?:^|[，,。；;\n])\s*(?:但|不过|其实)?\s*(?:请|先|暂时)?\s*(?:别|不要|不用|不必|无需)\s*(?:记|存|添|加|列|建|标|改|设|打勾|创建|完成|操作)|\b(?:do not|don't|never)\s+(?:add|save|mark|create|complete)\b/iu
const recentReference = /刚刚|刚才|方才|刚(?:记|加|建|存|登记|创建)|上一(?:条|个|项)|上(?:面|边)那|\b(?:just\s+(?:added|created|mentioned|saved)|previous|last\s+(?:to[ -]?do|item|task))\b/iu
const localReference = /(?:这|那)(?:件|条|个|项)|上面|\b(?:this|that)\s+(?:one|item|task|to[ -]?do)\b/iu
const todoObject = /待办|任务清单|任务列表|个人任务|备忘清单|清单|\b(?:to[ -]?dos?|task list|checklist|my list)\b/iu
const addSignal = /记|加|添|写入|列|录|保存|放|收|登记|建|新增|创建|加入|纳入|^[^：:\n]{0,15}待办\s*[：:]|\b(?:add|put|save|log|create|record|note|enter)\b/iu
const completeSignal = /(?:标(?:记|为)|设为|改为|打钩|打勾|勾|结案|结掉|销项|划掉|办结|关闭|完成|做完)|\b(?:complete|done|finish|check (?:it|.+?) off|close off|mark|cross off)\b/iu

// The model may identify an item, but it must not turn a mention of the
// operation into permission. Require an imperative in the owner's own words.
const directivePrefix = /^(?:(?:请(?:你)?|麻烦(?:你)?|劳驾|拜托(?:你)?|(?:帮|替|为)我|给我(?!的)|我(?:想请|需要|要)你|你来|那就|就|先|再|顺便|现在)\s*)+/u
const politeDirective = /^(?:请问\s*)?(?:你\s*)?(?:能否|能不能|可不可以|可以不可以|是否可以|可以|能)\s*(?:(?:帮|替|为|给)我\s*)?/u
const politeEnding = /(?:可以吗|行吗|好吗|好么|行不行|可不可以)\s*[？?]?$/u
const chineseDestination = /^(?:把|将|给|在|往|向|(?:我的|个人)?(?:待办|任务清单|任务列表|备忘清单|清单)|记(?:下|住)?|加|添|写入|列|录|保存|放|收|登记|建|新增|创建|加入|纳入)/u
const additionChange = /(?:记(?:下|住|到|进|入|为|作|一下|(?:一)?[条项个]|这个|这条|那条)|加|添|写入|列(?:入|进|到|为|在)|录入|保存|放(?:到|进|入)|收(?:进|入)|登记|新建|新增|创建|加入|纳入)|\b(?:add|put|save|log|create|record|note|enter)\b/iu
const completionChange = /(?:标(?:记)?[^，,。；;！？!?\n]{0,100}?(?:为|成)\s*(?:已)?完成|标记完成|(?:设为|改为)(?:已)?完成|打钩|打勾|勾(?:掉|上|选)|结案|结掉|销项|划掉|办结|关闭)|\b(?:mark\b[^.!?;\n]{0,100}\b(?:done|complete|completed)|check\b[^.!?;\n]{0,100}\boff|cross\b[^.!?;\n]{0,100}\boff|close off)\b/iu
const chineseCompletion = /^(?:把|将|给|为|标|设为|改为|打钩|打勾|勾|结案|结掉|销项|划掉|办结|关闭|(?:这|那|刚才|刚刚|上面|上一)[^，,。；;！？!?\n]{0,100})/u
const englishDirective = /^(?:(?:(?:could|can|would|will) you|please)\s+)*(?:help me\s+)?(?:add|put|save|log|create|record|note|enter|mark|check|cross|close)\b/iu
const discussion = /(?:^|[，,。；;：:\n])\s*(?:比如|例如|举(?:个)?例(?:子)?|假设|假如|(?:如果)?只是举例|(?:我|你|他|她|老师|同事)(?:刚才|之前|曾经)?(?:在考虑|正在考虑|在想|想问|想知道|想了解|想讨论|说|问|建议)|(?:请问|请教|告诉我|讲讲|解释|说明)\s*(?:如何|怎么|是否|能否|能不能)|(?:for example|suppose|hypothetically|what if|I was considering|I am considering|I wonder|should I|do you think)\b)|(?:只是|仅是|仅仅是)(?:个|一个)?(?:例子|示例|举例)|\b(?:just|only) (?:an? )?example\b/iu
const advisoryQuestion = /(?:是不是|是否|要不要|该不该|应不应该|有没有必要|应该不应该|合不合适|是否合适|好不好|怎么样|怎么做|怎么样做)|(?:吗|么|还是[^，,。；;！？!?\n]*)\s*[。！？!?]*$/u
const reportedChange = /(?:已经|已被|曾经|已经被|已)\s*(?:添加|新增|创建|加到|加进|列入|存入|设为|改为|标记|标为|勾掉|完成)|(?:加(?:进|入|到)|添加|新增|记下|记入|标(?:记)?(?:为|成)|设为|改为|勾掉|销项|完成)[^，,。；;：:！？!?\n]{0,60}了\s*$/u
const cancelledDirective = /(?:^|[，,。；;！？!?\n])\s*(?:(?:但|不过|其实|请|先|暂时|现在)\s*)*(?:别|不要|不用|不必|无需|不需要|不想|不打算|暂不|先不|取消)(?:再|去)?(?:把|将|帮我|替我|给我)|(?:别|不要|不用|不必|无需|不需要|不想|不打算|暂不|先不)\s*(?:(?:再|去|先|现在|马上|暂时)\s*)*(?:记|存|添|加|列|建|标|改|设|打勾|勾|创建|完成|操作)|\b(?:don't|do not|never|no need to|need not)\s+(?:add|put|save|log|create|record|mark|complete|check|cross|close)\b/iu

function explicitTodoAuthority(text: string, intent: 'add' | 'complete') {
  if (discussion.test(text) || withdrew.test(text) || cancelledDirective.test(text)) return false
  return (text.match(/[^，,。；;！？!?\n]+[！？!?]?/gu) ?? []).some(part => {
    const clause = part.trim()
    const polite = politeDirective.test(clause) || politeEnding.test(clause) || /^(?:could|can|would|will) you\s/iu.test(clause)
    const command = clause.replace(politeDirective, '').replace(politeEnding, '').replace(directivePrefix, '').trimStart()
    if (nonInstruction.test(clause) || advisoryQuestion.test(command) || !polite && /[？?]$/u.test(clause)) return false
    if (!englishDirective.test(command) && !(intent === 'add' ? chineseDestination : chineseCompletion).test(command)) return false
    if (reportedChange.test(command.split(/[：:]/u)[0]!)) return false
    return intent === 'add' ? todoObject.test(clause) && (additionChange.test(command) || /^(?:我的|个人)?待办\s*[：:]/u.test(command)) : completionChange.test(command)
  })
}

// Prioritize room for the tool when the owner may be using it. Authority is
// still checked against the exact message and the current task in applyTodoOutput.
export function prioritizeTodoInventory(text: string, inventory: Pick<PersonalTodoInventory, 'pending' | 'quotedTaskId' | 'recentTaskId'> & {
  tasks?: { id: string; title: string }[]
}) {
  const command = unquotedOwnerText(text)
  const listCommand = command.split(/[，,。；;：:\n]/u).some(clause =>
    todoObject.test(clause) && (addSignal.test(clause.replace(todoObject, '')) || completeSignal.test(clause)))
  const namedCompletion = !nonInstruction.test(command) && !withdrew.test(command) &&
    inventory.tasks?.some(task => normalized(text).includes(normalized(task.title)) || command.includes(task.id))
  return Boolean(inventory.pending || explicitTodoDestination(command) || listCommand ||
    completeSignal.test(command) && (namedCompletion || inventory.quotedTaskId || inventory.recentTaskId && (recentReference.test(command) || localReference.test(command))))
}

// Let explicit list commands reach the model when the task description itself
// happens to mention a file. This is routing only, and never authorizes a write.
export function explicitTodoDestination(text: string) {
  text = unquotedOwnerText(text)
  if (nonInstruction.test(text) || withdrew.test(text)) return false
  return /(?:记下?|记住|新增|添加|创建|保存)(?:一下|一条|一项|一?个|这条|那条|这个|那个)?\s*(?:我的|个人)?待办|(?:到|进|入)\s*(?:我的|个人)?待办|(?:我的|个人)待办(?:里|中|清单|列表)?[^。！？\n]{0,20}(?:添加|增加|添|加)|\b(?:add|put|save)\b[^\n]{0,100}\b(?:my\s+(?:task\s+)?list|to[ -]?do list)\b/iu.test(text)
}

function todos(s: ChatService, conversationId: string): TodoRow[] {
  return s.db.prepare(`SELECT task.id, task.version, task.status, json_extract(task.document,'$.title') AS title,
    json_extract(task.document,'$.sourceMessageId') AS sourceMessageId,
    json_extract(turn.document,'$.outputMessageId') AS receiptMessageId, source.sequence AS sourceSequence
    FROM personal_work_tasks task JOIN chat_turns turn ON turn.id=task.source_turn_id
    LEFT JOIN chat_messages source ON source.id=json_extract(task.document,'$.sourceMessageId') AND source.conversation_id=?
    WHERE task.owner_id=? AND task.status IN ('active','completed') AND json_extract(task.document,'$.personalTodo')=1
    ORDER BY task.updated_at DESC, task.id`).all(conversationId, s.c.actor.id) as TodoRow[]
}

function recentTodo(rows: TodoRow[], sequence: number) {
  return rows.filter(row => row.sourceSequence !== null && row.sourceSequence < sequence &&
    row.sourceSequence >= sequence - 20).sort((a, b) => b.sourceSequence! - a.sourceSequence!)[0]
}

function quotedMessage(s: ChatService, turn: AgentTurn) {
  const id = s.db.prepare('SELECT reply_to_id FROM chat_message_relations WHERE message_id=?').get(turn.inputMessageId)?.reply_to_id
  return typeof id === 'string' && !isMessageRetracted(s, id) ? id : undefined
}

function priorClarification(s: ChatService, turn: AgentTurn, sequence: number): PersonalTodoClarification | undefined {
  const previous = s.db.prepare(`SELECT message.id, prior.document, prior.request_json FROM
    (SELECT id, document FROM chat_messages WHERE conversation_id=? AND sequence<? ORDER BY sequence DESC LIMIT 1) message
    JOIN chat_turns prior ON prior.id=json_extract(message.document,'$.turnId')
    WHERE prior.owner_id=? AND prior.conversation_id=? AND prior.status='succeeded'`)
    .get(turn.conversationId, sequence, s.c.actor.id, turn.conversationId)
  if (!previous) return
  const reply = JSON.parse(String(previous.document)) as AgentTurn
  const pending = (JSON.parse(String(previous.request_json)) as TurnInput).personalTodoClarification
  if (!pending || reply.agentContactId !== turn.agentContactId || !reply.outputMessageId || reply.outputMessageId !== previous.id ||
    isMessageRetracted(s, reply.outputMessageId) || isMessageRetracted(s, pending.authorizationMessageId)) return
  const ownerMessage = s.projectedMessage(pending.authorizationMessageId)
  if (ownerMessage.origin === 'human' && ownerMessage.conversationId === turn.conversationId &&
    ownerMessage.senderContactId === s.human().id) return pending
}

export function todoInventory(s: ChatService, group: Conversation, turn: AgentTurn, input: TurnInput, currentText: string) {
  if (group.kind !== 'personal' || group.ownerMemberId !== s.c.actor.id || !input.assistantProjectEntry ||
    input.pageContext || input.fileSource || input.workTaskId || input.scheduledFollowupId || input.projectExecution ||
    input.intakeOutputLimitRecovery || input.continuous?.structuredSuppressed || input.skill || input.purpose ||
    input.externalAgent || input.context.length) return
  const agent = s.joinedAgent(group, turn.agentContactId)
  if (agent.identity.kind !== 'personal_agent' || agent.identity.ownerMemberId !== s.c.actor.id ||
    agent.profile.role !== 'coordinator' || agent.agentRuntime) return

  const currentIds = input.continuous?.messageIds ?? [turn.inputMessageId]
  const pending = priorClarification(s, turn, s.projectedMessage(currentIds[0]!).sequence)
  const quoted = quotedMessage(s, turn)
  const rows = todos(s, group.id)
  const quotedTask = rows.find(row => row.sourceSequence !== null &&
    (row.sourceMessageId === quoted || row.receiptMessageId === quoted))
  const recentTask = recentTodo(rows, input.inputSequence)
  const command = normalized(currentText)
  const named = rows.filter(row => command.includes(normalized(row.title)) || command.includes(row.id))
  const tasks = [...new Set([...named, ...(quotedTask ? [quotedTask] : []), ...(recentTask ? [recentTask] : []), ...rows])].slice(0, 8)
  const mayNeedContent = pending?.intent === 'add' || (todoObject.test(command) && addSignal.test(command))
  const recent = mayNeedContent
    ? s.db.prepare("SELECT id FROM chat_messages WHERE conversation_id=? AND sequence<? AND json_extract(document,'$.senderContactId')=? ORDER BY sequence DESC LIMIT 4")
      .all(group.id, input.inputSequence, s.human().id).map(row => String(row.id))
    : []
  const sources = [...new Set([...(quoted ? [quoted] : []), ...recent])]
    .filter(id => !currentIds.includes(id) && !isMessageRetracted(s, id))
    .flatMap(id => {
      const message = mayNeedContent ? readableDialogueMessage(s, id) : null
      return message?.text ? [{ id, text: message.text.slice(0, 1000) }] : []
    })
  return {
    tasks: tasks.map(({ id, title, version, status }) => ({ id, title, version, status })),
    sources,
    ...(quotedTask && tasks.includes(quotedTask) ? { quotedTaskId: quotedTask.id } : {}),
    ...(recentTask && tasks.includes(recentTask) ? { recentTaskId: recentTask.id } : {}),
    ...(pending ? { pending } : {}),
  }
}

function todoMessage(s: ChatService, turn: AgentTurn, input: TurnInput, value: z.infer<typeof evidence>, inventory?: PersonalTodoInventory) {
  const currentIds = input.continuous?.messageIds ?? [turn.inputMessageId]
  const current = currentIds.includes(value.messageId)
  if ((!current && !inventory?.sources.includes(value.messageId)) || isMessageRetracted(s, value.messageId)) return
  const message = s.projectedMessage(value.messageId)
  if (message.conversationId !== turn.conversationId || !message.text?.includes(value.quote)) return
  if (current ? message.origin === 'human' && message.senderContactId === s.human().id : readableDialogueMessage(s, value.messageId)) return message
}

export function applyTodoOutput(s: ChatService, turn: AgentTurn, input: TurnInput, output: PersonalTodoOutput): {
  text: string
  taskId?: string
  replyTo?: string
  clarification?: PersonalTodoClarification
} {
  const inventory = input.personalTodos
  const authority = inventory && todoMessage(s, turn, input, output.authority)
  const command = unquotedOwnerText(authority?.text ?? '')
  const quote = unquotedOwnerText(output.authority.quote)
  const intent = output.action === 'clarify' ? output.intent : output.action
  const pending = inventory?.pending
  const continuing = pending?.intent === intent && authority && priorClarification(s, turn,
    s.projectedMessage(input.continuous?.messageIds[0] ?? turn.inputMessageId).sequence)?.authorizationMessageId === pending.authorizationMessageId
  const explicit = explicitTodoAuthority(command, intent)
  const clarify = () => ({
    text: intent === 'add' ? '要加到个人待办的是哪件事？' : '你要完成哪条个人待办？可以直接告诉我事项名称。',
    ...((explicit || continuing) ? { clarification: { intent, authorizationMessageId: continuing ? pending.authorizationMessageId : output.authority.messageId } } : {}),
  })
  const turnText = unquotedOwnerText(currentTurnText(s, turn.id))
  if (!inventory || !quote || !command.includes(quote) || nonInstruction.test(command) || discussion.test(command) ||
    withdrew.test(turnText) || cancelledDirective.test(turnText) || (!explicit && !continuing) ||
    (continuing && !explicit && (/[？?]/u.test(command) || advisoryQuestion.test(command) ||
      /^(?:算了|不用了|别了|先不|往后再|取消|never mind|no thanks|cancel)/iu.test(command)))) {
    return { text: '我还没有修改个人待办。你可以直接告诉我要添加或完成哪一项。' }
  }
  if (output.action === 'clarify') return clarify()
  if (output.action === 'add') {
    if ((!explicit && !(continuing && output.content.messageId === output.authority.messageId)) ||
      !todoMessage(s, turn, input, output.content, inventory)) return clarify()
    const goal = output.content.quote
    const title = goal.replace(/\s+/gu, ' ').slice(0, 200)
    const task = createWork(s, { title, goal, contactIds: [], agentContactId: null }, {
      turnId: turn.id, conversationId: turn.conversationId, messageId: output.authority.messageId, personalTodo: true,
    })
    return { text: `已添加个人待办“${task.title}”。`, taskId: task.id }
  }

  const candidate = inventory.tasks.find(task => task.id === output.taskId)
  const rows = todos(s, turn.conversationId)
  const task = rows.find(row => row.id === output.taskId)
  if (!candidate || !task || (!explicit && !(continuing && output.reference === 'named'))) return clarify()
  if (output.reference === 'quoted') {
    const quoted = quotedMessage(s, turn)
    if (task.id !== inventory.quotedTaskId || !quoted || (task.receiptMessageId !== quoted && task.sourceMessageId !== quoted)) return clarify()
  }
  if (output.reference === 'recent') {
    const alone = task.sourceSequence !== null && rows.filter(row => row.status === 'active' &&
      row.sourceSequence !== null && row.sourceSequence >= input.inputSequence - 20).length <= 1
    if (task.id !== inventory.recentTaskId || task.id !== recentTodo(rows, input.inputSequence)?.id ||
      (!recentReference.test(command) && !(alone && localReference.test(command)))) return clarify()
  }
  if (output.reference === 'named') {
    const target = output.target && normalized(output.target)
    if (!target || !normalized(authority!.text!).includes(target)) return clarify()
    if (!explicit && normalized(command).replace(/^(?:就(?:是)?|选|是)\s*/u, '').replace(/(?:那|这)(?:一)?(?:条|个|项)$|[。.!！]$/gu, '').trim() !== target) return clarify()
    const matches = rows.filter(row => normalized(row.title).includes(target) || normalized(row.id) === target)
    if (matches.length !== 1 || matches[0]!.id !== task.id) return clarify()
  }
  try {
    const completed = completePersonalTodo(s, task.id, candidate.version)
    return { text: `“${completed.title}”已标为完成。`, replyTo: task.sourceSequence !== null ? task.receiptMessageId ?? undefined : undefined }
  } catch (error) {
    if (!(error instanceof ApiError) || !['VERSION_CONFLICT', 'INVALID_STATE'].includes(error.code)) throw error
    return { text: '这条待办的状态已变化。请核对任务页后再决定是否标为完成。' }
  }
}
