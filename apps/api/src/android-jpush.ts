import { lstatSync, readFileSync } from 'node:fs'
import { z } from 'zod'
import { pushRetryAfter, type AndroidPushProvider, type AndroidPushSend } from './android-push-provider.js'

const pushUrl = 'https://api.jpush.cn/v3/push'
const clickIntent = 'intent:#Intent;action=com.acceptcat.mobile.ASSISTANT_PUSH;component=com.acceptcat.mobile/com.acceptcat.mobile.MainActivity;end'
const credentials = z.strictObject({
  appKey: z.string().regex(/^[a-zA-Z0-9]{1,256}$/),
  masterSecret: z.string().regex(/^[!-~]{1,256}$/),
})
const receipt = z.object({ msg_id: z.string().min(1) })
const pushError = z.object({ error: z.object({ code: z.number().int() }) })

export class AndroidJPush implements AndroidPushProvider {
  constructor(readonly file: string, readonly request: typeof fetch = fetch, readonly clock = Date.now) {}

  async authorize(): Promise<AndroidPushSend> {
    const authorization = this.authorization()
    return async (registrationId, { type, conversationId, messageId, bindingId }, ttlSeconds) => {
      try {
        const response = await this.request(pushUrl, {
          method: 'POST',
          headers: { authorization, 'content-type': 'application/json' },
          redirect: 'error',
          signal: AbortSignal.timeout(10_000),
          body: JSON.stringify({
            platform: ['android'],
            audience: { registration_id: [registrationId] },
            notification: { android: {
              title: 'DeepChat',
              alert: '有新消息，打开应用查看。',
              intent: { url: clickIntent },
              extras: { type, conversationId, messageId, bindingId },
            } },
            options: { time_to_live: ttlSeconds },
          }),
        })
        const retry = () => ({ outcome: 'retry' as const, retryAfterMs: pushRetryAfter(response.headers.get('retry-after'), this.clock()) })
        if (response.status === 408 || response.status === 429 || response.status >= 500) {
          await response.body?.cancel()
          return retry()
        }
        const body: unknown = await response.json().catch(() => null)
        if (response.ok) return receipt.safeParse(body).success ? { outcome: 'accepted' } : retry()
        if (response.status === 400) {
          const error = pushError.safeParse(body)
          // This request targets exactly one AppKey-scoped Registration ID.
          if (error.data?.error.code === 1011) return { outcome: 'unregistered' }
          if (error.data?.error.code === 1012) return retry()
        }
        return { outcome: 'failed' }
      } catch {
        // A lost response can follow acceptance; canonical chat stays deduplicated.
        return { outcome: 'retry' }
      }
    }
  }

  private authorization() {
    try {
      const stat = lstatSync(this.file)
      if (stat.isFile() && stat.size <= 16_384 && (process.platform === 'win32' || (stat.mode & 0o077) === 0)) {
        const { appKey, masterSecret } = credentials.parse(JSON.parse(readFileSync(this.file, 'utf8')))
        return `Basic ${Buffer.from(`${appKey}:${masterSecret}`, 'utf8').toString('base64')}`
      }
    } catch {
      // Parsing and filesystem errors can include secret values or paths.
    }
    throw new Error('ANDROID_JPUSH_PRIVATE_CREDENTIALS_REQUIRED')
  }
}
