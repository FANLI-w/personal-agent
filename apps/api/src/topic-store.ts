import { randomUUID } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'
import type { AssistantTopicBody } from '@research-agent-platform/contracts'

type Section = 'decision' | 'open_question' | 'next' | 'constraint'
type EntryStatus = 'active' | 'resolved' | 'revoked'
type Resolution = 'superseded' | 'done' | 'obsolete' | null

/** One active row as injection reads it. */
export type TopicEntryRow = {
  section: Section
  text: string
  status: EntryStatus
  resolution: Resolution
  position: number
}

/** The four prompt slices; caps mirror the previous body-based rendering. */
export type TopicSlices = {
  decisions: string[]
  constraints: string[]
  next: string[]
  openQuestions: string[]
}

export type DesiredEntry = {
  section: Section
  text: string
  status: Extract<EntryStatus, 'active' | 'resolved'>
  resolution: Extract<Resolution, 'superseded' | null>
  position: number
}

type StoredEntry = {
  id: string
  section: Section
  text: string
  status: EntryStatus
  resolution: Resolution
  position: number
}

const normalize = (text: string) => text.normalize('NFKC').trim().replace(/\s+/g, ' ').toLowerCase()
const keyOf = (section: Section, text: string) => `${section}\u0000${normalize(text)}`

/** Active rows only: resolved and revoked entries never enter the prompt. */
export function activeTopicEntries(db: DatabaseSync, topicId: string): TopicEntryRow[] {
  return db.prepare("SELECT section,text,status,resolution,position FROM assistant_topic_entries WHERE topic_id=? AND status='active'")
    .all(topicId) as TopicEntryRow[]
}

/**
 * Ordering and caps live here so injection has one implementation: decisions and
 * constraints take the newest three, next the first five and open questions the
 * first three. Changing a cap is a prompt change, not a storage change.
 */
export function topicSlices(entries: readonly TopicEntryRow[]): TopicSlices {
  const active = (section: Section) => entries
    .filter(entry => entry.section === section && entry.status === 'active')
    .sort((left, right) => Number(left.position) - Number(right.position))
  return {
    decisions: active('decision').slice(-3).map(entry => String(entry.text)),
    constraints: active('constraint').slice(-3).map(entry => String(entry.text)),
    next: active('next').slice(0, 5).map(entry => String(entry.text)),
    openQuestions: active('open_question').slice(0, 3).map(entry => String(entry.text)),
  }
}

/**
 * The body stays authoritative during the transition. Each section becomes rows:
 * decisions carry their confirmed/superseded state, the three current-state
 * sections are always active until they leave the body.
 */
export function desiredEntries(body: AssistantTopicBody): DesiredEntry[] {
  return [
    ...body.decisions.map((decision, position) => ({
      section: 'decision' as const,
      text: decision.text,
      status: (decision.status === 'superseded' ? 'resolved' : 'active') as DesiredEntry['status'],
      resolution: (decision.status === 'superseded' ? 'superseded' : null) as DesiredEntry['resolution'],
      position,
    })),
    ...body.openQuestions.map((text, position) => ({ section: 'open_question' as const, text, status: 'active' as const, resolution: null, position })),
    ...body.next.map((text, position) => ({ section: 'next' as const, text, status: 'active' as const, resolution: null, position })),
    ...body.constraints.map((text, position) => ({ section: 'constraint' as const, text, status: 'active' as const, resolution: null, position })),
  ]
}

/**
 * Derive the entry rows from the body after a topic write. Runs inside the
 * caller's transaction: the topic row and its entries change together.
 * A row that leaves the body is retired instead of deleted, so history and
 * later source links keep a stable target.
 */
export function syncTopicEntries(db: DatabaseSync, topicId: string, body: AssistantTopicBody, version: number, at: string) {
  const stored = db.prepare('SELECT id,section,text,status,resolution,position FROM assistant_topic_entries WHERE topic_id=?')
    .all(topicId) as StoredEntry[]
  // Revoked rows never come back: the source was withdrawn, not merely replaced.
  const byKey = new Map(stored.filter(row => row.status !== 'revoked').map(row => [keyOf(row.section, row.text), row]))
  const kept = new Set<string>()
  for (const entry of desiredEntries(body)) {
    const current = byKey.get(keyOf(entry.section, entry.text))
    if (!current) {
      db.prepare(`INSERT INTO assistant_topic_entries
        (id,topic_id,section,text,status,resolution,superseded_by,version,source_kind,source_id,position,created_at,updated_at)
        VALUES (?,?,?,?,?,?,NULL,?,NULL,NULL,?,?,?)`)
        .run(randomUUID(), topicId, entry.section, entry.text, entry.status, entry.resolution, version, entry.position, at, at)
      continue
    }
    kept.add(current.id)
    if (current.text === entry.text && current.status === entry.status && current.resolution === entry.resolution && current.position === entry.position) continue
    db.prepare('UPDATE assistant_topic_entries SET text=?,status=?,resolution=?,position=?,version=?,updated_at=? WHERE id=?')
      .run(entry.text, entry.status, entry.resolution, entry.position, version, at, current.id)
  }
  for (const row of stored) {
    if (kept.has(row.id) || row.status !== 'active') continue
    db.prepare("UPDATE assistant_topic_entries SET status='resolved',resolution='obsolete',version=?,updated_at=? WHERE id=?")
      .run(version, at, row.id)
  }
}
