import { createHash, randomUUID } from 'node:crypto'
import {
  closeSync, constants, fstatSync, fsyncSync, ftruncateSync, lstatSync, mkdirSync, openSync,
  readFileSync, readdirSync, readSync, realpathSync, renameSync, unlinkSync, writeSync,
} from 'node:fs'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { z } from 'zod'

export const scopedMemoryDirectoryName = 'scoped-memory'
export const memoryScopeKinds = ['personal', 'lab', 'project'] as const
export const memoryDocumentNames = ['memory_log.md', 'memory_current.md'] as const
export type MemoryScope = { kind: typeof memoryScopeKinds[number]; id: string }
type Storage = { blobRoot: string }

const utf8 = (value: string) => Buffer.from(value).toString('utf8') === value
const identifier = z.string().min(1).max(512).refine(utf8)
const statusSchema = z.enum(['active', 'resolved', 'revoked'])
const versionSchema = z.int().positive()
const hashSchema = z.string().regex(/^[a-f0-9]{64}$/)
const metadataSchema = z.strictObject({
  id: identifier,
  version: versionSchema,
  kind: z.enum(['preference', 'decision', 'progress', 'thread', 'note']),
  status: statusSchema,
  title: z.string().max(512).refine(utf8),
  at: z.iso.datetime({ offset: true }),
  source: z.strictObject({ kind: z.enum(['message', 'task', 'manual', 'legacy']), id: identifier }).optional(),
  operation: hashSchema.optional(),
})
const eventSchema = metadataSchema.extend({ text: z.string().max(32_768).refine(utf8) })
export type MemoryEvent = z.infer<typeof eventSchema>

export class MemoryVersionConflict extends Error {
  constructor() { super('MEMORY_VERSION_CONFLICT'); this.name = 'MemoryVersionConflict' }
}

type Revision = { version: number; status: MemoryEvent['status']; digest: string; active?: MemoryEvent }
type LedgerPosition = { epoch: string; offset: number; lastHash: string | null }
type LedgerState = LedgerPosition & { revisions: Map<string, Revision> }
const checkpointSchema = z.strictObject({
  epoch: z.uuid(),
  offset: z.int().nonnegative(),
  lastHash: hashSchema.nullable(),
  bodyHash: hashSchema,
  revisions: z.array(z.tuple([identifier, versionSchema, statusSchema, hashSchema])),
})

const logTitle = '# Memory revision log\n\n'
const currentTitle = '# Current memory\n\n'
const ledgerHeader = (epoch: string) => Buffer.from(`${logTitle}<!-- scoped-memory-ledger:1 ${epoch} -->\n\n`)
const ledgerHeaderLength = ledgerHeader('0'.repeat(36)).length
const commitMarker = (hash: string) => Buffer.from(`<!-- scoped-memory-commit:1 ${hash} -->\n\n`)
const commitMarkerLength = commitMarker('0'.repeat(64)).length
const recordHeader = /^<!-- scoped-memory-event:1 ([\w-]+) (\d+) -->$/
const checkpointHeader = /^<!-- scoped-memory-checkpoint:1 ([\w-]+) -->$/
const batchHeader = /^<!-- scoped-memory-batch:1 (\d+) ([a-f0-9]{64}) -->$/

function sha(bytes: Buffer | string) { return createHash('sha256').update(bytes).digest('hex') }
function encoded(value: unknown) { return Buffer.from(JSON.stringify(value)).toString('base64url') }
function decoded(value: string): unknown { return JSON.parse(Buffer.from(value, 'base64url').toString('utf8')) }
function failLedger(): never { throw new Error('INVALID_SCOPED_MEMORY_LEDGER') }

function entry(path: string) {
  try { return lstatSync(path) } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
  }
}

function requireDirectory(path: string) {
  const info = entry(path)
  if (info && (!info.isDirectory() || info.isSymbolicLink())) throw new Error('INVALID_SCOPED_MEMORY_PATH')
  return info !== undefined
}

function syncDirectory(path: string) {
  // Windows does not allow opening a directory with node:fs. File data is still flushed before rename.
  if (process.platform === 'win32') return
  const fd = openSync(path, constants.O_RDONLY | constants.O_DIRECTORY | (constants.O_NOFOLLOW ?? 0))
  try { fsyncSync(fd) } finally { closeSync(fd) }
}

function scopedDirectory(config: Storage, scope: MemoryScope, create: boolean) {
  if (!memoryScopeKinds.includes(scope.kind) || !identifier.safeParse(scope.id).success) throw new Error('INVALID_MEMORY_SCOPE')
  if (!requireDirectory(config.blobRoot)) {
    if (!create) return
    mkdirSync(config.blobRoot, { recursive: true, mode: 0o700 })
    requireDirectory(config.blobRoot)
  }
  let parent = realpathSync(config.blobRoot)
  for (const name of [scopedMemoryDirectoryName, scope.kind, sha(scope.id)]) {
    const path = join(parent, name)
    if (!requireDirectory(path)) {
      if (!create) return
      try { mkdirSync(path, { mode: 0o700 }); syncDirectory(parent) } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error
      }
      if (!requireDirectory(path)) throw new Error('INVALID_SCOPED_MEMORY_PATH')
    }
    parent = path
  }
  return parent
}

function regular(path: string) {
  const info = entry(path)
  if (info && (!info.isFile() || info.isSymbolicLink() || info.nlink !== 1)) throw new Error('INVALID_SCOPED_MEMORY_PATH')
  return info
}

function checkedOpen(path: string, flags: number) {
  const previous = regular(path)
  const fd = openSync(path, flags | (constants.O_NOFOLLOW ?? 0), 0o600)
  try {
    const opened = fstatSync(fd)
    if (!opened.isFile() || opened.nlink !== 1 || (previous && (previous.ino !== opened.ino || previous.dev !== opened.dev))) {
      throw new Error('INVALID_SCOPED_MEMORY_PATH')
    }
    return fd
  } catch (error) { closeSync(fd); throw error }
}

function readDocument(path: string) {
  if (!regular(path)) return
  const fd = checkedOpen(path, constants.O_RDONLY)
  try { return readFileSync(fd) } finally { closeSync(fd) }
}

function writeAll(fd: number, bytes: Buffer, offset: number) {
  for (let written = 0; written < bytes.length;) {
    const count = writeSync(fd, bytes, written, bytes.length - written, offset + written)
    if (count === 0) throw new Error('SCOPED_MEMORY_SHORT_WRITE')
    written += count
  }
}

function replaceDocument(directory: string, name: typeof memoryDocumentNames[number], bytes: Buffer) {
  const path = join(directory, name)
  const temporary = `${path}.tmp`
  regular(path)
  const fd = checkedOpen(temporary, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL)
  try { writeAll(fd, bytes, 0); fsyncSync(fd) } finally { closeSync(fd) }
  renameSync(temporary, path)
  syncDirectory(directory)
}

function locked<T>(directory: string, fn: () => T) {
  const lockPath = join(directory, '.writer.sqlite')
  closeSync(checkedOpen(lockPath, constants.O_WRONLY | constants.O_CREAT))
  const lock = new DatabaseSync(lockPath)
  try {
    // SQLite's process locks also work when API and worker use different PID namespaces.
    // This database contains no data. It exists solely to release the mutex on process exit.
    lock.exec('PRAGMA busy_timeout=2000; BEGIN IMMEDIATE')
    try {
      for (const name of memoryDocumentNames) {
        const temporary = join(directory, `${name}.tmp`)
        if (regular(temporary)) unlinkSync(temporary)
      }
      return fn()
    } finally { lock.exec('ROLLBACK') }
  } finally { lock.close() }
}

function eventBody(text: string) { return `    ${text.replaceAll('\n', '\n    ')}` }

function eventHeading(event: Omit<MemoryEvent, 'text'>) {
  const title = event.title.replace(/[\u0000-\u001f\u007f\u0085\u2028\u2029]/g, ' ').replace(/[!-/:-@\[-`{-~]/g, '\\$&')
  return `### ${event.status === 'revoked' ? 'Revoked' : title}\n\n${event.at} · ${event.kind} · ${event.status} · v${event.version}\n\n`
}

function eventMarkdown(event: MemoryEvent) {
  const { text, ...metadata } = event
  const body = eventBody(text)
  return Buffer.from(`<!-- scoped-memory-event:1 ${encoded(metadata)} ${Buffer.byteLength(body)} -->\n\n${eventHeading(metadata)}${body}\n\n`)
}

function preparedEvent(input: MemoryEvent) {
  const event = eventSchema.parse(input)
  if (event.status !== 'revoked') return event
  const { source: _source, ...metadata } = event
  return { ...metadata, title: '', text: '' }
}

function splitRecords(payload: Buffer) {
  const result: MemoryEvent[] = []
  let start = 0
  while (start < payload.length) {
    const lineEnd = payload.indexOf(10, start)
    const header = lineEnd < 0 ? null : recordHeader.exec(payload.toString('ascii', start, lineEnd))
    if (!header) failLedger()
    let metadata: z.infer<typeof metadataSchema>
    try { metadata = metadataSchema.parse(decoded(header[1]!)) } catch { failLedger() }
    const title = Buffer.from(`\n${eventHeading(metadata)}`)
    const bodyStart = lineEnd + 1 + title.length
    const bodyEnd = bodyStart + Number(header[2])
    if (!Number.isSafeInteger(bodyEnd) || bodyEnd + 2 > payload.length || !payload.subarray(lineEnd + 1, bodyStart).equals(title)) failLedger()
    const body = payload.toString('utf8', bodyStart, bodyEnd)
    const lines = body.split('\n')
    if (lines.some(line => !line.startsWith('    ')) || payload[bodyEnd] !== 10 || payload[bodyEnd + 1] !== 10) failLedger()
    const event = preparedEvent({ ...metadata, text: lines.map(line => line.slice(4)).join('\n') })
    if (!eventMarkdown(event).equals(payload.subarray(start, bodyEnd + 2))) failLedger()
    result.push(event)
    start = bodyEnd + 2
  }
  return result
}

function makeFrame(events: readonly MemoryEvent[]) {
  const payload = Buffer.concat(events.map(eventMarkdown))
  const hash = sha(payload)
  return {
    bytes: Buffer.concat([Buffer.from(`<!-- scoped-memory-batch:1 ${payload.length} ${hash} -->\n`), payload, commitMarker(hash)]),
    hash,
  }
}

function readBytes(fd: number, offset: number, length: number) {
  const bytes = Buffer.alloc(length)
  for (let read = 0; read < length;) {
    const count = readSync(fd, bytes, read, length - read, offset + read)
    if (count === 0) failLedger()
    read += count
  }
  return bytes
}

function readTail(fd: number, size: number, from: LedgerPosition) {
  const bytes = readBytes(fd, from.offset, size - from.offset)
  const events: MemoryEvent[] = []
  let end = 0
  let lastHash = from.lastHash
  while (end < bytes.length) {
    const lineEnd = bytes.indexOf(10, end)
    if (lineEnd < 0) break
    const header = batchHeader.exec(bytes.toString('ascii', end, lineEnd))
    if (!header) failLedger()
    const payloadEnd = lineEnd + 1 + Number(header[1])
    const frameEnd = payloadEnd + commitMarkerLength
    if (!Number.isSafeInteger(frameEnd)) failLedger()
    if (frameEnd > bytes.length) break
    const payload = bytes.subarray(lineEnd + 1, payloadEnd)
    const hash = header[2]!
    if (sha(payload) !== hash || !bytes.subarray(payloadEnd, frameEnd).equals(commitMarker(hash))) failLedger()
    for (const event of splitRecords(payload)) events.push(event)
    end = frameEnd
    lastHash = hash
  }
  return { events, offset: from.offset + end, lastHash }
}

function revision(event: MemoryEvent): Revision {
  return { version: event.version, status: event.status, digest: sha(eventMarkdown(event)), ...(event.status === 'active' ? { active: event } : {}) }
}

function applyRevision(revisions: Map<string, Revision>, event: MemoryEvent) {
  const next = revision(event)
  const previous = revisions.get(event.id)
  if (previous) {
    if (event.version < previous.version) return false
    if (event.version === previous.version) {
      if (next.digest === previous.digest || (previous.status === 'revoked' && next.status !== 'revoked')) return false
      throw new MemoryVersionConflict()
    }
    if (previous.status === 'revoked') throw new MemoryVersionConflict()
  }
  revisions.delete(event.id)
  revisions.set(event.id, next)
  return true
}

function latestActive(revisions: Map<string, Revision>) {
  return [...revisions.values()].flatMap(item => item.active ? [item.active] : [])
    .sort((a, b) => Date.parse(b.at) - Date.parse(a.at) || a.id.localeCompare(b.id, 'en'))
}

function writeCurrent(directory: string, state: LedgerState) {
  const latest: [string, number, MemoryEvent['status'], string][] = []
  for (const [id, item] of state.revisions) {
    latest.push([id, item.version, item.status, item.digest])
  }
  const body = Buffer.concat(latestActive(state.revisions).map(eventMarkdown))
  const checkpoint = encoded({ epoch: state.epoch, offset: state.offset, lastHash: state.lastHash, bodyHash: sha(body), revisions: latest })
  replaceDocument(directory, 'memory_current.md', Buffer.concat([
    Buffer.from(`${currentTitle}<!-- scoped-memory-checkpoint:1 ${checkpoint} -->\n\n`), body,
  ]))
}

function checkpoint(directory: string, fd: number, size: number, epoch: string): LedgerState | undefined {
  const current = readDocument(join(directory, 'memory_current.md'))
  if (!current) return
  try {
    const start = Buffer.byteLength(currentTitle)
    const lineEnd = current.indexOf(10, start)
    if (lineEnd < 0 || current[lineEnd + 1] !== 10 || current.toString('ascii', 0, start) !== currentTitle) return
    const header = checkpointHeader.exec(current.toString('ascii', start, lineEnd))
    if (!header) return
    const stored = checkpointSchema.parse(decoded(header[1]!))
    if (stored.epoch !== epoch || stored.offset > size || stored.offset < ledgerHeaderLength) return
    if (stored.lastHash) {
      if (stored.offset < ledgerHeaderLength + commitMarkerLength) return
      if (!readBytes(fd, stored.offset - commitMarkerLength, commitMarkerLength).equals(commitMarker(stored.lastHash))) return
    } else if (stored.offset !== ledgerHeaderLength || stored.revisions.length) return
    const body = current.subarray(lineEnd + 2)
    if (sha(body) !== stored.bodyHash) return
    const records = new Map(splitRecords(body).map(event => [event.id, event]))
    const revisions = new Map<string, Revision>()
    for (const [id, version, status, digest] of stored.revisions) {
      if (revisions.has(id)) return
      const active = records.get(id)
      if (status === 'active') {
        if (!active || active.version !== version || active.status !== 'active' || sha(eventMarkdown(active)) !== digest) return
        records.delete(id)
      }
      revisions.set(id, { version, status, digest, ...(status === 'active' ? { active } : {}) })
    }
    if (records.size) return
    return { epoch, offset: stored.offset, lastHash: stored.lastHash, revisions }
  } catch { return }
}

function openLedger(directory: string, create: boolean) {
  const path = join(directory, 'memory_log.md')
  if (!regular(path)) {
    if (!create) return
    replaceDocument(directory, 'memory_log.md', ledgerHeader(randomUUID()))
  }
  return checkedOpen(path, constants.O_RDWR)
}

function scanLedger(directory: string, fd: number, includeHistory: boolean) {
  const size = fstatSync(fd).size
  if (size < ledgerHeaderLength) failLedger()
  const header = readBytes(fd, 0, ledgerHeaderLength)
  const epoch = header.toString('ascii').slice(logTitle.length + '<!-- scoped-memory-ledger:1 '.length, -6)
  if (!z.uuid().safeParse(epoch).success || !header.equals(ledgerHeader(epoch))) failLedger()
  const cached = checkpoint(directory, fd, size, epoch)
  const start = (!includeHistory && cached) || { epoch, offset: ledgerHeaderLength, lastHash: null, revisions: new Map<string, Revision>() }
  const tail = readTail(fd, size, start)
  for (const event of tail.events) applyRevision(start.revisions, event)
  if (tail.offset !== size) {
    // A complete prefix survives an interrupted append. Discard only an uncommitted final frame.
    ftruncateSync(fd, tail.offset)
    fsyncSync(fd)
  }
  return { ...tail, state: { ...start, offset: tail.offset, lastHash: tail.lastHash }, dirty: cached?.offset !== tail.offset }
}

export function appendMemoryEvents(config: Storage, scope: MemoryScope, events: readonly MemoryEvent[], expectedVersions?: ReadonlyMap<string, number>) {
  const inputs = events.map(preparedEvent)
  if (!inputs.length && !expectedVersions?.size) return
  const directory = scopedDirectory(config, scope, true)!
  locked(directory, () => {
    const fd = openLedger(directory, true)!
    let closed = false
    try {
      const scan = scanLedger(directory, fd, inputs.some(event => event.status === 'revoked'))
      const { state } = scan
      for (const [id, expected] of expectedVersions ?? []) {
        if ((state.revisions.get(id)?.version ?? 0) !== expected) throw new MemoryVersionConflict()
      }
      const additions = inputs.filter(event => applyRevision(state.revisions, event))
      const revoked = new Set(additions.filter(event => event.status === 'revoked').map(event => event.id))
      if (revoked.size) {
        const retained = [...scan.events, ...additions].filter(event => !revoked.has(event.id) || event.status === 'revoked')
        const epoch = randomUUID()
        const header = ledgerHeader(epoch)
        const frame = makeFrame(retained)
        closeSync(fd)
        closed = true
        // Remove the old snapshot first so a crash after the log replacement cannot preserve forgotten text there.
        const current = join(directory, 'memory_current.md')
        if (regular(current)) {
          unlinkSync(current)
          syncDirectory(directory)
        }
        replaceDocument(directory, 'memory_log.md', Buffer.concat([header, frame.bytes]))
        writeCurrent(directory, { ...state, epoch, offset: header.length + frame.bytes.length, lastHash: frame.hash })
      } else {
        if (additions.length) {
          const frame = makeFrame(additions)
          writeAll(fd, frame.bytes, state.offset)
          fsyncSync(fd)
          state.offset += frame.bytes.length
          state.lastHash = frame.hash
        }
        if (additions.length || scan.dirty) writeCurrent(directory, state)
      }
    } finally { if (!closed) closeSync(fd) }
  })
}

function accessLedger(config: Storage, scope: MemoryScope, includeHistory: boolean) {
  const directory = scopedDirectory(config, scope, false)
  if (!directory) return
  return accessDirectory(directory, includeHistory)
}

function accessDirectory(directory: string, includeHistory: boolean) {
  return locked(directory, () => {
    const fd = openLedger(directory, false)
    if (fd === undefined) return
    try {
      const scan = scanLedger(directory, fd, includeHistory)
      if (scan.dirty) writeCurrent(directory, scan.state)
      return scan
    } finally { closeSync(fd) }
  })
}

/** Internal revision data. Apply scope and source authorization before returning or injecting any content. */
export function readMemoryEvents(config: Storage, scope: MemoryScope) { return accessLedger(config, scope, true)?.events ?? [] }

/** Latest active entries, from the checkpoint and any committed tail. Apply source authorization before use. */
export function readMemoryCurrent(config: Storage, scope: MemoryScope) {
  const scan = accessLedger(config, scope, false)
  return scan ? latestActive(scan.state.revisions) : []
}

/** Internal versions for incremental source reconciliation, including closed and forgotten entries. */
export function readMemoryVersions(config: Storage, scope: MemoryScope): ReadonlyMap<string, Pick<MemoryEvent, 'version' | 'status'>> {
  const versions = new Map<string, Pick<MemoryEvent, 'version' | 'status'>>()
  const scan = accessLedger(config, scope, false)
  if (scan) for (const [id, { version, status }] of scan.state.revisions) versions.set(id, { version, status })
  return versions
}

export function refreshMemoryCurrent(config: Storage, scope: MemoryScope) { accessLedger(config, scope, false) }

/** Enumerate only the private Markdown documents. Backup calls this under the service maintenance lock. */
export function listMemoryDocuments(config: Storage, repair = false) {
  const documents: { kind: MemoryScope['kind']; scopeHash: string; name: typeof memoryDocumentNames[number]; path: string }[] = []
  if (!requireDirectory(config.blobRoot)) return documents
  const root = join(realpathSync(config.blobRoot), scopedMemoryDirectoryName)
  if (!requireDirectory(root)) return documents
  for (const kind of memoryScopeKinds) {
    const category = join(root, kind)
    if (!requireDirectory(category)) continue
    for (const scopeHash of readdirSync(category).sort()) {
      if (!hashSchema.safeParse(scopeHash).success) continue
      const directory = join(category, scopeHash)
      if (!requireDirectory(directory)) continue
      if (repair && regular(join(directory, 'memory_log.md'))) accessDirectory(directory, true)
      for (const name of memoryDocumentNames) {
        const path = join(directory, name)
        if (regular(path)) documents.push({ kind, scopeHash, name, path })
      }
    }
  }
  return documents
}

/** Render after filtering source access by identity. Tombstones suppress every retained revision. */
export function renderMemoryEvents(events: readonly MemoryEvent[]) {
  const revisions = new Map<string, Revision>()
  const revoked = new Set(events.filter(event => event.status === 'revoked').map(event => event.id))
  for (const event of events) if (!revoked.has(event.id)) applyRevision(revisions, event)
  const current = latestActive(revisions)
  const log = events.filter(event => !revoked.has(event.id))
  const render = (event: MemoryEvent) => `${eventHeading(event)}${eventBody(event.text)}\n\n`
  return { current: currentTitle + current.map(render).join(''), log: logTitle + log.map(render).join('') }
}
