import { z } from 'zod'
import { Id, Version } from './models.js'

export const WorkspaceSetupOriginal = z.strictObject({ id: Id, version: Version, sha256: z.string().regex(/^[a-f0-9]{64}$/) })
export const WorkbenchSetupGrant = z.strictObject({
  requestId: Id, claimToken: Id, workspaceReady: z.boolean(), source: WorkspaceSetupOriginal.optional(),
})
export type WorkbenchSetupGrant = z.infer<typeof WorkbenchSetupGrant>
