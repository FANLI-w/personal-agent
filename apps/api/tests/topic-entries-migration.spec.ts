import { DatabaseSync } from 'node:sqlite'
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

const migration = (name: string) => readFileSync(new URL(`../migrations/${name}`, import.meta.url), 'utf8')

describe('assistant topic entries migration', () => {
  it('backfills four sections and preserves legacy notes in the original body', () => {
    const db = new DatabaseSync(':memory:')
    // The fixture has no parent rows; only the 041 and 054 statements matter here.
    db.exec('PRAGMA foreign_keys=OFF')
    db.exec(migration('041-assistant-topics.sql'))
    const body = {
      context: '第三轮校对，缺失值方案已定',
      decisions: [
        { text: '缺失值用多重插补，不用均值填充', status: 'confirmed' },
        { text: '第一版用均值填充', status: 'superseded' },
      ],
      openQuestions: ['随机种子是否需要固定'],
      next: ['补跑 A17 的多重插补结果'],
      constraints: ['数据表不离开课题组'],
      notes: [{ kind: 'observation', text: '笔记保留在旧正文', status: 'confirmed', importance: 'high', sourceRefs: ['msg_test'] }],
    }
    db.prepare('INSERT INTO assistant_topics VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)')
      .run('topic_test', 'member_A', 'agent_A', 'A17 数据表校对', 'final', '校对缺失值', JSON.stringify(body),
        'active', 'curator', 7, '2026-12-01T00:00:00Z', '2026-12-01T00:00:00Z', '2026-12-01T00:00:00Z')
    db.exec(migration('054-assistant-topic-entries.sql'))
    const rows = db.prepare('SELECT section,text,status,resolution,position FROM assistant_topic_entries ORDER BY section,position')
      .all().map(row => ({ ...row }))
    expect(rows).toEqual([
      { section: 'constraint', text: '数据表不离开课题组', status: 'active', resolution: null, position: 0 },
      { section: 'decision', text: '缺失值用多重插补，不用均值填充', status: 'active', resolution: null, position: 0 },
      { section: 'decision', text: '第一版用均值填充', status: 'resolved', resolution: 'superseded', position: 1 },
      { section: 'next', text: '补跑 A17 的多重插补结果', status: 'active', resolution: null, position: 0 },
      { section: 'open_question', text: '随机种子是否需要固定', status: 'active', resolution: null, position: 0 },
    ])
    expect({ ...db.prepare('SELECT context,body_json FROM assistant_topics').get() }).toEqual({
      context: body.context, body_json: JSON.stringify(body),
    })
    db.close()
  })
})
