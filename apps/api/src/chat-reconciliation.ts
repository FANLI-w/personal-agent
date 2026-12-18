import { AgentTurn } from '@research-agent-platform/contracts'
import type { DatabaseSync } from 'node:sqlite'
import { legacyTurnDocument } from './agent-creation.js'
import { instant } from './ai.js'
import { ChatService } from './chat.js'
import type { Config } from './config.js'
import { ApiError } from './errors.js'
import { serviceFor } from './execution-worker.js'

export function chatServiceForTurn(db: DatabaseSync, owner: string, config: Config, turnId: string) {
  const context = db.prepare('SELECT lab_id FROM chat_turn_lab_contexts WHERE turn_id=?').get(turnId)
  return new ChatService(serviceFor(db, owner, config, context ? String(context.lab_id) : undefined).c, config)
}

// API mutations, claims, lease heartbeats and commits use the same sweep. A
// queued turn or a running turn from a lost worker has no timer of its own.
// Reconcile all active turns so their revocation/expiry is still observed.
export function reconcileChat(db: DatabaseSync, config: Config) {
  for (const row of db.prepare("SELECT * FROM chat_turns WHERE status IN ('queued','running')").all()) {
    const turn = AgentTurn.parse(JSON.parse(String(row.document)))
    let failure: AgentTurn['failure'] = null
    try {
      const s = chatServiceForTurn(db, String(row.owner_id), config, String(row.id))
      const { group } = db.isTransaction && row.id === turn.id ? s.checkTurnInputRow(row) : s.checkTurnInput(turn.id)
      if (s.joinedAgent(group, turn.agentContactId).availability.status !== 'available') failure = 'MODEL_UNAVAILABLE'
    } catch (error) {
      failure = error instanceof ApiError && error.code === 'VERSION_CONFLICT' ? 'INPUT_CHANGED' : 'AUTHORITY_CHANGED'
    }
    if (!failure && row.status === 'running' && Number(row.lease_until) <= Date.now()) failure = 'LEASE_EXPIRED_USAGE_UNCERTAIN'
    if (failure) {
      turn.status = failure === 'MODEL_UNAVAILABLE' ? 'unavailable' : failure === 'LEASE_EXPIRED_USAGE_UNCERTAIN' ? 'interrupted' : 'cancelled'
      turn.failure = failure; turn.version++; turn.updatedAt = instant()
      db.prepare('UPDATE chat_turns SET status=?,document=?,fence=fence+1,lease_owner=NULL,lease_until=NULL WHERE id=?').run(turn.status, JSON.stringify(legacyTurnDocument(turn)), turn.id)
      db.prepare("UPDATE chat_turns SET request_json=json_set(request_json,'$.pageContext.evidence',json('[]')) WHERE id=? AND json_type(request_json,'$.pageContext.evidence')='array'").run(turn.id)
    }
  }
}
