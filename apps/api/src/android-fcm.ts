import { sign } from 'node:crypto'
import { lstatSync, readFileSync } from 'node:fs'
import { z } from 'zod'
import { pushRetryAfter } from './android-push-provider.js'
import type { AndroidPushProvider, AndroidPushSend } from './android-push-provider.js'

const oauthURL = 'https://oauth2.googleapis.com/token'
const scope = 'https://www.googleapis.com/auth/firebase.messaging'
const credentials = z.object({
  type: z.literal('service_account'),
  project_id: z.string().regex(/^[a-z][a-z0-9-]{4,28}[a-z0-9]$/),
  client_email: z.email(),
  private_key: z.string().startsWith('-----BEGIN PRIVATE KEY-----'),
})
const oauthToken = z.object({
  access_token: z.string().min(1),
  expires_in: z.number().int().positive(),
  token_type: z.string().refine(value => value.toLowerCase() === 'bearer'),
})
const messageReceipt = z.object({ name: z.string().min(1) })
const messageError = z.object({
  error: z.object({ details: z.array(z.object({
    '@type': z.string(), errorCode: z.string().optional(),
  })).optional() }),
})

/** Uses FCM's service account OAuth flow and native Android registration token. */
export class AndroidFcm implements AndroidPushProvider {
  private cached?: { accessToken: string; projectId: string; until: number }

  constructor(readonly file: string, readonly request: typeof fetch = fetch, readonly clock = Date.now) {}

  async authorize(): Promise<AndroidPushSend> {
    const key = this.cached && this.cached.until > this.clock() ? this.cached : await this.accessToken()
    return async (token, data, ttlSeconds) => {
      try {
        const response = await this.request(`https://fcm.googleapis.com/v1/projects/${key.projectId}/messages:send`, {
          method: 'POST',
          headers: { authorization: `Bearer ${key.accessToken}`, 'content-type': 'application/json' },
          redirect: 'error',
          signal: AbortSignal.timeout(10_000),
          body: JSON.stringify({ message: {
            token, data, android: { priority: 'HIGH', ttl: `${ttlSeconds}s`, collapse_key: 'assistant' },
          } }),
        })
        if (response.status === 401 && this.cached === key) this.cached = undefined
        if ([401, 408, 429].includes(response.status) || response.status >= 500) {
          await response.body?.cancel()
          return { outcome: 'retry', retryAfterMs: pushRetryAfter(response.headers.get('retry-after'), this.clock()) }
        }
        const body: unknown = await response.json()
        if (response.ok) return { outcome: messageReceipt.safeParse(body).success ? 'accepted' : 'retry' }
        const error = messageError.safeParse(body)
        if (error.success && error.data.error.details?.some(detail =>
          detail['@type'] === 'type.googleapis.com/google.firebase.fcm.v1.FcmError' && detail.errorCode === 'UNREGISTERED')) {
          return { outcome: 'unregistered' }
        }
        return { outcome: 'failed' }
      } catch {
        // A dropped response can follow acceptance. The client deduplicates by messageId.
        return { outcome: 'retry' }
      }
    }
  }

  private async accessToken() {
    const stat = lstatSync(this.file)
    if (!stat.isFile() || stat.size > 16_384 || (process.platform !== 'win32' && (stat.mode & 0o077) !== 0)) {
      throw new Error('ANDROID_FCM_PRIVATE_FILE_REQUIRED')
    }
    const key = credentials.parse(JSON.parse(readFileSync(this.file, 'utf8')))
    const at = this.clock()
    const encode = (value: object) => Buffer.from(JSON.stringify(value)).toString('base64url')
    const unsigned = `${encode({ alg: 'RS256', typ: 'JWT' })}.${encode({
      iss: key.client_email, scope, aud: oauthURL, iat: Math.floor(at / 1000), exp: Math.floor(at / 1000) + 3600,
    })}`
    const assertion = `${unsigned}.${sign('RSA-SHA256', Buffer.from(unsigned), key.private_key).toString('base64url')}`
    const response = await this.request(oauthURL, {
      method: 'POST',
      redirect: 'error',
      signal: AbortSignal.timeout(10_000),
      body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion }),
    })
    if (!response.ok) {
      await response.body?.cancel()
      throw new Error('ANDROID_FCM_AUTH_UNAVAILABLE')
    }
    const token = oauthToken.parse(await response.json())
    return this.cached = { accessToken: token.access_token, projectId: key.project_id, until: at + token.expires_in * 1000 - 60_000 }
  }
}
