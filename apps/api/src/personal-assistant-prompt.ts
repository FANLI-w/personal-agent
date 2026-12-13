import { PERSONAL_ASSISTANT_PROMPTS } from './generated/personal-assistant-prompts.js'

export function ownerAssistantSystem(rules: string) {
  return [rules, PERSONAL_ASSISTANT_PROMPTS.contract, PERSONAL_ASSISTANT_PROMPTS.owner].join('\n\n')
}