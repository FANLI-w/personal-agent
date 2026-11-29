import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { AndroidJPush } from '../src/android-jpush.js'

const appKey = 'SyntheticAppKey'
const masterSecret = 'synthetic-master-secret'
const registrationId = 'synthetic-registration-id'
const data = {
  type: 'deepchat.assistant.push.v1' as const,
  conversationId: 'private-conversation-id',
  messageId: 'private-message-id',
  bindingId: 'private-binding-id',
}
const tempDirs: string[] = []
afterEach(() => {
  for (const dir of tempDirs.splice(0)) rmSync(dir, { recursive: true, force: true })
})

function credentialsFile(contents = JSON.stringify({ appKey, masterSecret })) {
  const dir = mkdtempSync(join(tmpdir(), 'rap-jpush-'))
  tempDirs.push(dir)
  const file = join(dir, 'credentials.json')
  writeFileSync(file, contents, { mode: 0o600 })
  return file
}

describe('Android JPush adapter with synthetic HTTPS', () => {
  it('sends one native Android notification, keeping chat identifiers in tap extras and message text out', async () => {
    const request = vi.fn<typeof fetch>().mockResolvedValueOnce(Response.json({ msg_id: '12345' }))
    const provider = new AndroidJPush(credentialsFile(), request)
    const send = await provider.authorize()
    expect(request).not.toHaveBeenCalled()
    const payload = { ...data, text: 'synthetic secret chat content' }
    expect(await send(registrationId, payload, 7200)).toEqual({ outcome: 'accepted' })
    expect(request).toHaveBeenCalledTimes(1)
    const [url, options] = request.mock.calls[0]!
    expect(url).toBe('https://api.jpush.cn/v3/push')
    expect(options).toMatchObject({
      method: 'POST', redirect: 'error', signal: expect.any(AbortSignal),
      headers: {
        authorization: `Basic ${Buffer.from(`${appKey}:${masterSecret}`).toString('base64')}`,
        'content-type': 'application/json',
      },
    })
    expect(JSON.parse(String(options?.body))).toEqual({
      platform: ['android'],
      audience: { registration_id: [registrationId] },
      notification: { android: {
        title: 'DeepChat',
        alert: '有新消息，打开应用查看。',
        intent: { url: 'intent:#Intent;action=com.acceptcat.mobile.ASSISTANT_PUSH;component=com.acceptcat.mobile/com.acceptcat.mobile.MainActivity;end' },
        extras: data,
      } },
      options: { time_to_live: 7200 },
    })
  })

  it.each([
    [400, 1011, 'unregistered'],
    [400, 1003, 'failed'],
    [400, 1016, 'failed'],
    [401, 1004, 'failed'],
    [403, 2004, 'failed'],
  ] as const)('maps HTTP %i with JPush code %i to %s', async (status, code, outcome) => {
    const request = vi.fn<typeof fetch>().mockResolvedValueOnce(Response.json({ error: { code } }, { status }))
    const send = await new AndroidJPush(credentialsFile(), request).authorize()
    expect(await send(registrationId, data, 360)).toEqual({ outcome })
  })

  it.each([[400, 1012], [429, 2002], [503, 1030]] as const)('retries HTTP %i with JPush code %i and honors Retry-After', async (status, code) => {
    const response = Response.json({ error: { code } }, { status, headers: { 'retry-after': '90' } })
    const request = vi.fn<typeof fetch>().mockResolvedValueOnce(response)
    const send = await new AndroidJPush(credentialsFile(), request).authorize()
    expect(await send(registrationId, data, 360)).toEqual({ outcome: 'retry', retryAfterMs: 90_000 })
  })

  it('handles an ambiguous transport response or a lost connection with bounded worker retry', async () => {
    const request = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(Response.json({ message: 'no push receipt' }))
      .mockRejectedValueOnce(new Error('synthetic connection lost'))
    const send = await new AndroidJPush(credentialsFile(), request).authorize()
    expect(await send(registrationId, data, 360)).toMatchObject({ outcome: 'retry' })
    expect(await send(registrationId, data, 360)).toEqual({ outcome: 'retry' })
  })

  it('rejects a malformed private credential file without making a request or exposing its contents', async () => {
    const request = vi.fn<typeof fetch>()
    const provider = new AndroidJPush(credentialsFile(JSON.stringify({ masterSecret })), request)
    await expect(provider.authorize()).rejects.toThrow(/^ANDROID_JPUSH_PRIVATE_CREDENTIALS_REQUIRED$/)
    expect(request).not.toHaveBeenCalled()
  })
})
