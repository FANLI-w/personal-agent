import { randomUUID } from 'node:crypto'
import { mkdtempSync, mkdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { routes } from '@research-agent-platform/contracts'
import { afterEach, expect, it } from 'vitest'
import { cookieToken, hash, provisionTestAccounts } from '../src/auth.js'
import { readConfig } from '../src/config.js'
import { migrate, openDatabase, seed } from '../src/database.js'
import { createServer } from '../src/server.js'

const cleanups: (() => unknown)[] = []
afterEach(async () => { for (const fn of cleanups.splice(0).reverse()) await fn() })
const password = 'synthetic-android-login'
const fcmToken = 'synthetic-fcm-registration'
const deviceCommands = {
  bind: routes.bindAndroidPushDevice.path,
  unbind: routes.unbindAndroidPushDevice.path,
} as const

async function setup() {
  const directory = mkdtempSync(join(tmpdir(), 'rap-android-device-'))
  cleanups.push(() => rmSync(directory, { recursive: true, force: true }))
  const config = readConfig({ NODE_ENV: 'test', DATABASE_PATH: join(directory, 'db.sqlite'),
    BLOB_ROOT: join(directory, 'blobs'), APP_ORIGIN: 'http://127.0.0.1:4317' })
  mkdirSync(config.blobRoot)
  const db = openDatabase(config.databasePath, true)
  cleanups.push(() => db.close())
  migrate(db)
  seed(db, 'test')
  await provisionTestAccounts(db, 'test', [
    { memberId: 'member_A', username: 'synthetic_A', password },
    { memberId: 'member_B', username: 'synthetic_B', password },
  ])
  const app = createServer(config)
  cleanups.push(() => app.close())

  async function login(username: string, previousCookie?: string) {
    const response = await app.inject({ method: 'POST', url: routes.login.path,
      headers: { origin: config.origin, ...(previousCookie ? { cookie: previousCookie } : {}) },
      payload: { username, password } })
    expect(response.statusCode).toBe(200)
    const cookieHeader = response.headers['set-cookie']
    const cookie = (Array.isArray(cookieHeader) ? cookieHeader[0] : cookieHeader)?.split(';')[0] ?? ''
    expect(cookie).toMatch(/^rap_session=[a-f0-9]{64}$/)
    const session = await app.inject({ method: 'GET', url: routes.session.path, headers: { cookie } })
    expect(session.statusCode).toBe(200)
    const { data } = routes.session.response.parse(session.json())
    return { cookie, csrf: data.csrfToken, memberId: data.member.id }
  }
  type Session = Awaited<ReturnType<typeof login>>
  function request(url: string, payload: Record<string, unknown>, session?: Session, headers: Record<string, string> = {}) {
    return app.inject({ method: 'POST', url, payload, headers: { origin: config.origin,
      ...(session ? { cookie: session.cookie, 'x-csrf-token': session.csrf } : {}), ...headers } })
  }
  const call = (command: keyof typeof deviceCommands, payload: Record<string, unknown>, session?: Session,
    headers?: Record<string, string>) => request(deviceCommands[command], payload, session, headers)
  async function bind(installationId: string, generation: number, session: Session, registrationToken = fcmToken, provider?: 'fcm' | 'jpush') {
    const response = await call('bind', { installationId, generation, registrationToken, ...(provider ? { provider } : {}) }, session)
    expect(response.statusCode, response.body).toBe(200)
    return routes.bindAndroidPushDevice.response.parse(response.json()).data.bindingId
  }
  const logout = (session: Session) => request(routes.logout.path, {}, session)
  const row = (installationId: string) => db.prepare('SELECT * FROM android_push_devices WHERE installation_id=?').get(hash(installationId))
  return { bind, call, db, login, logout, row }
}

it('binds only with same-origin session and CSRF, rejects spoofing, and returns only the opaque binding identifier', async () => {
  const api = await setup()
  const actor = await api.login('synthetic_A')
  const installationId = randomUUID()
  const input = { installationId, generation: 1, registrationToken: fcmToken }
  expect((await api.call('bind', input)).statusCode).toBe(401)
  expect((await api.call('bind', input, actor, { 'x-csrf-token': 'invalid' })).statusCode).toBe(403)
  expect((await api.call('bind', input, actor, { origin: 'https://other.invalid' })).statusCode).toBe(403)
  expect((await api.call('bind', { ...input, memberId: 'member_B' }, actor)).statusCode).toBe(400)
  expect((await api.call('bind', { ...input, provider: 'other' }, actor)).statusCode).toBe(400)
  expect((await api.call('bind', { ...input, generation: Number.MAX_SAFE_INTEGER + 1 }, actor)).statusCode).toBe(400)
  expect((await api.call('unbind', { installationId, generation: 2 })).statusCode).toBe(401)
  expect(api.row(installationId)).toBeUndefined()

  const bindingId = await api.bind(installationId, 1, actor)
  const retry = await api.call('bind', { ...input, provider: 'fcm' }, actor)
  expect(retry.statusCode).toBe(200)
  expect(retry.json()).toEqual({ data: { bindingId } })
  expect(api.row(installationId)).toMatchObject({ installation_id: hash(installationId), member_id: actor.memberId,
    provider: 'fcm', registration_token: fcmToken, binding_id: bindingId, session_hash: hash(cookieToken(actor.cookie)) })
  expect(api.db.prepare('SELECT * FROM idempotency_results').all()).toEqual([])
})

it('fences stale changes across accounts and never grants another installation ownership via its provider token', async () => {
  const api = await setup()
  const actorA = await api.login('synthetic_A')
  const actorB = await api.login('synthetic_B')
  const installationId = randomUUID()
  const otherInstallationId = randomUUID()
  const first = await api.bind(installationId, 1, actorA)
  const invalidTransfer = await api.call('bind', { installationId: otherInstallationId, generation: 1, registrationToken: fcmToken }, actorB)
  expect(invalidTransfer.statusCode).toBe(409)
  expect(invalidTransfer.json().error.code).toBe('VERSION_CONFLICT')
  expect(api.row(otherInstallationId)).toBeUndefined()

  const second = await api.bind(installationId, 3, actorB)
  expect(second).not.toEqual(first)
  expect((await api.call('bind', { installationId, generation: 2, registrationToken: 'stale-token' }, actorA)).statusCode).toBe(409)
  expect((await api.call('bind', { installationId, generation: 3, registrationToken: fcmToken }, actorA)).statusCode).toBe(409)
  expect((await api.call('unbind', { installationId, generation: 5 }, actorA)).statusCode).toBe(409)
  expect(api.row(installationId)).toMatchObject({ member_id: actorB.memberId, binding_id: second, generation: 3 })

  const newProvider = await api.bind(installationId, 4, actorB, fcmToken, 'jpush')
  expect(newProvider).not.toEqual(second)
  expect(await api.bind(installationId, 4, actorB, fcmToken, 'jpush')).toEqual(newProvider)
  expect((await api.call('bind', { installationId: otherInstallationId, generation: 1, provider: 'jpush', registrationToken: fcmToken }, actorA)).statusCode).toBe(409)
  await api.bind(otherInstallationId, 1, actorA, fcmToken, 'fcm')
  expect(api.row(installationId)).toMatchObject({ member_id: actorB.memberId, provider: 'jpush', binding_id: newProvider })
})

it('fences a delayed bind even if opt-out arrives first and keeps unbind retries stable', async () => {
  const api = await setup()
  const actor = await api.login('synthetic_A')
  const installationId = randomUUID()
  const unbind = { installationId, generation: 2 }
  expect((await api.call('unbind', unbind, actor)).json()).toEqual({ data: { unbound: true } })
  expect((await api.call('unbind', unbind, actor)).json()).toEqual({ data: { unbound: true } })
  expect((await api.call('bind', { installationId, generation: 1, registrationToken: fcmToken }, actor)).statusCode).toBe(409)
  expect((await api.call('bind', { installationId, generation: 2, registrationToken: fcmToken }, actor)).statusCode).toBe(409)
  await api.bind(installationId, 3, actor)
  expect((await api.call('unbind', { installationId, generation: 3 }, actor)).statusCode).toBe(409)
  expect((await api.call('unbind', { installationId, generation: 4 }, actor)).json()).toEqual({ data: { unbound: true } })
  expect(api.row(installationId)).toMatchObject({ generation: 4, registration_token: null, binding_id: null, session_hash: null })
})

it('preserves other sessions, carries a binding through same-account rotation, and clears only a revoked session', async () => {
  const api = await setup()
  const firstLogin = await api.login('synthetic_A')
  const otherLogin = await api.login('synthetic_A')
  const installationId = randomUUID()
  const otherInstallationId = randomUUID()
  const bindingId = await api.bind(installationId, 1, firstLogin)
  const independentBinding = await api.bind(otherInstallationId, 1, otherLogin, 'synthetic-independent-token')
  expect((await api.call('bind', { installationId, generation: 1, registrationToken: fcmToken }, otherLogin)).statusCode).toBe(409)
  api.db.prepare("UPDATE sessions SET expires_at='2000-01-01T00:00:00Z' WHERE token_hash=?").run(hash(cookieToken(firstLogin.cookie)))
  expect(api.row(installationId)).toMatchObject({ binding_id: bindingId })

  const renewed = await api.login('synthetic_A', firstLogin.cookie)
  expect(api.row(installationId)).toMatchObject({ binding_id: bindingId, session_hash: hash(cookieToken(renewed.cookie)) })
  expect(await api.bind(installationId, 1, renewed)).toEqual(bindingId)
  expect((await api.logout(firstLogin)).statusCode).toBe(401)
  expect(api.row(installationId)).toMatchObject({ binding_id: bindingId })
  const switched = await api.login('synthetic_B', renewed.cookie)
  expect(api.row(installationId)).toMatchObject({ generation: 1, registration_token: null, binding_id: null, session_hash: null })
  expect((await api.call('bind', { installationId, generation: 2, registrationToken: fcmToken }, renewed)).statusCode).toBe(401)
  const switchedBinding = await api.bind(installationId, 2, switched)
  expect(switchedBinding).not.toEqual(bindingId)
  expect((await api.logout(switched)).statusCode).toBe(200)
  expect(api.row(installationId)).toMatchObject({ generation: 2, registration_token: null, binding_id: null, session_hash: null })
  expect(api.row(otherInstallationId)).toMatchObject({ binding_id: independentBinding })
})
