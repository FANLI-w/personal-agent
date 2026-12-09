import { z } from 'zod'
import { Id, Version } from './models.js'

export const workbenchHtmlEditMaxBytes = 64 * 1024

export const WorkspaceSetupOriginal = z.strictObject({ id: Id, version: Version, sha256: z.string().regex(/^[a-f0-9]{64}$/) })
export const WorkspaceSetupChatOriginal = z.strictObject({
  messageId: Id,
  filename: z.string().min(1).max(200).regex(/^(?![. ])(?!CON\.|PRN\.|AUX\.|NUL\.|(?:COM|LPT)[1-9¹²³]\.)[^<>:"/\\|?*\x00-\x1f\x7f]+\.(?:md|txt|csv|pdf|html?|docx)$/iu),
  byteLength: z.number().int().min(1).max(10485760),
  sha256: WorkspaceSetupOriginal.shape.sha256,
})
export const WorkbenchSetupGrant = z.strictObject({
  requestId: Id, claimToken: Id, workspaceReady: z.boolean(), source: WorkspaceSetupOriginal.optional(), chatSource: WorkspaceSetupChatOriginal.optional(),
})
export type WorkbenchSetupGrant = z.infer<typeof WorkbenchSetupGrant>
