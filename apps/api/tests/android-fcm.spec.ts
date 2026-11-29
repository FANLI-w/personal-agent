import { generateKeyPairSync, verify } from 'node:crypto'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { AndroidFcm } from '../src/android-fcm.js'
import type { AndroidAssistantPush } from '../src/android-push-provider.js'

const now = Date.parse('2026-11-12T09:00:00Z')
const oauthURL = 'https://oauth2.googleapis.com/token'
const receipt = { name: 'projects/synthetic-push-project/messages/synthetic' }
const hint: AndroidAssistantPush = {
  type: 'deepchat.assistant.push.v1', conversationId: 'conversation_test', messageId: 'message_test', bindingId: 'binding_test',
}
const cleanup: (() => void)[] = []
afterEach(() => { for (const remove of cleanup.splice(0).reverse()) remove() })

function credentials() {
  const dir = mkdtempSync(join(tmpdir(), 'rap-fcm-'))
  cleanup.push(() => rmSync(dir, { recursive: true, force: true }))
  const path = join(dir, 'service-account.json')
  const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 })
  writeFileSync(path, JSON.stringify({
    type: 'service_account',
    project_id: 'synthetic-push-project',
    client_email: 'push@synthetic-push-project.iam.gserviceaccount.com',
    private_key: privateKey.export({ type: 'pkcs8', format: 'pem' }),
    token_uri: 'https://injected.invalid/token',
  }), { mode: 0o600 })
  return { path, publicKey }
}

describe('FCM v1 transport with a synthetic HTTPS endpoint adapter', () => {
  it('signs and caches scoped Google authorization and sends a pointer-only Android payload', async () => {
    const { path, publicKey } = credentials()
    const http = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(Response.json({ access_token: 'fake-bearer', expires_in: 3600, token_type: 'Bearer' }))
      .mockResolvedValueOnce(Response.json(receipt))
      .mockResolvedValueOnce(Response.json(receipt))
    const fcm = new AndroidFcm(path, http, () => now)
    const send = await fcm.authorize()
    expect(await send('native-test-token', hint, 600)).toEqual({ outcome: 'accepted' })
    expect(await (await fcm.authorize())('native-test-token', hint, 420)).toEqual({ outcome: 'accepted' })
    expect(http.mock.calls.map(([url]) => url)).toEqual([
      oauthURL,
      'https://fcm.googleapis.com/v1/projects/synthetic-push-project/messages:send',
      'https://fcm.googleapis.com/v1/projects/synthetic-push-project/messages:send',
    ])
    const init = http.mock.calls[0]![1]!
    expect(init).toMatchObject({ method: 'POST', redirect: 'error' })
    const form = init.body as URLSearchParams
    expect(form.get('grant_type')).toBe('urn:ietf:params:oauth:grant-type:jwt-bearer')
    const [head, body, signature] = form.get('assertion')!.split('.') as [string, string, string]
    expect(JSON.parse(Buffer.from(body, 'base64url').toString())).toEqual({
      iss: 'push@synthetic-push-project.iam.gserviceaccount.com',
      scope: 'https://www.googleapis.com/auth/firebase.messaging',
      aud: oauthURL, iat: now / 1000, exp: now / 1000 + 3600,
    })
    expect(verify('RSA-SHA256', Buffer.from(`${head}.${body}`), publicKey, Buffer.from(signature, 'base64url'))).toBe(true)
    const submitted = http.mock.calls[1]![1]!
    expect(submitted.headers).toMatchObject({ authorization: 'Bearer fake-bearer' })
    expect(JSON.parse(String(submitted.body))).toEqual({
      message: { token: 'native-test-token', data: hint, android: { priority: 'HIGH', ttl: '600s', collapse_key: 'assistant' } },
    })
  })

  it('respects retry-after, refreshes a rejected bearer, and only invalidates explicit UNREGISTERED', async () => {
    const { path } = credentials()
    const oauth = () => Response.json({ access_token: 'fake-bearer', expires_in: 3600, token_type: 'Bearer' })
    const http = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(oauth())
      .mockResolvedValueOnce(Response.json({}, { status: 429, headers: { 'retry-after': '150' } }))
      .mockResolvedValueOnce(Response.json({}, { status: 401 }))
      .mockResolvedValueOnce(oauth())
      .mockResolvedValueOnce(Response.json({ error: { status: 'NOT_FOUND' } }, { status: 404 }))
      .mockResolvedValueOnce(Response.json({ error: { details: [
        { '@type': 'type.googleapis.com/google.firebase.fcm.v1.FcmError', errorCode: 'UNREGISTERED' },
      ] } }, { status: 404 }))
    const fcm = new AndroidFcm(path, http, () => now)
    const trySend = async () => (await fcm.authorize())('native-test-token', hint, 100)
    expect(await trySend()).toEqual({ outcome: 'retry', retryAfterMs: 150_000 })
    expect(await trySend()).toMatchObject({ outcome: 'retry' })
    expect(await trySend()).toEqual({ outcome: 'failed' })
    expect(await trySend()).toEqual({ outcome: 'unregistered' })
    expect(http.mock.calls.filter(([url]) => url === oauthURL)).toHaveLength(2)
  })
})
