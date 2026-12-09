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
export { normalize as normalizeEntryText }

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
 * Rebuild the legacy body shape from entries. It is used to compare sections
 * before deciding title/summary changes and to render revisions written before
 * the entry cutover.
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
