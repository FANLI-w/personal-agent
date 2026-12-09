#!/usr/bin/env node
/**
 * 话题正文与条目的一次性核对：只读，不写库。
 *
 * 迁移 054 之后，正文同时存在于 body_json 与 assistant_topic_entries。
 * 这个脚本按注入时的切片规则各算一遍，逐话题比较，差异为零才说明切换读源安全。
 *
 * 用法：
 *   node scripts/check-topic-entries.mjs                 # 默认读 .runtime/platform.sqlite
 *   node scripts/check-topic-entries.mjs --db <path>     # 指定已迁移的库
 *   node scripts/check-topic-entries.mjs --json          # 机器可读输出
 *   node scripts/check-topic-entries.mjs --demo          # 用合成数据演示
 */
import { DatabaseSync } from 'node:sqlite'
import { fileURLToPath } from 'node:url'
import { dirname, resolve } from 'node:path'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const argv = process.argv.slice(2)
const flag = name => argv.includes(`--${name}`)
const value = name => {
  const index = argv.indexOf(`--${name}`)
  return index >= 0 ? argv[index + 1] : undefined
}

function demoDatabase() {
  const db = new DatabaseSync(':memory:')
  db.exec(`
    CREATE TABLE assistant_topics (id TEXT PRIMARY KEY, title TEXT NOT NULL, summary TEXT NOT NULL, body_json TEXT NOT NULL, context TEXT NOT NULL, state TEXT NOT NULL, version INTEGER NOT NULL, last_active_at TEXT NOT NULL) STRICT;
    CREATE TABLE assistant_topic_entries (topic_id TEXT NOT NULL, section TEXT NOT NULL, text TEXT NOT NULL, status TEXT NOT NULL, position INTEGER NOT NULL) STRICT;
  `)
  const body = {
    context: '第三轮校对',
    decisions: [{ text: '用多重插补', status: 'confirmed' }, { text: '第一版用均值', status: 'superseded' }],
    openQuestions: ['随机种子'], next: ['补跑结果', '核对'], constraints: ['数据不出组'],
  }
  db.prepare('INSERT INTO assistant_topics VALUES (?,?,?,?,?,?,?,?)').run('topic_demo', 'A17 校对', '校对缺失值', JSON.stringify(body), '第三轮校对', 'active', 3, '2026-12-01T00:00:00Z')
  db.prepare("INSERT INTO assistant_topic_entries VALUES ('topic_demo','decision','用多重插补','active',0),('topic_demo','decision','第一版用均值','resolved',1),('topic_demo','open_question','随机种子','active',0),('topic_demo','next','补跑结果','active',0),('topic_demo','next','核对','active',1),('topic_demo','constraint','数据不出组','active',0)").run()
  return db
}

const dbPath = flag('demo') ? ':memory:' : resolve(root, value('db') ?? '.runtime/platform.sqlite')
const db = flag('demo') ? demoDatabase() : new DatabaseSync(dbPath, { readOnly: true })

const tables = db.prepare("SELECT name FROM sqlite_master WHERE type='table'").all().map(row => String(row.name))
if (!flag('demo')) {
  const missing = ['assistant_topics', 'assistant_topic_entries'].filter(name => !tables.includes(name))
  if (missing.length) {
    console.error(`该库缺少这些表，无法核对：${missing.join('、')}`)
    console.error('请先执行迁移 054，或用 --db 指向已迁移的库；--demo 可查看合成数据。')
    process.exit(1)
  }
}

const topics = db.prepare('SELECT id,title,body_json,context FROM assistant_topics ORDER BY id').all()
const entries = db.prepare('SELECT topic_id,section,text,status,position FROM assistant_topic_entries ORDER BY topic_id,section,position').all()

const byTopic = new Map()
for (const entry of entries) {
  const list = byTopic.get(String(entry.topic_id)) ?? []
  list.push(entry)
  byTopic.set(String(entry.topic_id), list)
}
const topicIds = new Set(topics.map(topic => String(topic.id)))
const orphanEntries = entries.filter(entry => !topicIds.has(String(entry.topic_id))).length

const oldSlices = body => ({
  decisions: (body.decisions ?? []).filter(decision => decision.status === 'confirmed').slice(-3).map(decision => String(decision.text)),
  constraints: (body.constraints ?? []).slice(-3).map(String),
  next: (body.next ?? []).slice(0, 5).map(String),
  openQuestions: (body.openQuestions ?? []).slice(0, 3).map(String),
})
const newSlices = rows => {
  const active = section => rows.filter(row => row.section === section && row.status === 'active').sort((left, right) => Number(left.position) - Number(right.position))
  return {
    decisions: active('decision').slice(-3).map(row => String(row.text)),
    constraints: active('constraint').slice(-3).map(row => String(row.text)),
    next: active('next').slice(0, 5).map(row => String(row.text)),
    openQuestions: active('open_question').slice(0, 3).map(row => String(row.text)),
  }
}

const differences = []
let missingEntries = 0
for (const topic of topics) {
  const id = String(topic.id)
  const rows = byTopic.get(id) ?? []
  let body
  try { body = JSON.parse(String(topic.body_json)) } catch {
    differences.push({ id, field: 'body_json', old: 'valid JSON', new: 'unparsable' })
    continue
  }
  const expected = oldSlices(body)
  const actual = newSlices(rows)
  const hasBody = Object.values(expected).some(list => list.length > 0)
  if (hasBody && rows.length === 0) missingEntries += 1
  for (const field of ['decisions', 'constraints', 'next', 'openQuestions']) {
    if (JSON.stringify(expected[field]) !== JSON.stringify(actual[field])) differences.push({ id, title: String(topic.title), field, old: expected[field], new: actual[field] })
  }
  if (String(topic.context) !== String(body.context ?? '')) differences.push({ id, title: String(topic.title), field: 'context', old: String(body.context ?? ''), new: String(topic.context) })
}

const report = {
  database: flag('demo') ? '（合成内存库）' : dbPath,
  topics: topics.length,
  entries: entries.length,
  missingEntries,
  orphanEntries,
  differences,
}
if (flag('json')) {
  console.log(JSON.stringify(report, null, 2))
} else {
  console.log(`数据库：${report.database}`)
  console.log(`话题 ${report.topics}，条目 ${report.entries}，有正文但无条目 ${report.missingEntries}，孤立条目 ${report.orphanEntries}`)
  if (!differences.length) console.log('切片与 context 一致：差异 0')
  for (const diff of differences) {
    console.log(`\n话题 ${diff.id}${diff.title ? `（${diff.title}）` : ''}：${diff.field}`)
    console.log(`  旧：${JSON.stringify(diff.old)}`)
    console.log(`  新：${JSON.stringify(diff.new)}`)
  }
}
db.close()
process.exit(differences.length || missingEntries || orphanEntries ? 1 : 0)
