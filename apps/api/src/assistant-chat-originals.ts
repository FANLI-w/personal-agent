import { createHash, randomUUID } from 'node:crypto'
import { closeSync, fsyncSync, lstatSync, openSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { WorkspaceSetupChatOriginal } from '@research-agent-platform/contracts'
import type { ChatService } from './chat.js'
import type { AgentFileMetadata, ChatMessage } from '@research-agent-platform/contracts'
import { fail } from './errors.js'
import { hash } from './auth.js'

export function retainAssistantChatOriginal(s: ChatService, metadata: AgentFileMetadata, contentBase64: string) {
  const { messageId, filename: originalName, byteLength, sha256 } = metadata
  if (!WorkspaceSetupChatOriginal.safeParse({ messageId, filename: originalName, byteLength, sha256 }).success) return
  const key = `${randomUUID()}.blob`, filename = join(s.config.blobRoot, key)
  const bytes = Buffer.from(contentBase64, 'base64')
  try {
    const file = openSync(filename, 'wx', 0o600)
    s.c.createdBlobs.push(filename)
    try { writeFileSync(file, bytes); fsyncSync(file) }
    finally { closeSync(file) }
  }
  catch { fail('SERVICE_UNAVAILABLE') }
  s.db.prepare('INSERT INTO assistant_chat_originals VALUES (?,?,?,?,?)')
    .run(metadata.messageId, s.c.actor.id, key, metadata.sha256, metadata.byteLength)
}

export function nativeChatOriginalRevokeKey(conversationId: string, ownerId: string, apiKey: string) {
  return hash(`revoke-agent-file:${conversationId}:${ownerId}:${apiKey}`)
}

export function isRecentAssistantChatMessage(message: ChatMessage, source: Pick<ChatMessage, 'createdAt'>) {
  const elapsed = Date.parse(message.createdAt) - Date.parse(source.createdAt)
  return elapsed >= 0 && elapsed <= 120_000
}

export function adjacentAssistantChatUpload(s: ChatService, message: ChatMessage) {
  // Only consecutive owner messages identify an implicit attachment. Agent
  // replies and asynchronous task receipts do not change that order.
  const recent = s.db.prepare(`SELECT m.id,json_extract(m.document,'$.createdAt') created_at,
    EXISTS(SELECT 1 FROM chat_turns t WHERE t.id=json_extract(m.document,'$.turnId') AND t.owner_id=?
      AND json_type(t.request_json,'$.fileDocument')='object') has_file
    FROM chat_messages m WHERE m.conversation_id=? AND m.sequence<? AND json_extract(m.document,'$.origin')='human'
    AND json_extract(m.document,'$.senderContactId')=? ORDER BY m.sequence DESC LIMIT 2`)
    .all(s.c.actor.id, message.conversationId, message.sequence, message.senderContactId!)
  const isRecentUpload = (row: typeof recent[number] | undefined) =>
    row?.has_file === 1 && isRecentAssistantChatMessage(message, { createdAt: String(row.created_at) })
  const [last, before] = recent
  return last && isRecentUpload(last) && !isRecentUpload(before) ? String(last.id) : undefined
}

export function assistantChatOriginal(s: ChatService, conversationId: string, messageId: string) {
  const doc = s.fileDocumentForMessage(messageId, conversationId)
  if (!doc) return undefined
  const record = s.db.prepare('SELECT * FROM assistant_chat_originals WHERE message_id=? AND owner_id=?').get(messageId, s.c.actor.id)
  if (!record || typeof record.blob_key !== 'string' || !/^[a-f0-9-]+\.blob$/.test(record.blob_key) ||
      record.sha256 !== doc.metadata.sha256 || record.byte_length !== doc.metadata.byteLength) return undefined
  const parsed = WorkspaceSetupChatOriginal.safeParse({
    messageId, filename: doc.metadata.filename, byteLength: doc.metadata.byteLength, sha256: doc.metadata.sha256,
  })
  if (!parsed.success) return undefined
  const path = join(s.config.blobRoot, record.blob_key)
  try {
    const stat = lstatSync(path)
    if (stat.isSymbolicLink() || !stat.isFile() || stat.size !== parsed.data.byteLength) return undefined
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
    return undefined
  }
  return { metadata: parsed.data, path }
}

export function readAssistantChatOriginal(original: NonNullable<ReturnType<typeof assistantChatOriginal>>) {
  let bytes: Buffer
  try { bytes = readFileSync(original.path) } catch { fail('SERVICE_UNAVAILABLE') }
  if (bytes.length !== original.metadata.byteLength || createHash('sha256').update(bytes).digest('hex') !== original.metadata.sha256)
    fail('SERVICE_UNAVAILABLE')
  return bytes
}
