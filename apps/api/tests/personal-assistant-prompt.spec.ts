import { describe, expect, it } from 'vitest'
import { PLATFORM_WORK_RULE } from '@research-agent-platform/contracts'
import { ownerAssistantSystem } from '../src/personal-assistant-prompt.js'

describe('personal assistant prompt assembly', () => {
  it('puts the projected workspace rules before the plain-text owner contract', () => {
    const rules = PLATFORM_WORK_RULE.content + '\n[个人] 合成个人规则'
    const system = ownerAssistantSystem(rules)
    expect(system.startsWith(rules + '\n\nPersonal assistant contract')).toBe(true)
    expect(system.split(PLATFORM_WORK_RULE.content)).toHaveLength(2)
    expect(system.indexOf('Owner mode')).toBeGreaterThan(system.indexOf('Personal assistant contract'))
    expect(system).toContain('Use plain text')
    expect(system).not.toContain('# Personal assistant contract')
    expect(system).not.toContain('"kind":"delegate"')
  })
})