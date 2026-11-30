import { randomUUID } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'
import type { LiteratureRecommendationItem, WorkbenchLiteratureRecommendationFeed } from '@research-agent-platform/contracts'
import { arxivSearchTerms, searchArxiv, type ArxivSearch } from './arxiv-recommendations.js'
import { arxivDirections, arxivTranslation, needsArxivTranslation } from './arxiv-search-translation.js'
import { parseLiteratureBatch, readWorkbenchLiterature, resolveLiteratureDirections } from './assistant-literature.js'
import { hash, type Actor } from './auth.js'
import type { Config } from './config.js'
import { transaction } from './database.js'
import { fail } from './errors.js'
import { callHarness, type ModelCall } from './execution-worker.js'
import { personalModelKey, personalModelRuntime } from './personal-models.js'

const command = 'refreshWorkbenchLiteratureRecommendations'
const searchTimeout = 25_000
const retryInterval = 10_000
const maxActiveRefreshes = 8
type Providers = { search?: ArxivSearch; model?: ModelCall }

export async function refreshWorkbenchLiterature(db: DatabaseSync, config: Config, key: string, authorize: () => Actor,
  requestSignal: AbortSignal, { search = searchArxiv, model = callHarness }: Providers = {},
): Promise<{ data: WorkbenchLiteratureRecommendationFeed }> {
  const settings = (actor: Actor) => {
    const directions = resolveLiteratureDirections(db, actor)
    const teamSelection = directions.source === 'team'
      ? db.prepare('SELECT version FROM member_lab_contexts WHERE member_id=?').get(actor.id)?.version : null
    const labels = directions.directions.filter(needsArxivTranslation)
    const runtime = labels.length ? personalModelRuntime(db, actor, config) : undefined
    return { ...directions, teamSelection, labels, runtime }
  }
  const job = transaction(db, () => {
    const actor = authorize()
    if (requestSignal.aborted) fail('INVALID_STATE')
    const context = settings(actor)
    if (!context.scopeKey || db.prepare('SELECT 1 FROM idempotency_results WHERE actor_id=? AND command=? AND resource_id=? AND key=?')
      .get(actor.id, command, '*', key)) return { data: readWorkbenchLiterature(db, actor) }
    const now = Date.now()
    const active = db.prepare('SELECT lease_until,retry_at FROM workbench_literature_refreshes WHERE owner_id=?').get(actor.id)
    if (active && Math.max(Number(active.lease_until), Number(active.retry_at)) > now) fail('RATE_LIMITED')
    if (Number(db.prepare('SELECT count(*) AS n FROM workbench_literature_refreshes WHERE lease_until>?').get(now)?.n) >= maxActiveRefreshes)
      fail('RATE_LIMITED')
    const lease = randomUUID()
    db.prepare(`INSERT INTO workbench_literature_refreshes(owner_id,scope_key,lease_id,lease_until,retry_at) VALUES (?,?,?,?,?)
      ON CONFLICT(owner_id) DO UPDATE SET lease_id=excluded.lease_id,lease_until=excluded.lease_until,retry_at=excluded.retry_at,
        failure_at=CASE WHEN scope_key=excluded.scope_key THEN failure_at END,
        failure_reason=CASE WHEN scope_key=excluded.scope_key THEN failure_reason END,scope_key=excluded.scope_key`)
      .run(actor.id, context.scopeKey, lease, now + searchTimeout + 5000, now + retryInterval)
    return { actor, context, lease }
  })
  if ('data' in job) return { data: job.data! }

  const { actor, context, lease } = job
  const stillCurrent = (current: Actor) => {
    if (current.id !== actor.id) fail('FORBIDDEN')
    const fresh = settings(current)
    const active = db.prepare('SELECT lease_id,lease_until FROM workbench_literature_refreshes WHERE owner_id=?').get(actor.id)
    return active?.lease_id === lease && Number(active.lease_until) > Date.now() && fresh.scopeKey === context.scopeKey &&
      fresh.teamSelection === context.teamSelection && fresh.runtime?.fingerprint === context.runtime?.fingerprint &&
      fresh.runtime?.enabled === context.runtime?.enabled
  }
  const checkCurrent = () => { if (!stillCurrent(authorize())) fail('VERSION_CONFLICT') }
  const signal = AbortSignal.any([requestSignal, AbortSignal.timeout(searchTimeout)])
  let items: LiteratureRecommendationItem[] | undefined
  let reason: NonNullable<WorkbenchLiteratureRecommendationFeed['reason']> = 'model_unavailable'
  try {
    try {
      checkCurrent()
      const translation = context.runtime && arxivTranslation(context.labels, context.runtime, { maxTokens: 4096, timeoutMs: 12_000 },
        () => personalModelKey(db, actor, config))
      const directions = await arxivDirections(context.directions, translation, model, signal)
      reason = 'search_unavailable'
      if (!directions.some(label => arxivSearchTerms(label).length)) throw new Error('No searchable directions')
      signal.throwIfAborted()
      checkCurrent()
      const result = await search(directions, { recent: true, signal, db, authorize: checkCurrent })
      signal.throwIfAborted()
      items = parseLiteratureBatch(result)
    } catch { /* Provider errors preserve the last successful feed. Authorization is checked again before writeback. */ }

    return transaction(db, () => {
      const current = authorize()
      if (requestSignal.aborted) fail('INVALID_STATE')
      if (!stillCurrent(current)) return { data: readWorkbenchLiterature(db, current) }
      const now = new Date().toISOString()
      if (items) {
        db.prepare(`INSERT INTO workbench_literature_batches VALUES (?,?,?,?,?) ON CONFLICT(owner_id,scope_key)
          DO UPDATE SET id=excluded.id,items=excluded.items,created_at=excluded.created_at`)
          .run(actor.id, context.scopeKey, `workbench_${lease}`, JSON.stringify(items), now)
        db.prepare('UPDATE workbench_literature_refreshes SET failure_at=NULL,failure_reason=NULL WHERE owner_id=?').run(actor.id)
        // Store the operation receipt. A replay reads the current projection,
        // including any authorization changes and message retractions.
        db.prepare('INSERT INTO idempotency_results VALUES (?,?,?,?,?,?,?,?)')
          .run(actor.id, command, '*', key, hash('{}'), '{}', 200, now)
      } else {
        db.prepare('UPDATE workbench_literature_refreshes SET failure_at=?,failure_reason=? WHERE owner_id=?').run(now, reason, actor.id)
      }
      return { data: readWorkbenchLiterature(db, current) }
    })
  } finally {
    db.prepare('UPDATE workbench_literature_refreshes SET lease_until=0 WHERE owner_id=? AND lease_id=?').run(actor.id, lease)
  }
}
