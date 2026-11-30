import { randomBytes } from 'node:crypto'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { routes } from '@research-agent-platform/contracts'
import { afterEach, expect, it } from 'vitest'
import { hash } from '../src/auth.js'
import { readConfig } from '../src/config.js'
import { migrate, openDatabase, seed } from '../src/database.js'
import { createServer } from '../src/server.js'

const cleanup: Array<() => void | Promise<void>> = []
afterEach(async () => {
  for (const dispose of cleanup.splice(0).reverse()) await dispose()
})

function setup() {
  const dir = mkdtempSync(join(tmpdir(), 'rap-scoped-memory-http-'))
  cleanup.push(() => rmSync(dir, { recursive: true, force: true }))
  const config = readConfig({ NODE_ENV: 'test', DATABASE_PATH: join(dir, 'platform.sqlite'), BLOB_ROOT: join(dir, 'blobs') })
  const db = openDatabase(config.databasePath, true)
  cleanup.push(() => db.close())
  migrate(db)
  seed(db, 'test')
  const at = new Date().toISOString()
  const expiresAt = new Date(Date.now() + 3600000).toISOString()
  const accounts = Object.fromEntries(['A', 'B'].map((id) => {
    const member = `member_${id}`
    const token = randomBytes(32).toString('hex')
    const csrf = randomBytes(32).toString('hex')
    db.prepare('INSERT INTO auth_accounts VALUES (?,?,?,0)').run(member, `synthetic_${id}`, 'unused_test_password')
    db.prepare('INSERT INTO sessions VALUES (?,?,?,?,?,NULL)').run(hash(token), member, hash(csrf), at, expiresAt)
    return [id, { cookie: `rap_session=${token}`, 'x-csrf-token': csrf, origin: config.origin }]
  }))
  db.prepare('INSERT INTO lab_managers VALUES (?,?,?,NULL)').run('lab_synthetic', 'member_A', at)
  const app = createServer(config)
  cleanup.push(() => app.close())
  return { app, accounts, db }
}

const personal = routes.personalScopedMemory.path
const lab = routes.labScopedMemory.path.replace('{labId}', 'lab_synthetic')
const missingTask = routes.projectScopedMemory.path.replace('{taskId}', 'synthetic_missing')
const body = { title: '合成对照方案', text: '合成数据：先固定对照组。', kind: 'decision', status: 'active' } as const

it('requires the session and same-origin CSRF, rejects unexpected task/file inputs, and returns no-store', async () => {
  const { app, accounts } = setup()
  for (const url of [personal, lab, missingTask]) {
    const response = await app.inject(url)
    expect(response.statusCode).toBe(401)
    expect(response.headers['cache-control']).toBe('no-store')
  }
  const put = { method: 'PUT', url: personal, payload: body } as const
  const headers = { ...accounts.A, 'idempotency-key': 'synthetic_memory_csrf' }
  expect((await app.inject({ ...put, headers: { ...headers, 'x-csrf-token': '' } })).statusCode).toBe(403)
  expect((await app.inject({ ...put, headers: { ...headers, origin: 'https://synthetic.invalid' } })).statusCode).toBe(403)
  expect((await app.inject({ ...put, headers, payload: { ...body, path: '../memory_log.md' } })).statusCode).toBe(400)
  expect((await app.inject({ ...put, headers, payload: { ...body, expectedVersion: 1 } })).statusCode).toBe(400)
  expect((await app.inject({ method: 'GET', url: `${personal}?member=member_B`, headers })).statusCode).toBe(400)
  expect((await app.inject({ method: 'GET', url: missingTask, headers })).statusCode).toBe(404)

  const written = await app.inject({ ...put, headers })
  expect(written.statusCode, written.body).toBe(200)
  expect(written.headers['cache-control']).toBe('no-store')
  expect(written.headers['x-acceptcat-scoped-memory']).toBe('files-v1')
  const { data } = routes.savePersonalScopedMemory.response.parse(written.json())
  expect(data.current).toContain(body.text)
  expect(data.log).toContain(body.text)
  const other = await app.inject({ method: 'GET', url: personal, headers: accounts.B })
  expect(other.statusCode, other.body).toBe(200)
  expect(other.body).not.toContain(body.title)
}, 20000)

it('rechecks writer authority on replay and revokes versioned entries without returning prior text', async () => {
  const { app, accounts, db } = setup()
  const headers = { ...accounts.A, 'idempotency-key': 'synthetic_memory_lab' }
  const response = await app.inject({ method: 'PUT', url: lab, headers, payload: body })
  expect(response.statusCode, response.body).toBe(200)
  const entry = routes.saveLabScopedMemory.response.parse(response.json()).data.entries[0]!
  expect(db.prepare("SELECT response_json FROM idempotency_results WHERE command='saveScopedMemory'").get()?.response_json).toBe('{}')
  expect((await app.inject({ method: 'PUT', url: lab, headers, payload: body })).statusCode).toBe(200)
  expect((await app.inject({ method: 'PUT', url: lab, headers, payload: { ...body, text: 'Changed' } })).statusCode).toBe(409)
  const reader = await app.inject({ method: 'GET', url: lab, headers: accounts.B })
  expect(reader.statusCode, reader.body).toBe(200)
  expect(routes.labScopedMemory.response.parse(reader.json()).data).toMatchObject({ canWrite: false, entries: [{ editable: false }] })

  db.prepare("DELETE FROM lab_managers WHERE member_id='member_A'").run()
  expect((await app.inject({ method: 'PUT', url: lab, headers, payload: body })).statusCode).toBe(403)
  db.prepare('INSERT INTO lab_managers VALUES (?,?,?,NULL)').run('lab_synthetic', 'member_A', new Date().toISOString())
  const remove = { method: 'PUT', url: lab, headers: { ...headers, 'idempotency-key': 'synthetic_memory_remove' } } as const
  const revocation = { ...body, status: 'revoked', id: entry.id, expectedVersion: entry.version }
  expect((await app.inject({ ...remove, payload: { ...revocation, expectedVersion: entry.version + 1 } })).statusCode).toBe(409)
  const removed = await app.inject({ ...remove, payload: revocation })
  expect(removed.statusCode, removed.body).toBe(200)
  expect(removed.body).not.toContain(body.text)
  expect(removed.body).not.toContain(body.title)
  const replay = await app.inject({ method: 'PUT', url: lab, headers, payload: body })
  expect(replay.statusCode, replay.body).toBe(200)
  expect(replay.body).not.toContain(body.title)
}, 20000)
