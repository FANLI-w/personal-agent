import { describe, expect, it } from 'vitest'
import { planTopicPatch } from '../src/topic-patch.js'
import type { StoredEntry } from '../src/topic-store.js'

const entry = (id: string, section: StoredEntry['section'], text: string, position: number, status: StoredEntry['status'] = 'active', resolution: StoredEntry['resolution'] = null): StoredEntry =>
  ({ id, section, text, status, resolution, position, source_kind: null, source_id: null })

const entries = [
  entry('e1', 'decision', '用多重插补', 0),
  entry('e2', 'decision', '旧方案', 1, 'resolved', 'superseded'),
  entry('e6', 'decision', '另一个结论', 2),
  entry('e3', 'next', '补跑', 0),
  entry('e4', 'constraint', '不出组', 0),
  entry('e5', 'open_question', '种子', 0),
]

describe('topic verb patch', () => {
  it('retires by short id, replaces text, adds with a source and updates context', () => {
    const planned = planTopicPatch(entries, {
      context: '第四轮',
      add: [{ section: 'decision', text: '固定随机种子', sourceMessageId: 'msg_1' }],
      replace: [{ id: 'n1', text: '补跑并核对' }],
      retire: [{ id: 'c1', resolution: 'obsolete' }],
    })
    expect(planned.context).toBe('第四轮')
    const rows = planned.entries.map(row => ({ text: row.text, status: row.status, resolution: row.resolution, position: row.position, source: row.source_id }))
    expect(rows).toContainEqual({ text: '不出组', status: 'resolved', resolution: 'obsolete', position: 0, source: null })
    expect(rows).toContainEqual({ text: '补跑并核对', status: 'active', resolution: null, position: 0, source: null })
    expect(rows).toContainEqual({ text: '固定随机种子', status: 'active', resolution: null, position: 3, source: 'msg_1' })
    expect(rows).toContainEqual({ text: '旧方案', status: 'resolved', resolution: 'superseded', position: 1, source: null })
  })

  it('rejects unknown ids, wrong-section retirement and duplicate replacement', () => {
    expect(() => planTopicPatch(entries, { retire: [{ id: 'd9', resolution: 'superseded' }] })).toThrow('VALIDATION_ERROR')
    expect(() => planTopicPatch(entries, { retire: [{ id: 'd1', resolution: 'obsolete' }] })).toThrow('VALIDATION_ERROR')
    expect(() => planTopicPatch(entries, { replace: [{ id: 'd1', text: '另一个结论' }] })).toThrow('VALIDATION_ERROR')
  })

  it('treats a repeated add as a no-op', () => {
    const planned = planTopicPatch(entries, { add: [{ section: 'decision', text: '用多重插补' }] })
    expect(planned.entries).toHaveLength(entries.length)
  })
})
