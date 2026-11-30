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

export function taskPaperCandidates(cards: Iterable<WorkbenchCard>) {
  return [...cards].filter(card => {
    if (!card.taskId || card.summaryOnly || card.source === "followup" || ["completed", "cancelled"].includes(card.status)) return false;
    return card.allowedActions.includes("submit") || (card.source === "personal_task" && card.allowedActions.includes("run"));
  });
}
