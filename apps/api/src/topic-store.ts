import { randomUUID } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'
import { AssistantTopicBody } from '@research-agent-platform/contracts'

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

export type StoredEntry = {
  id: string
  section: Section
  text: string
  status: EntryStatus
  resolution: Resolution
  position: number
  source_kind: string | null
  source_id: string | null
}

const normalize = (text: string) => text.normalize('NFKC').trim().replace(/\s+/g, ' ').toLowerCase()
const keyOf = (section: Section, text: string) => `${section}\u0000${normalize(text)}`
export { normalize as normalizeEntryText }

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
  const stored = db.prepare('SELECT id,section,text,status,resolution,position,source_kind,source_id FROM assistant_topic_entries WHERE topic_id=?')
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

/** Every row, retired included: the verb planner needs stable ids and positions. */
export function topicEntries(db: DatabaseSync, topicId: string): StoredEntry[] {
  return db.prepare('SELECT id,section,text,status,resolution,position,source_kind,source_id FROM assistant_topic_entries WHERE topic_id=? ORDER BY section,position,id')
    .all(topicId) as StoredEntry[]
}

/** Upsert planned rows by id. A new row carries an empty id and gets a fresh one here. */
export function saveTopicEntries(db: DatabaseSync, topicId: string, entries: readonly StoredEntry[], version: number, at: string) {
  const existing = new Map(db.prepare('SELECT id,text,status,resolution,position,source_kind,source_id FROM assistant_topic_entries WHERE topic_id=?').all(topicId)
    .map(row => [String(row.id), row]))
  for (const entry of entries) {
    const current = existing.get(entry.id)
    if (current) {
      const unchanged = String(current.text) === entry.text && String(current.status) === entry.status &&
        (current.resolution === null ? null : String(current.resolution)) === (entry.resolution ?? null) &&
        Number(current.position) === entry.position &&
        (current.source_kind === null ? null : String(current.source_kind)) === (entry.source_kind ?? null) &&
        (current.source_id === null ? null : String(current.source_id)) === (entry.source_id ?? null)
      if (unchanged) continue
      db.prepare('UPDATE assistant_topic_entries SET text=?,status=?,resolution=?,position=?,source_kind=?,source_id=?,version=?,updated_at=? WHERE id=?')
        .run(entry.text, entry.status, entry.resolution, entry.position, entry.source_kind, entry.source_id, version, at, entry.id)
      continue
    }
    db.prepare(`INSERT INTO assistant_topic_entries
      (id,topic_id,section,text,status,resolution,superseded_by,version,source_kind,source_id,position,created_at,updated_at)
      VALUES (?,?,?,?,?,?,NULL,?,?,?,?,?,?)`)
      .run(randomUUID(), topicId, entry.section, entry.text, entry.status, entry.resolution, version, entry.source_kind, entry.source_id, entry.position, at, at)
  }
}

/**
 * Reverse projection used while body_json is still written for old readers.
 * Superseded decisions stay in the body because the previous shape kept them;
 * done, obsolete and revoked rows leave it.
 */
export function renderTopicBody(context: string, entries: readonly StoredEntry[]): AssistantTopicBody {
  const ordered = (section: Section) => entries
    .filter(entry => entry.section === section)
    .sort((left, right) => Number(left.position) - Number(right.position))
  const decisions: { text: string; status: 'confirmed' | 'superseded' }[] = []
  for (const entry of ordered('decision')) {
    if (entry.status === 'active') decisions.push({ text: entry.text, status: 'confirmed' })
    else if (entry.status === 'resolved' && entry.resolution === 'superseded') decisions.push({ text: entry.text, status: 'superseded' })
  }
  return AssistantTopicBody.parse({
    context,
    decisions,
    openQuestions: ordered('open_question').filter(entry => entry.status === 'active').map(entry => entry.text),
    next: ordered('next').filter(entry => entry.status === 'active').map(entry => entry.text),
    constraints: ordered('constraint').filter(entry => entry.status === 'active').map(entry => entry.text),
  })
}
