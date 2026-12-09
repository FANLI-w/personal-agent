import { describe, expect, it } from 'vitest'
import { topicSlices, type TopicEntryRow } from '../src/topic-store.js'

const row = (section: TopicEntryRow['section'], text: string, position: number, status: TopicEntryRow['status'] = 'active'): TopicEntryRow =>
  ({ section, text, status, resolution: status === 'active' ? null : 'obsolete', position })

describe('topic slices', () => {
  it('keeps the injection caps, drops inactive rows and orders by position', () => {
    const entries: TopicEntryRow[] = [
      ...Array.from({ length: 5 }, (_, index) => row('decision', `结论 ${index}`, index)),
      row('decision', '已退役', 9, 'resolved'),
      ...Array.from({ length: 5 }, (_, index) => row('constraint', `约束 ${index}`, index)),
      ...Array.from({ length: 6 }, (_, index) => row('next', `步骤 ${index}`, index)),
      ...Array.from({ length: 4 }, (_, index) => row('open_question', `问题 ${index}`, index)),
    ]
    expect(topicSlices(entries)).toEqual({
      decisions: ['结论 2', '结论 3', '结论 4'],
      constraints: ['约束 2', '约束 3', '约束 4'],
      next: ['步骤 0', '步骤 1', '步骤 2', '步骤 3', '步骤 4'],
      openQuestions: ['问题 0', '问题 1', '问题 2'],
    })
    expect(topicSlices([row('next', 'b', 1), row('next', 'a', 0)]).next).toEqual(['a', 'b'])
  })
})
