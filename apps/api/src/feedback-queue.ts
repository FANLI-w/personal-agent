import type { DatabaseSync } from 'node:sqlite'
import { preferenceTopicKey, readPersonalPreferences } from './personal-preferences.js'
import { assistantProactiveSettings } from './assistant-greetings.js'

export const preferenceTopic = '交流与工作习惯'

export function enqueueFeedback(db: DatabaseSync, member: string, lab: string, scope: string, kind: 'chat'|'planning'|'review', source: string) {
  const settings = scope ? undefined : assistantProactiveSettings(db, member)
  if (settings && !settings.learnFromChat) return
  db.prepare('INSERT INTO assistant_feedback(member_id,lab_id,scope,kind,source_id,learning_version) VALUES(?,?,?,?,?,?) ON CONFLICT(kind,source_id) DO NOTHING')
    .run(member, lab, scope, kind, source, settings?.version ?? null)
}

export function currentHabit(db: DatabaseSync, member: string, scope = '') {
  if (scope) {
    const row = db.prepare('SELECT content FROM group_dialogue_preferences WHERE member_id=? AND conversation_id=?').get(member, scope)
    return { content: String(row?.content ?? ''), revoked: false, version: 0, id: null, writable: true }
  }
  const selected = readPersonalPreferences(db, member).effective.find(value => preferenceTopicKey(value.topic) === preferenceTopicKey(preferenceTopic))
  // Before explicit write provenance existed, manual edits and reflected
  // summaries could share origin=feedback. Preserve every ambiguous old value.
  const automatic = selected?.store === 'personal' && selected.topic === preferenceTopic && selected.origin === 'feedback' &&
    db.prepare("SELECT json_extract(document,'$.automaticHabit') AS automatic FROM personal_memory_revisions WHERE memory_id=? AND version=?")
      .get(selected.id, selected.version)?.automatic === 1
  return { content: selected?.status === 'confirmed' ? selected.content : '', revoked: selected?.status === 'revoked',
    version: selected?.version ?? 0, id: selected?.id ?? null, writable: !selected || (selected.status === 'confirmed' && automatic) }
}
