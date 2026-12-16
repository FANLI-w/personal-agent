import { PlanInput } from "@research-agent-platform/contracts";
import type { RequestFor } from "@research-agent-platform/contracts";

export type PlanDraft = RequestFor<"createPlan">["body"];
export type PlanStep = PlanDraft["proposedItems"][number];
export const emptySchedule = () => ({
  suggested: null,
  hardDeadline: null,
  committed: null,
  estimatedHumanHours: null,
  checkpoint: null,
});
/** Validate before sending, while the service remains authoritative for permissions and versions. */
export function planProblems(draft: PlanDraft): string[] {
  const problems: string[] = [];
  if (!draft.goal.trim()) problems.push("请填写这份计划要达成的目标。");
  if (!draft.proposedItems.length) problems.push("至少添加一个步骤。");
  const ids = new Set(draft.proposedItems.map((s) => s.id));
  if (ids.size !== draft.proposedItems.length)
    problems.push("步骤标识重复，请重新添加重复步骤。");
  const visited = new Set<string>(),
    stack = new Set<string>();
  const visit = (id: string): boolean => {
    if (stack.has(id)) return true;
    if (visited.has(id)) return false;
    visited.add(id);
    stack.add(id);
    const cycle =
      draft.proposedItems.find((s) => s.id === id)?.dependencies.some(visit) ?? false;
    stack.delete(id);
    return cycle;
  };
  draft.proposedItems.forEach((s, i) => {
    const missing = [
      !s.title.trim() && "名称",
      !s.goal.trim() && "目标",
      !s.deliverable.trim() && "交付物",
      !s.acceptanceCriteria.trim() && "验收标准",
    ].filter(Boolean);
    if (missing.length) problems.push(`第 ${i + 1} 步缺少${missing.join("、")}。`);
    if (s.dependencies.some((id) => !ids.has(id)))
      problems.push(`第 ${i + 1} 步依赖了不存在的步骤。`);
    if (s.allocation.kind === "public_agent" && !s.allocation.capability)
      problems.push(`第 ${i + 1} 步尚未选择可用的公共 Agent 能力。`);
  });
  if (draft.proposedItems.some((s) => visit(s.id)))
    problems.push("步骤依赖形成了循环，请调整先后关系。");
  if (!PlanInput.safeParse(draft).success && !problems.length)
    problems.push("计划内容或日期格式不符合要求，请核对后再保存。");
  return problems;
}
export function planDate(value: PlanStep["schedule"]["hardDeadline"]): string {
  if (!value) return "";
  return value.value.kind === "date"
    ? value.value.date
    : new Intl.DateTimeFormat("en-CA", {
        timeZone: "Asia/Shanghai",
        year: "numeric",
        month: "2-digit",
        day: "2-digit",
      }).format(new Date(value.value.at));
}
export const taskStateLabels: Record<string, string> = {
  unassigned: "待分工",
  awaiting_acceptance: "等待成员接受",
  ready: "可以开始",
  in_progress: "进行中",
  blocked: "遇到阻碍",
  in_review: "待验收",
  changes_requested: "待修订",
  completed: "已验收",
  cancelled: "已取消",
};
export const requestStateLabels: Record<string, string> = {
  queued: "等待生成",
  running: "正在规划",
  draft: "草案已生成",
  ready: "已返回",
  waiting_input: "需要补充信息",
  interrupted: "生成中断",
  failed: "生成失败",
  cancelled: "已取消",
};
