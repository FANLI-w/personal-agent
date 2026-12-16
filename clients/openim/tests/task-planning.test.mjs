import { test } from "node:test";
import assert from "node:assert/strict";
import { PlanInput } from "@research-agent-platform/contracts";
import {
  emptySchedule,
  planDate,
  planProblems,
} from "../src/research/task-planning.ts";

function syntheticPlan() {
  return {
    labId: "lab_synthetic",
    goal: "整理合成材料",
    proposedItems: ["step_1", "step_2", "step_3"].map((id, index, ids) => ({
      id,
      title: `合成步骤 ${index + 1}`,
      goal: "核对合成材料",
      deliverable: "材料清单",
      acceptanceCriteria: "清单包含所有材料",
      allocation: { kind: "self" },
      dependencies: index === 0 ? [] : [ids[index - 1]],
      schedule: emptySchedule(),
      inputArtifactIds: [],
      budget: null,
    })),
    unresolvedQuestions: [],
  };
}

test("each new schedule starts with all dates and effort unset", () => {
  const schedule = emptySchedule();
  const anotherSchedule = emptySchedule();
  assert.notStrictEqual(schedule, anotherSchedule);
  assert.deepEqual(schedule, {
    suggested: null,
    hardDeadline: null,
    committed: null,
    estimatedHumanHours: null,
    checkpoint: null,
  });
});

test("a draft with distinct step IDs and explicit dependencies is valid", () => {
  const plan = syntheticPlan();
  assert.equal(PlanInput.safeParse(plan).success, true);
  assert.deepEqual(planProblems(plan), []);
});

test("duplicate step IDs are rejected even without dependencies", () => {
  const plan = syntheticPlan();
  const [first, second] = plan.proposedItems;
  second.id = first.id;
  second.dependencies = [];
  plan.proposedItems = [first, second];
  assert.deepEqual(planProblems(plan), ["步骤标识重复，请重新添加重复步骤。"]);
});

test("a cycle or dangling dependency is refused before confirmation", () => {
  const plan = syntheticPlan();
  plan.proposedItems[0].dependencies = [plan.proposedItems[2].id];
  assert.deepEqual(planProblems(plan), ["步骤依赖形成了循环，请调整先后关系。"]);
  plan.proposedItems[0].dependencies = ["missing"];
  assert.deepEqual(planProblems(plan), ["第 1 步依赖了不存在的步骤。"]);
});

test("acceptance criteria are required and titles may repeat across distinct steps", () => {
  const plan = syntheticPlan();
  const [first, second] = plan.proposedItems;
  const acceptanceCriteria = second.acceptanceCriteria;
  second.title = first.title;
  second.acceptanceCriteria = "  ";
  assert.deepEqual(planProblems(plan), ["第 2 步缺少验收标准。"]);
  second.acceptanceCriteria = acceptanceCriteria;
  assert.deepEqual(planProblems(plan), []);
});

test("deadline display leaves unknown dates blank and uses the Shanghai date for instants", () => {
  assert.equal(planDate(emptySchedule().hardDeadline), "");
  assert.equal(
    planDate({
      value: { kind: "date", date: "2026-03-01", timezone: "Asia/Shanghai" },
      source: "user",
      confirmed: true,
    }),
    "2026-03-01",
  );
  assert.equal(
    planDate({
      value: { kind: "instant", at: "2026-02-28T17:00:00Z" },
      source: "user",
      confirmed: true,
    }),
    "2026-03-01",
  );
});

test("an invalid calendar deadline is rejected before confirmation", () => {
  const plan = syntheticPlan();
  plan.proposedItems[0].schedule.hardDeadline = {
    value: { kind: "date", date: "2026-02-30", timezone: "Asia/Shanghai" },
    source: "user",
    confirmed: true,
  };
  assert.deepEqual(planProblems(plan), [
    "计划内容或日期格式不符合要求，请核对后再保存。",
  ]);
});
