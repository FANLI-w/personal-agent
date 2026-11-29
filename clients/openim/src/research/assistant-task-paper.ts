import type { WorkbenchCard } from "@research-agent-platform/contracts";
type Selection = { kind: string; id: string; label: string; revision?: string; repository?: string };
export type AssistantTaskPaperSelection = {
  kind: "git_file";
  path: string;
  label: string;
  revision: string;
  repository: string;
};

export function selectedTaskPapers(page?: { selection?: Selection; selections?: readonly Selection[] }) {
  const papers = new Map<string, AssistantTaskPaperSelection>();
  for (const entry of page?.selections ?? (page?.selection ? [page.selection] : [])) {
    if (entry.kind !== "git_file" || !entry.repository || !entry.revision ||
        !/^[a-f0-9]{40}$/.test(entry.revision) || !/\.pdf$/i.test(entry.id)) continue;
    papers.set(`${entry.repository}:${entry.revision}:${entry.id}`, {
      kind: "git_file", path: entry.id, revision: entry.revision, label: entry.label, repository: entry.repository,
    });
  }
  return [...papers.values()];
}

export type AssistantTaskPaperRequest = { taskTitle: string; count?: number };
const chineseRequest = /^(?:请\s*|麻烦\s*)?(?:帮我\s*)?(?:(?:把|将)\s*([^，,。；;？！?!\n]{1,60}?)\s*)?(?:加进|加入(?:到)?|加到|放进|放到|附到|添加到|添加进)\s*([^，,。；;？！?!\n]{1,120}?)\s*(?:里|中)?(?:[。！!]$|$)/u;
const englishRequest = /^(?:please\s+)?(?:add|attach|put)\s+(the\s+(?:(?:selected|previous)\s+)?papers?|these\s+papers|this\s+paper|them)\s+(?:to|into)\s+(?:the\s+)?([^?;\n.!]{1,120})(?:[.!])?$/iu;
const chinesePaperCounts: Record<string, number> = { 一: 1, 二: 2, 两: 2, 三: 3, 四: 4, 五: 5, 六: 6 };

export function assistantTaskPaperRequest(text: string): AssistantTaskPaperRequest | undefined {
  const chinese = chineseRequest.exec(text.trim());
  if (chinese) {
    const [, source = "", taskTitle] = chinese;
    if (source && !/论文|文献|[这那](?:几|[一二两三四五六1-6])?篇|刚才(?:选的)?那?篇/u.test(source)) return;
    if (!/任务|组会|这[个项]|当前/u.test(taskTitle)) return;
    const countText = source.match(/([一二两三四五六1-6])篇/u)?.[1];
    const count = countText ? (chinesePaperCounts[countText] ?? Number(countText)) : /[这那该]篇|刚才篇/u.test(source) ? 1 : undefined;
    return { taskTitle: taskTitle.trim(), count };
  }
  const english = englishRequest.exec(text.trim());
  if (english) return { taskTitle: english[2].trim(), count: /paper$/i.test(english[1]) ? 1 : undefined };
}

const taskTitleKey = (title: string) => title.normalize("NFKC").toLowerCase().replace(/[\s“”"'‘’「」『』《》【】的]/gu, "").replace(/(?:任务|task)$/u, "");
const currentTitle = /^(?:这[个项]|本|当前|这次)(?:的)?任务$|^(?:this|current)\s+task$/iu;

export function taskPaperCandidates(
  cards: Iterable<WorkbenchCard>,
  request: AssistantTaskPaperRequest,
  current: { id?: string; kind?: "personal" | "research" },
) {
  const name = request.taskTitle.replace(/^(?:给我|我的|我这边的)\s*/u, "");
  const hint = currentTitle.test(name) ? "" : taskTitleKey(name);
  const candidates = [...cards].filter(card => {
    if (!card.taskId || card.summaryOnly || card.source === "followup" || ["completed", "cancelled"].includes(card.status)) return false;
    const kind = card.source === "research_task" ? "research" : "personal";
    if ((current.id && current.id !== card.taskId) || (current.kind && current.kind !== kind)) return false;
    return card.allowedActions.includes("submit") || (kind === "personal" && card.allowedActions.includes("run"));
  });
  if (!hint) return candidates;
  const exact = candidates.filter(card => taskTitleKey(card.title) === hint);
  return exact.length ? exact : candidates.filter(card => taskTitleKey(card.title).includes(hint));
}
