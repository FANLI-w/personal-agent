import { expect, it } from 'vitest'
import { summarizeHtmlDelivery } from '../src/assistant-html-delivery.js'

it('confirms a different color from the submitted bytes instead of stating the requested or reported color', () => {
  const original = '<h1 style="color:black">冬季读书会</h1>'
  const revised = '<h1 style="color:#15803d">冬季读书会</h1>'
  expect(summarizeHtmlDelivery(original, revised, '冬季读书会的标题已经变成紫色。')).toBe('冬季读书会的标题已经改成深绿色了。')
})

it.each([
  '<style>h1 { color: purple } .event { color: green }</style><h1 class="event">读书会</h1>',
  '<style>h1 { color: purple !important; } </style><h1 style="color:green">读书会</h1>',
  '<style>@media (max-width: 600px) { h1 { color: purple } }</style><h1>读书会</h1>',
  '<link rel="stylesheet" href="external.css"><h1 style="color:purple">读书会</h1>',
])('only claims a style adjustment when the rendering cannot be inferred', revised => {
  expect(summarizeHtmlDelivery('<h1>读书会</h1>', revised, '标题已改成紫色。')).toContain('网页样式有调整')
  expect(summarizeHtmlDelivery('<h1>读书会</h1>', revised, '标题已改成紫色。')).not.toContain('紫色')
})

it('uses the execution note to prioritize a verified change and preserve uncertainty', () => {
  const original = '<h1>读书会</h1><p>原日期</p><a href="/old">详情</a>'
  const revised = '<h1>冬季读书会</h1><p>周五晚七点</p><a href="/new">详情</a>'
  expect(summarizeHtmlDelivery(original, revised, '更新了链接。\n交付状态：需要核对'))
    .toBe('网页链接已更新，页面主标题已改成「冬季读书会」。部分效果还需要核对。')
})

it('keeps unclear changes, old executions, and long notes conservative', () => {
  const original = '<h1>读书会</h1><script>const color = "black"</script>'
  const revised = original.replace('black', 'purple')
  expect(summarizeHtmlDelivery(original, revised, '标题改成紫色。'.repeat(60)))
    .toBe('网页修订稿已交回，具体改动还需要核对。')
})

it('recognizes an inserted section without calling displaced paragraph text a replacement', () => {
  const original = '<main><section><p>欢迎参加</p></section></main>'
  const revised = original.replace('<main>', '<main><section><p>周五晚七点</p></section>')
  expect(summarizeHtmlDelivery(original, revised, '')).toBe('网页内容结构有调整。')
})
