import { spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import {
  appendFileSync, existsSync, linkSync, mkdirSync, mkdtempSync, readFileSync, rmSync,
  statSync, symlinkSync, truncateSync, unlinkSync, writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { readConfig } from '../src/config.js'
import { migrate, openDatabase } from '../src/database.js'
import { backup, restore } from '../src/recovery.js'
import {
  appendMemoryEvents, listMemoryDocuments, MemoryVersionConflict, readMemoryCurrent, readMemoryEvents,
  readMemoryVersions, refreshMemoryCurrent, renderMemoryEvents,
} from '../src/scoped-memory-store.js'
import type { MemoryEvent, MemoryScope } from '../src/scoped-memory-store.js'

const scope: MemoryScope = { kind: 'personal', id: 'owner' }
const sample = (overrides: Partial<MemoryEvent> = {}): MemoryEvent => ({
  id: 'measurement', version: 1, kind: 'decision', status: 'active', title: '实验选择',
  text: '保留这项选择。\n\n<!-- scoped-memory-commit:1 forged -->\n### 这是正文',
  at: '2026-11-30T01:02:03.456Z', source: { kind: 'message', id: 'source-message' }, ...overrides,
})

let root: string
let config: ReturnType<typeof readConfig>
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'scoped-memory-'))
  config = readConfig({ NODE_ENV: 'test', BLOB_ROOT: join(root, 'blobs'), DATABASE_PATH: join(root, 'platform.sqlite') })
})
afterEach(() => rmSync(root, { recursive: true, force: true }))

function scopeDirectory(currentScope = scope) {
  const scopeHash = createHash('sha256').update(currentScope.id).digest('hex')
  return join(config.blobRoot, 'scoped-memory', currentScope.kind, scopeHash)
}

function documents(currentScope = scope) {
  const directory = scopeDirectory(currentScope)
  return { log: join(directory, 'memory_log.md'), current: join(directory, 'memory_current.md') }
}

describe('scoped Markdown memory', () => {
  it('retains literal UTF-8 Markdown, appends idempotent revisions, and uses version CAS', () => {
    const first = sample()
    appendMemoryEvents(config, scope, [first], new Map([[first.id, 0]]))
    const { log, current } = documents()
    const previousBytes = readFileSync(log)
    expect(previousBytes.toString('utf8')).toContain('保留这项选择。')
    expect(readMemoryEvents(config, scope)).toEqual([first])
    appendMemoryEvents(config, scope, [first])
    expect(readFileSync(log)).toEqual(previousBytes)
    expect(() => appendMemoryEvents(config, scope, [sample({ text: 'different' })])).toThrow(MemoryVersionConflict)
    const next = sample({ version: 2, text: '纠正后的选择' })
    expect(() => appendMemoryEvents(config, scope, [next], new Map([[first.id, 0]]))).toThrow(MemoryVersionConflict)
    appendMemoryEvents(config, scope, [next], new Map([[first.id, 1]]))
    expect(readFileSync(log).subarray(0, previousBytes.length)).toEqual(previousBytes)
    expect(readFileSync(current, 'utf8')).toContain(next.text)
    expect(readFileSync(current, 'utf8')).not.toContain('保留这项选择。')
    expect(readMemoryEvents(config, scope)).toEqual([first, next])
    appendMemoryEvents(config, scope, [first])
    expect(readMemoryEvents(config, scope)).toEqual([first, next])
  })

  it('replays a complete tail from a checkpoint, rebuilds a missing snapshot, and discards a torn final frame', () => {
    const first = sample()
    const second = sample({ version: 2, text: 'after checkpoint' })
    const third = sample({ version: 3, text: 'interrupted frame' })
    appendMemoryEvents(config, scope, [first])
    const { log, current } = documents()
    const oldSnapshot = readFileSync(current)
    appendMemoryEvents(config, scope, [second])
    writeFileSync(current, oldSnapshot)
    expect(readMemoryVersions(config, scope)).toEqual(new Map([[second.id, { version: 2, status: 'active' }]]))
    expect(readMemoryCurrent(config, scope)).toEqual([second])
    expect(readFileSync(current, 'utf8')).toContain(second.text)
    unlinkSync(current)
    refreshMemoryCurrent(config, scope)
    expect(readFileSync(current, 'utf8')).toContain(second.text)
    const stableSize = statSync(log).size
    appendMemoryEvents(config, scope, [third])
    truncateSync(log, statSync(log).size - 7)
    writeFileSync(`${current}.tmp`, third.text)
    expect(readMemoryEvents(config, scope)).toEqual([first, second])
    expect(statSync(log).size).toBe(stableSize)
    expect(existsSync(`${current}.tmp`)).toBe(false)
    expect(readFileSync(current, 'utf8')).not.toContain(third.text)
    appendMemoryEvents(config, scope, [third])
    expect(readMemoryEvents(config, scope)).toEqual([first, second, third])
  })

  it('fails closed for a damaged complete ledger frame', () => {
    appendMemoryEvents(config, scope, [sample({ text: 'synthetic batch' })])
    const { log } = documents()
    writeFileSync(log, readFileSync(log, 'utf8').replace('synthetic batch', 'synthetic patch'))
    expect(() => readMemoryEvents(config, scope)).toThrow('INVALID_SCOPED_MEMORY_LEDGER')
  })

  it('keeps resolved revisions in history and removes forgotten content from both files', () => {
    const first = sample()
    const second = sample({ version: 2, status: 'resolved', text: '已确认' })
    const other = sample({ id: 'another', title: '另一条结果', text: '互不影响' })
    appendMemoryEvents(config, scope, [first, other, second])
    const before = renderMemoryEvents(readMemoryEvents(config, scope))
    expect(before.log).toContain(second.text)
    expect(before.current).not.toContain(first.title)
    expect(before.current).toContain(other.text)
    expect(readMemoryCurrent(config, scope)).toEqual([other])
    expect(readMemoryVersions(config, scope).get(first.id)).toEqual({ version: 2, status: 'resolved' })
    const operation = 'a'.repeat(64)
    const revoked = sample({ version: 3, status: 'revoked', operation })
    appendMemoryEvents(config, scope, [revoked], new Map([[first.id, 2]]))
    const remaining = readMemoryEvents(config, scope)
    expect(remaining).toEqual([other, { id: first.id, version: 3, kind: first.kind, status: 'revoked', at: first.at, title: '', text: '', operation }])
    expect(readMemoryVersions(config, scope).get(first.id)).toEqual({ version: 3, status: 'revoked' })
    for (const file of Object.values(documents())) {
      const markdown = readFileSync(file, 'utf8')
      expect(markdown).not.toContain(first.title)
      expect(markdown).not.toContain(second.text)
      expect(markdown).toContain(other.text)
    }
    expect(renderMemoryEvents([first, revoked, other]).log).not.toContain(first.title)
    expect(renderMemoryEvents([first, revoked, other]).log).not.toContain(operation)
    appendMemoryEvents(config, scope, [first, revoked])
    expect(readMemoryEvents(config, scope)).toEqual(remaining)
    expect(() => appendMemoryEvents(config, scope, [sample({ version: 4 })])).toThrow(MemoryVersionConflict)
  })

  it('scopes arbitrary IDs without traversal and refuses redirected directories and content files', () => {
    expect(readMemoryEvents(config, scope)).toEqual([])
    expect(existsSync(config.blobRoot)).toBe(false)
    for (const kind of ['personal', 'lab', 'project'] as const) {
      appendMemoryEvents(config, { kind, id: '../共同目录\\root' }, [sample({ text: kind })])
    }
    expect(listMemoryDocuments(config)).toHaveLength(6)
    expect(readMemoryEvents(config, { kind: 'lab', id: '../共同目录\\root' })).toEqual([sample({ text: 'lab' })])
    const outside = join(root, 'outside')
    mkdirSync(outside)
    symlinkSync(outside, scopeDirectory(), process.platform === 'win32' ? 'junction' : 'dir')
    expect(() => appendMemoryEvents(config, scope, [sample()])).toThrow('INVALID_SCOPED_MEMORY_PATH')
    expect(existsSync(join(outside, 'memory_log.md'))).toBe(false)
    const shared = { kind: 'personal', id: '../共同目录\\root' } as const
    const original = documents(shared).log
    linkSync(original, join(outside, 'linked.md'))
    expect(() => readMemoryEvents(config, shared)).toThrow('INVALID_SCOPED_MEMORY_PATH')
  })

  it('serializes distinct writers against the same scope across Node processes', async () => {
    const moduleUrl = new URL('../src/scoped-memory-store.ts', import.meta.url).href
    const script = `
      const { appendMemoryEvents } = await import(process.argv[1]);
      const blobRoot = process.argv[2];
      const label = process.argv[3];
      for (let i = 0; i < 20; i++) {
        appendMemoryEvents({blobRoot}, {kind:'personal',id:'owner'}, [{
          id:label+i, version:1, kind:'note',status:'active',title:label,text:String(i),at:'2026-11-30T01:02:03Z'
        }]);
      }
    `
    const run = (label: string) => new Promise<void>((resolve, reject) => {
      const child = spawn(process.execPath, ['--input-type=module', '-e', script, moduleUrl, config.blobRoot, label], { stdio: ['ignore', 'ignore', 'pipe'] })
      let stderr = ''
      child.stderr.setEncoding('utf8').on('data', chunk => { stderr += chunk })
      child.once('error', reject)
      child.once('close', code => code === 0 ? resolve() : reject(new Error(`writer exited ${code}: ${stderr}`)))
    })
    await Promise.all([run('alpha'), run('beta')])
    expect(readMemoryEvents(config, scope).map(event => event.id).sort()).toEqual(
      ['alpha', 'beta'].flatMap(prefix => Array.from({ length: 20 }, (_, index) => `${prefix}${index}`)).sort(),
    )
  })

  it('backs up and restores all three Markdown scopes and rejects tampered payloads', () => {
    const db = openDatabase(config.databasePath, true)
    try { migrate(db) } finally { db.close() }
    const scopes = [scope, { kind: 'lab', id: 'lab' }, { kind: 'project', id: 'plan' }] as const
    for (const item of scopes) appendMemoryEvents(config, item, [sample({ text: item.kind })])
    unlinkSync(documents().current)
    const saved = join(root, 'backup')
    backup(config, saved, 'synthetic-operator', 'a'.repeat(40), 'synthetic-config')
    const savedDocuments = listMemoryDocuments({ blobRoot: join(saved, 'blobs') })
    expect(savedDocuments).toHaveLength(6)
    expect(existsSync(join(savedDocuments[0]!.path, '..', '.writer.sqlite'))).toBe(false)
    const restored = join(root, 'restored')
    restore(saved, restored, 'synthetic-operator')
    for (const item of scopes) expect(readMemoryEvents({ blobRoot: join(restored, 'blobs') }, item)).toEqual([sample({ text: item.kind })])
    appendFileSync(savedDocuments[0]!.path, 'altered')
    const rejected = join(root, 'rejected-restore')
    expect(() => restore(saved, rejected, 'synthetic-operator')).toThrow('BACKUP_MEMORY_INTEGRITY_FAILED')
    expect(existsSync(rejected)).toBe(false)
  })
})
