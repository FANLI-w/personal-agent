import type { AgentTurn, Conversation } from '@research-agent-platform/contracts'
import { unquotedOwnerText } from './assistant-workbench-intent.js'
import { isMessageRetracted } from './chat-message-actions.js'
import type { ChatService, TurnInput } from './chat.js'

export const assistantOwnerIntakeSystem = [
  'Interpret meaning. Discussion, advice, status reports, dates alone and unclear goals stay in chat (recordWork=false); help clarify.',
  'Facts/preferences/decisions to remember are memory. Explicitly saving the owner’s next action uses personalTodos. Use the file protocol for a commissioned single file. Explicitly involving other people can propose team work.',
  'A project requires a concrete objective and an explicit current commission of continuing responsibility or coordinated outcomes. Group related work for one assignee. Only current owner instructions authorize writes. The service reports actual actions, readiness and progress.',
].join('\n')

export const assistantTeamProposalSystem =
  'Explicit team request: {kind:"team",title,contactIds:[listed participant ID],authorizationEvidence:exact current quote}. Proposal only.'

const bareSchedule = /^[\p{N}\s./:\-–—年月日号时分点星期周一二三四五六七八九十天今明后本下上下个]+$/u
const wrappedData = /^\s*<[^>]+>[\s\S]*?<\/[^>]+>\s*$/gmu
const withdrawnMandate = /\b(?:do not|don't|never|no need to)\s+(?:delegate|assign|take ownership|track|continue|create)\b|(?:别|不(?:要|用|必|想|能|会)|无需|取消|停止)\s*[^，。！？；\n]{0,12}(?:交给|跟进|推进|负责|处理|持续)/iu
// Compatibility for the original proposal without a mandate. It covers only
// clear ownership/continuation wording; new phrasings use semantic evidence.
export function legacyProjectMandate(text: string) {
  const request = unquotedOwnerText(text)
  return /交给你|持续(?:跟进|推进|负责|整理|处理|盯)|\b(?:take ownership|keep tracking|continue (?:tracking|leading))\b/iu.test(request)
}

export function ownerIntakeEvidence(
  s: ChatService, group: Conversation, turn: AgentTurn, input: TurnInput, evidence: string, provenanceOnly = false,
) {
  if (!input.assistantProjectEntry || !input.dailyChat || input.continuous?.structuredSuppressed ||
      input.scheduledFollowupId || input.projectExecution || group.kind !== 'personal' || group.ownerMemberId !== s.c.actor.id) return false
  const agent = s.joinedAgent(group, turn.agentContactId)
  if (agent.identity.kind !== 'personal_agent' || agent.identity.ownerMemberId !== s.c.actor.id ||
      agent.profile.role !== 'coordinator' || agent.agentRuntime) return false
  const quote = unquotedOwnerText(evidence.replace(wrappedData, ''), true)
  if (!quote || bareSchedule.test(quote.replace(/[\p{P}\s]+$/gu, ''))) return false
  return (input.continuous?.messageIds ?? [turn.inputMessageId]).some(id => {
    if (isMessageRetracted(s, id)) return false
    const message = s.projectedMessage(id)
    if (message.conversationId !== turn.conversationId || message.sequence > input.inputSequence ||
        message.origin !== 'human' || message.senderContactId !== s.human().id || !message.text?.includes(evidence)) return false
    const ownerText = unquotedOwnerText(message.text.replace(wrappedData, ''), true)
    if (!ownerText.includes(quote)) return false
    if (provenanceOnly) return true
    if (withdrawnMandate.test(ownerText)) return false
    // Evidence within an interrogative sentence is insufficient to commit work.
    // A separate direct instruction still qualifies in a mixed message.
    const sentences = ownerText.match(/[^。！？!?；;\n]+[。！？!?；;\n]?/gu) ?? []
    return sentences.some(sentence => {
      if (/[？?]\s*$/u.test(sentence)) return false
      const statement = sentence.trim().replace(/[。！!；;]$/u, '')
      return /\p{L}/u.test(statement) && (quote.includes(statement) || sentence.includes(quote))
    })
  })
}

export function projectAssignmentLines(
  commitments: { contactId: string | null; title: string; dueDate?: string | null; dueAt: string | null }[],
  coordinatorId: string, displayName: (id: string) => string,
) {
  const byAssignee = new Map<string, string[]>()
  for (const commitment of commitments) {
    const id = commitment.contactId ?? coordinatorId
    const due = commitment.dueDate ?? commitment.dueAt
    const titles = byAssignee.get(id) ?? []
    titles.push(due ? `${commitment.title}（${due}）` : commitment.title)
    byAssignee.set(id, titles)
  }
  return [...byAssignee].map(([id, titles]) => `${displayName(id)}：${titles.join('；')}`)
}
