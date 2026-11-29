export type AndroidPushProviderName = 'fcm' | 'jpush'

export type AndroidAssistantPush = {
  type: 'deepchat.assistant.push.v1'
  conversationId: string
  messageId: string
  bindingId: string
}

export type AndroidPushResult = { outcome: 'accepted' | 'unregistered' | 'failed' } |
  { outcome: 'retry'; retryAfterMs?: number }

export type AndroidPushSend = (token: string, data: AndroidAssistantPush, ttlSeconds: number) => Promise<AndroidPushResult>
export type AndroidPushProvider = { authorize(): Promise<AndroidPushSend> }

export function pushRetryAfter(value: string | null, now: number) {
  if (!value) return
  const delay = /^\d+$/.test(value) ? Number(value) * 1000 : Date.parse(value) - now
  if (Number.isFinite(delay)) return Math.max(0, delay)
}
