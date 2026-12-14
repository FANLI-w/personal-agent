import { createHmac, randomUUID } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'
import type { RequestFor, ResponseFor } from '@research-agent-platform/contracts'
import type { Actor } from './auth.js'
import { hash, signingKey } from './auth.js'
import { fail } from './errors.js'
import {hasLabMembership,teamLabId} from './lab-access.js'

export function isLabManager(db: DatabaseSync, actor: Actor) {
 return hasLabMembership(db,actor.id,teamLabId(actor))&&!!db.prepare('SELECT 1 FROM lab_managers WHERE lab_id=? AND member_id=?').get(teamLabId(actor),actor.id)
}

function requireManager(db: DatabaseSync, actor: Actor, labId: string) {
 if (teamLabId(actor) !== labId) fail('NOT_FOUND')
 if (!isLabManager(db,actor)) fail('FORBIDDEN')
}

function inviteModel(row: Record<string, unknown>) {
 return {
  id:String(row.id), labId:String(row.lab_id), expiresAt:String(row.expires_at),
  maxUses:Number(row.max_uses), usedCount:Number(row.used_count), createdAt:String(row.created_at),
  revokedAt:row.revoked_at === null ? null : String(row.revoked_at),
  createdBy:row.created_by === null ? null : String(row.created_by),
 }
}

export function managerInvites(db: DatabaseSync, actor: Actor, input: RequestFor<'managerInvites'>): ResponseFor<'managerInvites'> {
 requireManager(db,actor,input.params.id)
 const rows=db.prepare('SELECT * FROM registration_invites WHERE lab_id=? ORDER BY created_at DESC,id DESC LIMIT 51').all(teamLabId(actor))
 return {data:{invites:rows.slice(0,50).map(inviteModel),truncated:rows.length>50}}
}

export function createManagerInvite(db: DatabaseSync, actor: Actor, input: RequestFor<'createManagerInvite'>): ResponseFor<'createManagerInvite'> {
 const labId=input.params.id
 requireManager(db,actor,labId)
 const key=input.headers['Idempotency-Key']!, {expiresAt,maxUses}=input.body
 const secret=signingKey(db)
 const requestHash=createHmac('sha256',secret).update(JSON.stringify({actorId:actor.id,labId,expiresAt,maxUses})).digest('hex')
 const codeScope=`${labId}:${actor.id}:${key}`
 // Hex keeps the full digest and avoids Markdown emphasis markers in copied codes.
 const code='RAP-'+createHmac('sha256',secret).update(`manager-invite:v2:${codeScope}`).digest('hex')
 const prior=db.prepare('SELECT * FROM registration_invites WHERE request_key=?').get(key)
 if (prior) {
  if (prior.lab_id!==labId || prior.created_by!==actor.id || prior.request_hash!==requestHash) fail('IDEMPOTENCY_CONFLICT')
  if (prior.code_hash===hash(code)) return {data:{invite:inviteModel(prior),code}}
  const legacyCode='RAP-'+createHmac('sha256',secret).update(`manager-invite:v1:${codeScope}`).digest('base64url')
  if (prior.code_hash!==hash(legacyCode)) fail('INVITE_UNAVAILABLE')
  return {data:{invite:inviteModel(prior),code:legacyCode}}
 }
 const expiry=Date.parse(expiresAt), now=Date.now()
 if (expiry<=now || expiry>now+30*86400000) fail('VALIDATION_ERROR')
 const id=randomUUID(),createdAt=new Date(now).toISOString()
 db.prepare('INSERT INTO registration_invites(id,lab_id,code_hash,expires_at,max_uses,created_at,created_by,request_key,request_hash) VALUES (?,?,?,?,?,?,?,?,?)').run(id,labId,hash(code),new Date(expiry).toISOString(),maxUses,createdAt,actor.id,key,requestHash)
 const row=db.prepare('SELECT * FROM registration_invites WHERE id=?').get(id)!
 return {data:{invite:inviteModel(row),code}}
}

export function revokeManagerInvite(db: DatabaseSync, actor: Actor, input: RequestFor<'revokeManagerInvite'>): ResponseFor<'revokeManagerInvite'> {
 requireManager(db,actor,input.params.id)
 const row=db.prepare('SELECT id FROM registration_invites WHERE id=? AND lab_id=?').get(input.params.inviteId,teamLabId(actor))
 if (!row) fail('NOT_FOUND')
 db.prepare('UPDATE registration_invites SET revoked_at=?,revoked_by=? WHERE id=? AND lab_id=? AND revoked_at IS NULL').run(new Date().toISOString(),actor.id,input.params.inviteId,teamLabId(actor))
 return {data:inviteModel(db.prepare('SELECT * FROM registration_invites WHERE id=?').get(input.params.inviteId)!)}
}
