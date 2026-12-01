import type { PersonalWorkTask } from "../../../packages/contracts/dist/workspace";
import type { DshTaskState } from "./task-workspace";

export type AssistantDocumentComposer = {
  draft?: string;
  files: { filename: string; localName: string }[];
};

export const assistantComposerDraftLimit = 32000;
const sourceId = /^[A-Za-z0-9_-]{1,128}$/;

export function assistantDocumentSource(task: PersonalWorkTask) {
  // The existing desktop-only document setup assigns this title and exposes the
  // exact source IDs only to the owner. Manual and delegated tasks can run.
  if (task.title !== "文档修改" || task.summaryOnly || !task.fileDeliverySupported ||
      task.turnId || task.workbenchJob || task.result || !task.allowedActions.includes("submit") ||
      task.allowedActions.includes("run") || !task.sourceConversationId ||
      task.sourceConversationId !== task.conversationId || !task.sourceMessageId ||
      !sourceId.test(task.sourceConversationId) || !sourceId.test(task.sourceMessageId)) return;
  return { conversationId: task.sourceConversationId, messageId: task.sourceMessageId };
}

export function assistantDocumentComposer(
  task: PersonalWorkTask,
  state: DshTaskState,
  details: { withdrawn: boolean; message: { id: string; conversationId: string; origin: string; senderContactId: string | null; text: string | null } },
): AssistantDocumentComposer | undefined {
  const source = assistantDocumentSource(task);
  const message = details?.message;
  if (!source || !message || details.withdrawn || message.id !== source.messageId ||
      message.conversationId !== source.conversationId || message.origin !== "human" ||
      message.senderContactId !== task.owner.contactId || !message.text?.trim() ||
      message.text !== task.goal) return;
  const { binding } = state;
  if (binding.kind !== "personal" || binding.taskId !== task.id || binding.assistantManaged || binding.submissionOnly)
    return;
  const lastSend = [...state.events].reverse().find(({ type }) => type === "user/message");
  const used = state.phase !== "ready" || state.hasMore || binding.pending ||
    binding.lastRequestId || binding.sessionHistory?.length || lastSend;
  const saved = binding.assistantComposerDraft;
  const content: unknown = lastSend?.data?.content;
  const sentText = typeof content === "string" ? content : Array.isArray(content)
    ? content.filter(part => part?.type === "text").map(part => part.text).join("\n") : undefined;
  // A recorded native send can outlive the local empty-draft write if DeepChat
  // loses power or is forcibly closed. Edits made after the send remain drafts.
  const submitted = saved && lastSend && lastSend.time >= saved.changedAt &&
    sentText?.trim() === saved.text.trim();
  const draft = saved ? submitted ? "" : saved.text
    : used ? undefined : message.text.slice(0, assistantComposerDraftLimit);
  return { draft, files: assistantComposerFiles(state) };
}

export function assistantComposerFiles(state: DshTaskState): AssistantDocumentComposer["files"] {
  const present = new Set(state.files.map(({ name }) => name));
  return state.binding.sources.filter(({ kind, localName }) =>
    (kind === "chat" || kind === "library") && present.delete(localName))
    .map(({ filename, localName }) => ({ filename, localName }));
}
