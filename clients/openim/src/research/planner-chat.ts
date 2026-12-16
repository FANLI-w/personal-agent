import { Id, Plan, PlanInput, routes } from "@research-agent-platform/contracts";
import type { RequestFor, ResponseFor } from "@research-agent-platform/contracts";

export type ChatPlan = ResponseFor<"getPlan">["data"];
export type DeadlineChoice = { date: string | null; target: "final" | "all" | number };
export type PlannerMessage = {
  id: string;
  role: "user" | "assistant" | "service";
  text: string;
  plan?: { id: string; version: number };
  requestId?: string;
};
export type SendIntent = { key: string; body: RequestFor<"planRequest">["body"] };
export type CreateIntent = {
  key: string;
  plan: ChatPlan;
  deadline?: DeadlineChoice;
};
export type PlannerThread = {
  id: string;
  title: string;
  messages: PlannerMessage[];
  draft: string;
  planId?: string;
  requestId?: string;
  handledRequest?: string;
  sending?: SendIntent;
  creating?: CreateIntent;
  deadline?: DeadlineChoice;
  deadlineQuestion?: boolean;
  taskIds?: string[];
  updatedAt: string;
};
export type PlannerHistory = { active: string; threads: PlannerThread[] };
export const plannerCacheKey = (service: string, actor: string, lab: string) =>
  `acceptcat:planning-chat:v1:${encodeURIComponent(service)}:${encodeURIComponent(
    actor,
  )}:${encodeURIComponent(lab)}`;

const validDeadline = (value: DeadlineChoice | undefined) =>
  !value ||
  ((value.date === null ||
    (typeof value.date === "string" && /^20\d{2}-\d{2}-\d{2}$/.test(value.date))) &&
    (["final", "all"].includes(String(value.target)) ||
      (Number.isInteger(value.target) &&
        Number(value.target) >= 0 &&
        Number(value.target) < 100)));

// This cache is a local transcript, never business authority. Plans are always
// fetched/checked under the authenticated service before displaying actions.
export function readPlannerHistory(raw: string | null): PlannerHistory | undefined {
  try {
    const value = JSON.parse(raw || "null");
    if (!value || !Array.isArray(value.threads) || value.threads.length > 20) return;
    const threads: PlannerThread[] = value.threads.filter(
      (t: PlannerThread) =>
        Id.safeParse(t.id).success &&
        typeof t.title === "string" &&
        t.title.length <= 100 &&
        typeof t.draft === "string" &&
        t.draft.length <= 4000 &&
        Array.isArray(t.messages) &&
        t.messages.length <= 60 &&
        t.messages.every(
          (m) =>
            Id.safeParse(m.id).success &&
            ["user", "assistant", "service"].includes(m.role) &&
            typeof m.text === "string" &&
            m.text.length <= 8000 &&
            (!m.requestId || Id.safeParse(m.requestId).success) &&
            (!m.plan ||
              (Id.safeParse(m.plan.id).success &&
                Number.isSafeInteger(m.plan.version))),
        ) &&
        validDeadline(t.deadline) &&
        (t.deadlineQuestion === undefined || typeof t.deadlineQuestion === "boolean") &&
        (!t.taskIds ||
          (Array.isArray(t.taskIds) &&
            t.taskIds.length <= 100 &&
            t.taskIds.every((id) => Id.safeParse(id).success))) &&
        (!t.planId || Id.safeParse(t.planId).success) &&
        (!t.requestId || Id.safeParse(t.requestId).success) &&
        (!t.sending ||
          (/^[A-Za-z0-9_-]{16,128}$/.test(t.sending.key) &&
            routes.planRequest.request.shape.body.safeParse(t.sending.body).success)) &&
        (!t.creating ||
          (/^[A-Za-z0-9_-]{16,128}$/.test(t.creating.key) &&
            Plan.safeParse(t.creating.plan).success &&
            validDeadline(t.creating.deadline))),
    );
    if (!threads.length) return;
    // REMOVE(compat shim): older transcripts stored a task shape that no longer
    // exists anywhere. Drop it on read, and never resume a pending write that was
    // reviewed against merged content. Safe to delete once caches written before
    // the two-state planner have been rewritten at least once (target: next minor
    // release).
    const restored = threads.map((thread) => {
      const stored = thread as PlannerThread & {
        taskShape?: unknown;
        creating?: CreateIntent & { taskShape?: unknown };
      };
      const { taskShape: _shape, creating, ...base } = stored;
      if (!creating) return base;
      const { taskShape: reviewed, ...intent } = creating;
      if (reviewed === "single") return base;
      return { ...base, creating: intent };
    });
    return {
      active: threads.some((t) => t.id === value.active) ? value.active : threads[0].id,
      threads: restored,
    };
  } catch {
    return;
  }
}
export function plannerPlanInput(plan: ChatPlan, deadline?: DeadlineChoice) {
  const input = PlanInput.parse({
    labId: plan.labId,
    goal: plan.goal,
    ...(plan.outcome ? { outcome: plan.outcome } : {}),
    proposedItems: plan.proposedItems,
    ...(plan.supplements ? { supplements: plan.supplements } : {}),
    unresolvedQuestions: plan.unresolvedQuestions,
  });
  if (!deadline) return input;
  if (typeof deadline.target === "number" && !input.proposedItems[deadline.target])
    throw new Error("截止安排对应的步骤不存在，请继续说明要调整哪一项。");
  input.proposedItems = input.proposedItems.map((item, index) =>
    deadline.target === "all" ||
    (deadline.target === "final"
      ? index === input.proposedItems.length - 1
      : index === deadline.target)
      ? {
          ...item,
          schedule: {
            ...item.schedule,
            hardDeadline: deadline.date
              ? {
                  value: {
                    kind: "date" as const,
                    date: deadline.date,
                    timezone: "Asia/Shanghai",
                  },
                  source: "user" as const,
                  confirmed: true,
                }
              : null,
          },
        }
      : item,
  );
  return input;
}
/**
 * 讨论态：任意一项不是「可执行」。status 缺省也算待定（保守方向），
 * 宁可多讨论一轮，也不把信息不全的草案当成可创建方案。
 * 只看 proposedItems：supplements 是旁支、outcome 是计划级成果，都不参与这个判定。
 */
export function isDiscussionPlan(items: { status?: unknown }[]): boolean {
  return items.some((item) => item.status !== "可执行");
}

// The exact reviewed snapshot is the authorization. A retry can recognize its
// own acknowledged draft edit or confirmation, but cannot confirm unseen edits.
export async function createPlannerTasks(
  call: <K extends "getPlan" | "editPlan" | "confirmPlan" | "planTasks">(
    name: K,
    options: any,
  ) => Promise<ResponseFor<K>>,
  intent: CreateIntent,
  isCurrent: () => boolean,
) {
  const check = () => {
    if (!isCurrent()) throw new Error("当前规划对话已切换。");
  };
  check();
  const current = (await call("getPlan", { params: { id: intent.plan.id } })).data;
  check();
  // Old pending confirmations may already have succeeded. Reconcile them as
  // originally reviewed; the reviewed draft count is always the written count.
  const expected = plannerPlanInput(intent.plan, intent.deadline);
  const fingerprint = (p: ChatPlan | typeof expected) =>
    JSON.stringify(
      PlanInput.parse({
        labId: p.labId,
        goal: p.goal,
        ...("outcome" in p && p.outcome ? { outcome: p.outcome } : {}),
        proposedItems: p.proposedItems,
        ...(p.supplements ? { supplements: p.supplements } : {}),
        unresolvedQuestions: p.unresolvedQuestions,
      }),
    );
  const draftEdit = fingerprint(expected) !== fingerprint(intent.plan);
  const version = intent.plan.version + (draftEdit ? 1 : 0);
  if (current.status === "confirmed") {
    if (
      current.version !== version + 1 ||
      fingerprint(current) !== fingerprint(expected)
    )
      throw new Error("计划已在其他操作中改变，请重新查看实际任务。");
    const links = await call("planTasks", { params: { id: current.id } });
    check();
    if (links.data.steps.some((s) => !s.taskId))
      throw new Error("计划已经确认，部分任务暂不可读取，请在研究计划中重新查看。");
    return { plan: current, taskIds: links.data.steps.map((s) => s.taskId!) };
  }
  if (current.status !== "draft")
    throw new Error("这个计划已不能继续创建任务，请重新查看。");
  if (
    isDiscussionPlan(current.proposedItems) ||
    isDiscussionPlan(intent.plan.proposedItems)
  )
    throw new Error("方案仍在讨论中，请先重新梳理并核对可执行草案，再确认创建任务。");
  let draft = current;
  if (
    current.version === intent.plan.version &&
    fingerprint(current) === fingerprint(intent.plan)
  ) {
    if (draftEdit) {
      draft = (
        await call("editPlan", {
          params: { id: current.id },
          body: { ...expected, expectedVersion: current.version },
          idempotencyKey: intent.key + "_date",
        })
      ).data;
      check();
    }
  } else if (
    !(
      draftEdit &&
      current.version === version &&
      fingerprint(current) === fingerprint(expected)
    )
  ) {
    throw new Error("方案已在其他窗口更新，请核对最新内容后再创建。");
  }
  if (draft.version !== version || fingerprint(draft) !== fingerprint(expected))
    throw new Error("方案版本已变化，请重新核对。");
  const result = await call("confirmPlan", {
    params: { id: draft.id },
    body: { expectedVersion: draft.version },
    idempotencyKey: intent.key,
  });
  check();
  return result.data;
}
