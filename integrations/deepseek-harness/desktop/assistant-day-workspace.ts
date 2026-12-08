import path from "node:path";

export const assistantDaysDirectory = "assistant-days";
export const assistantDailyRecordName = "当日记录.md";
export const assistantDayKey = /^\d{8}$/;

export type AssistantDelegation = {
  date: string;
  conversationId?: string;
  messageId?: string;
};

export type AssistantDailyEntry = {
  taskId: string;
  title: string;
  request?: string;
  sessions: { sessionId: string; title: string }[];
  conversationId?: string;
  messageId?: string;
  deliveries: { messageId?: string; submittedAt?: string; filenames: string[]; summary?: string; sessionReply?: string }[];
};

export function localDelegationDate(instant: unknown) {
  if (typeof instant !== "string") return;
  const date = new Date(instant);
  if (!Number.isFinite(date.getTime())) return;
  return [
    String(date.getFullYear()).padStart(4, "0"),
    String(date.getMonth() + 1).padStart(2, "0"),
    String(date.getDate()).padStart(2, "0"),
  ].join("");
}

export function assistantDayDirectory(root: string, date: string) {
  if (!assistantDayKey.test(date)) throw Error("工作区日期无效。");
  return path.join(root, assistantDaysDirectory, date);
}

export function assistantTaskFolder(taskId: string) {
  return "task-" + taskId;
}

const inline = (value: string) => value.replace(/[\r\n\x00-\x1f]/g, " ")
  .replace(/[\\`*_{}[\]<>()#+.!|~-]/g, "\\$&");

const generatedFrom = "<!-- DeepChat 当日记录开始 -->";
const generatedThrough = "<!-- DeepChat 当日记录结束 -->";

function generatedRange(text: string) {
  const from = text.indexOf(generatedFrom);
  const through = text.indexOf(generatedThrough, from + generatedFrom.length);
  return from >= 0 && through >= 0 ? { from, through: through + generatedThrough.length } : undefined;
}

export function assistantManualNotes(date: string, text: string) {
  const range = generatedRange(text);
  const notes = range ? text.slice(0, range.from) + text.slice(range.through) : text;
  const heading = `# ${date} 当日记录`;
  return (notes.startsWith(heading) ? notes.slice(heading.length) : notes).trim()
    .replace(/^## 补记(?:\r?\n|$)/, "").trim();
}

export function assistantDailyMarkdown(date: string, entries: AssistantDailyEntry[], previous: string) {
  const generated = [
    generatedFrom,
    "## 自动记录",
    ...entries.flatMap((entry) => [
      "",
      `### ${inline(entry.title)}`,
      `- 委托编号：${entry.taskId}`,
      ...(entry.request ? [`- 委托要求：${inline(entry.request)}`] : []),
      ...(entry.conversationId && entry.messageId
        ? [`- 原委托：会话 ${entry.conversationId} · 消息 ${entry.messageId}`]
        : []),
      ...entry.sessions.map((session) => `- 工作台会话：${inline(session.title)} · ${session.sessionId}`),
      ...entry.deliveries.flatMap((delivery) => [
        `- 已提交${delivery.submittedAt ? " · " + delivery.submittedAt : ""}${delivery.messageId ? " · 消息 " + delivery.messageId : ""}`,
        ...(delivery.summary ? [`  - 交付摘要：${inline(delivery.summary)}`] : []),
        ...(delivery.sessionReply ? [`  - 执行会话的回复：${inline(delivery.sessionReply)}`] : []),
        ...delivery.filenames.map((filename) => `  - ${inline(filename)}`),
      ]),
    ]),
    "",
    generatedThrough,
  ].join("\n");
  const range = generatedRange(previous);
  if (range) return previous.slice(0, range.from) + generated + previous.slice(range.through);
  return `# ${date} 当日记录\n\n${generated}\n\n## 补记\n\n${assistantManualNotes(date, previous)}\n`;
}
