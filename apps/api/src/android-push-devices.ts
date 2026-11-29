import { randomUUID } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'
import type { RequestFor } from '@research-agent-platform/contracts'
import { hash } from './auth.js'
import { fail } from './errors.js'

type Installation = {
  member_id: string
  generation: number
  provider: 'fcm' | 'jpush'
  registration_token: string | null
  binding_id: string | null
  session_hash: string | null
}

function currentInstallation(db: DatabaseSync, installationKey: string) {
  return db.prepare(`SELECT member_id, generation, provider, registration_token, binding_id, session_hash
    FROM android_push_devices WHERE installation_id=?`).get(installationKey) as Installation | undefined
}

// The server authorizes and runs each device mutation inside a write transaction.
export function registerAndroidPushDevice(db: DatabaseSync, memberId: string, sessionHash: string, input: RequestFor<'bindAndroidPushDevice'>['body']) {
  const installationKey = hash(input.installationId.toLowerCase())
  const provider = input.provider ?? 'fcm'
  const current = currentInstallation(db, installationKey)
  if (current && input.generation <= current.generation) {
    if (input.generation === current.generation && current.member_id === memberId && current.session_hash === sessionHash &&
        current.provider === provider && current.registration_token === input.registrationToken && current.binding_id) {
      return { data: { bindingId: current.binding_id } }
    }
    fail('VERSION_CONFLICT')
  }
  // Possessing a provider token cannot displace another installation.
  const duplicate = db.prepare('SELECT 1 FROM android_push_devices WHERE provider=? AND registration_token=? AND installation_id<>?')
    .get(provider, input.registrationToken, installationKey)
  if (duplicate) fail('VERSION_CONFLICT')

  const bindingId = randomUUID()
  const now = new Date().toISOString()
  db.prepare(`INSERT INTO android_push_devices
    (installation_id, member_id, provider, registration_token, binding_id, session_hash, generation, bound_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(installation_id) DO UPDATE SET member_id=excluded.member_id,
    provider=excluded.provider, registration_token=excluded.registration_token, binding_id=excluded.binding_id,
    session_hash=excluded.session_hash, generation=excluded.generation,
    bound_at=excluded.bound_at, updated_at=excluded.updated_at`)
    .run(installationKey, memberId, provider, input.registrationToken, bindingId, sessionHash, input.generation, now, now)
  return { data: { bindingId } }
}

export function unregisterAndroidPushDevice(db: DatabaseSync, memberId: string, input: RequestFor<'unbindAndroidPushDevice'>['body']) {
  const installationKey = hash(input.installationId.toLowerCase())
  const current = currentInstallation(db, installationKey)
  if (current && (current.member_id !== memberId || input.generation < current.generation ||
      (input.generation === current.generation && current.binding_id))) fail('VERSION_CONFLICT')

  if (!current || input.generation > current.generation) {
    const now = new Date().toISOString()
    db.prepare(`INSERT INTO android_push_devices (installation_id, member_id, generation, bound_at, updated_at)
      VALUES (?, ?, ?, ?, ?) ON CONFLICT(installation_id) DO UPDATE SET registration_token=NULL,
      binding_id=NULL, session_hash=NULL, generation=excluded.generation, updated_at=excluded.updated_at`)
      .run(installationKey, memberId, input.generation, now, now)
  }
  return { data: { unbound: true as const } }
}
