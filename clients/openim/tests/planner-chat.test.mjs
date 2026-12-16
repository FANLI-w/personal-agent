import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  plannerCacheKey,
  readPlannerHistory,
  plannerPlanInput,
  isDiscussionPlan,
  createPlannerTasks,
} from "../src/research/planner-chat.ts";
const schedule = () => ({
  suggested: null,
  hardDeadline: null,
  committed: null,
  checkpoint: null,
  estimatedHumanHours: null,
});
const makePlan = () => ({
  id: "plan_qa",
  labId: "lab_qa",
  ownerId: "actor_qa",
  version: 1,
  status: "draft",
  createdAt: "2026-10-19T00:00:00Z",
  goal: "合成课题",
  unresolvedQuestions: [],
  proposedItems: [1, 2].map((n) => ({
    id: "step_" + n,
    title: "任务" + n,
    goal: "目标" + n,
    deliverable: "材料" + n,
    acceptanceCriteria: "可复核",
    allocation: { kind: "self" },
    status: "可执行",
    dependencies: [],
    schedule: schedule(),
    inputArtifactIds: [],
    budget: null,
  })),
});

const makeThread = (id = "thread_qa") => ({
  id,
  title: "Synthetic planning history",
  messages: [],
  draft: "",
  updatedAt: "2026-10-19T00:00:00Z",
});
test("old planning history preserves messages, failure receipts and an unsent draft", () => {
  const messages = [
    { id: "one", role: "user", text: "Synthetic existing work" },
    { id: "two", role: "assistant", text: "Synthetic first response" },
    { id: "three", role: "user", text: "SYNTHETIC_FOLLOWUP" },
    {
      id: "four",
      role: "service",
      text: "这次规划未能完成。您可以继续说明后重新规划，已有任务没有因此改变。",
    },
  ];
  const restored = readPlannerHistory(
    JSON.stringify({
      active: "thread",
      threads: [
        {
          ...makeThread("thread"),
          messages,
          draft: "Unsent independent draft",
        },
      ],
    }),
  ).threads[0];
  assert.equal(restored.draft, "Unsent independent draft");
  assert.deepEqual(restored.messages, messages);
});
function fake(initial = makePlan(), failure) {
  let value = structuredClone(initial),
    calls = [];
  return {
    get value() {
      return value;
    },
    calls,
    async call(name, args) {
      calls.push({ name, args });
      if (name === "getPlan") return { data: structuredClone(value) };
      if (name === "editPlan") {
        assert.equal(args.body.expectedVersion, value.version);
        const { expectedVersion, ...body } = args.body;
        value = { ...value, ...body, version: value.version + 1 };
        if (failure === "edit") {
          failure = null;
          throw new Error("reply lost");
        }
        return { data: structuredClone(value) };
      }
      if (name === "confirmPlan") {
        assert.equal(args.body.expectedVersion, value.version);
        value = { ...value, status: "confirmed", version: value.version + 1 };
        if (failure === "confirm") {
          failure = null;
          throw new Error("reply lost");
        }
        return {
          data: {
            plan: structuredClone(value),
            taskIds: value.proposedItems.map((_, i) => `task_${i + 1}`),
          },
        };
      }
      if (name === "planTasks")
        return {
          data: {
            steps: value.proposedItems.map((_, i) => ({ taskId: `task_${i + 1}` })),
          },
        };
      throw new Error(name);
    },
  };
}
test("旁支和最终成果都不参与两态判定", () => {
  const item = { ...makePlan().proposedItems[0], status: "可执行" };
  const plan = {
    proposedItems: [item],
    outcome: "方向定下来",
    supplements: [
      { id: "s1", nodeId: item.id, kind: "material", text: "已有 baseline" },
      { id: "s2", nodeId: item.id, kind: "note", text: "正文上限 9 页" },
    ],
  };
  assert.equal(isDiscussionPlan(plan.proposedItems), false);
});
test("讨论态判断：status 缺省按待定处理，只有全部可执行才算拆分态", () => {
  const item = (status) => ({ ...makePlan().proposedItems[0], status });
  assert.equal(isDiscussionPlan([item("可执行")]), false);
  assert.equal(isDiscussionPlan([item("可执行"), item("可执行")]), false);
  assert.equal(isDiscussionPlan([item("待定")]), true);
  assert.equal(isDiscussionPlan([item("阻塞")]), true);
  assert.equal(isDiscussionPlan([item(undefined)]), true);
});

test("discussion and legacy snapshots cannot issue confirm, but an already acknowledged legacy confirmation can reconcile", async () => {
  for (const status of [undefined, "待定", "阻塞"]) {
    const plan = makePlan();
    if (status) plan.proposedItems[0].status = status;
    else delete plan.proposedItems[0].status;
    const calls = [];
    await assert.rejects(
      createPlannerTasks(
        async (name) => {
          calls.push(name);
          return { data: plan };
        },
        { key: "synthetic_discussion_confirmation", plan },
        () => true,
      ),
      /仍在讨论/,
    );
    assert.deepEqual(calls, ["getPlan"]);
  }
  const legacy = makePlan();
  legacy.proposedItems.forEach((item) => delete item.status);
  const calls = [];
  const result = await createPlannerTasks(
    async (name) => {
      calls.push(name);
      return name === "getPlan"
        ? { data: { ...legacy, status: "confirmed", version: 2 } }
        : { data: { steps: [{ taskId: "task_qa" }] } };
    },
    { key: "synthetic_acknowledged_confirmation", plan: legacy },
    () => true,
  );
  assert.deepEqual(result.taskIds, ["task_qa"]);
  assert.deepEqual(calls, ["getPlan", "planTasks"]);
});
test("a stated deadline edits the reviewed draft in place and keeps its task count", async () => {
  for (const failure of [undefined, "edit", "confirm"]) {
    const plan = makePlan(),
      f = fake(plan, failure),
      intent = {
        key: "deadline_task_confirmation",
        plan,
        deadline: { date: "2026-11-01", target: "final" },
      };
    if (failure)
      await assert.rejects(
        createPlannerTasks(f.call, intent, () => true),
        /reply lost/,
      );
    const result = await createPlannerTasks(f.call, intent, () => true);
    assert.equal(result.taskIds.length, plan.proposedItems.length);
    assert.equal(result.plan.proposedItems.length, plan.proposedItems.length);
    assert.equal(
      result.plan.proposedItems.at(-1).schedule.hardDeadline.value.date,
      "2026-11-01",
    );
    assert.equal(result.plan.proposedItems[0].schedule.committed, null);
    assert.equal(f.calls.filter((call) => call.name === "editPlan").length, 1);
    assert.equal(f.calls.filter((call) => call.name === "confirmPlan").length, 1);
    assert.equal(result.plan.version, 3);
  }
});
test("a pending write without a shape confirms the reviewed count and reconciles created links", async () => {
  const plan = makePlan(),
    f = fake(plan),
    legacy = { key: "legacy_confirmation", plan };
  const result = await createPlannerTasks(f.call, legacy, () => true);
  assert.equal(result.taskIds.length, 2);
  const completed = fake(plan, "confirm");
  await assert.rejects(
    createPlannerTasks(completed.call, legacy, () => true),
    /reply lost/,
  );
  const reconciled = await createPlannerTasks(completed.call, legacy, () => true);
  assert.equal(reconciled.taskIds.length, 2);
  assert.equal(completed.calls.filter((call) => call.name === "confirmPlan").length, 1);
});
test("old transcripts keep their conversation but drop a pending one-task merge write", () => {
  const thread = makeThread("thread_legacy");
  const raw = (creating, shape) =>
    JSON.stringify({
      active: thread.id,
      threads: [{ ...thread, ...(shape ? { taskShape: shape } : {}), creating }],
    });
  const merged = readPlannerHistory(
    raw(
      { key: "synthetic_confirmation", plan: makePlan(), taskShape: "single" },
      "single",
    ),
  ).threads[0];
  assert.equal(merged.creating, undefined);
  assert.equal("taskShape" in merged, false);
  const reviewed = readPlannerHistory(
    raw(
      { key: "synthetic_confirmation", plan: makePlan(), taskShape: "multiple" },
      "multiple",
    ),
  ).threads[0];
  assert.equal(reviewed.creating.plan.proposedItems.length, 2);
  assert.equal("taskShape" in reviewed.creating, false);
});
test("a reviewed snapshot survives in its account-scoped transcript, while an invalid one is dropped", () => {
  const thread = makeThread("thread_snapshot");
  thread.creating = { key: "synthetic_confirmation", plan: makePlan() };
  const restore = (creating) =>
    readPlannerHistory(
      JSON.stringify({ active: thread.id, threads: [{ ...thread, creating }] }),
    );
  assert.equal(
    restore(thread.creating).threads[0].creating.key,
    "synthetic_confirmation",
  );
  assert.equal(restore({ ...thread.creating, key: "short" }), undefined);
});
test("the archive reads transcripts without a stored task shape", () => {
  const thread = makeThread("thread_shape");
  const restore = () =>
    readPlannerHistory(JSON.stringify({ active: thread.id, threads: [thread] }))
      .threads[0];
  assert.equal("taskShape" in restore(), false);
});
test("automatic sizing previews and confirms the exact model draft count, with no silent merge or extra task", async () => {
  for (const count of [1, 3]) {
    const plan = makePlan();
    plan.proposedItems = Array.from({ length: count }, (_, i) => ({
      ...structuredClone(plan.proposedItems[0]),
      id: `step_${i + 1}`,
      title: `独立交付${i + 1}`,
    }));
    const preview = plannerPlanInput(plan, undefined);
    assert.deepEqual(preview.proposedItems, plan.proposedItems);
    const f = fake(plan, "confirm"),
      intent = { key: "auto_confirmation_key", plan };
    await assert.rejects(
      createPlannerTasks(f.call, intent, () => true),
      /reply lost/,
    );
    const recovered = await createPlannerTasks(f.call, intent, () => true);
    assert.equal(recovered.taskIds.length, count);
    assert.deepEqual(recovered.plan.proposedItems, preview.proposedItems);
    assert.equal(f.calls.filter((c) => c.name === "editPlan").length, 0);
    assert.equal(f.calls.filter((c) => c.name === "confirmPlan").length, 1);
  }
});
test("plan history confirms reviewed drafts without manual sizing or client-side merging", () => {
  const history = readFileSync(
    new URL("../src/research/PlanningHistory.tsx", import.meta.url),
    "utf8",
  );
  const core = readFileSync(
    new URL("../src/research/planner-chat.ts", import.meta.url),
    "utf8",
  );
  assert.match(history, /\bcreatePlannerTasks\(/);
  assert.doesNotMatch(history, /planning-task-shape|合为一项任务|改为多项任务|plannerTaskShape/);
  assert.doesNotMatch(core, /plannerTaskInput|plannerTaskShape|PlannerTaskShape/);
});
test("transcript keys isolate service, actor and laboratory, restored pending writes remain explicit", () => {
  assert.notEqual(
    plannerCacheKey("https://one", "a", "lab"),
    plannerCacheKey("https://two", "a", "lab"),
  );
  assert.notEqual(
    plannerCacheKey("https://one", "a", "lab"),
    plannerCacheKey("https://one", "b", "lab"),
  );
  assert.notEqual(
    plannerCacheKey("https://one", "a", "lab"),
    plannerCacheKey("https://one", "a", "other"),
  );
  const t = makeThread();
  t.creating = { key: "idempotency_key_1234", plan: makePlan() };
  assert.equal(
    readPlannerHistory(JSON.stringify({ active: t.id, threads: [t] })).threads[0]
      .creating.plan.id,
    "plan_qa",
  );
  assert.equal(
    readPlannerHistory(
      JSON.stringify({ active: t.id, threads: [{ ...t, taskIds: "bad" }] }),
    ),
    undefined,
  );
  assert.equal(readPlannerHistory("{invalid"), undefined);
});

test("the shipped decomposition method preserves plan fields and requires user confirmation", () => {
  const skill = readFileSync(
    new URL("../../../agents/skills/task-decomposition/SKILL.md", import.meta.url),
    "utf8",
  );
  assert.match(skill, /按产出倒推/);
  assert.match(skill, /`dependencies` 只写前置项，依赖无环/);
  assert.match(skill, /拆分态[^\n]+讨论态/);
  assert.match(skill, /每项标 `status`[^\n]+`missing`/);
  assert.match(skill, /收拢到三项即停/);
  assert.match(skill, /创建仍由用户核对数量和内容后确认/);
});
test("deadline proposals change only the explicitly selected steps and do not mutate the current plan", () => {
  const p = makePlan(),
    result = plannerPlanInput(p, { date: "2026-10-23", target: "final" });
  assert.equal(p.proposedItems[1].schedule.hardDeadline, null);
  assert.equal(result.proposedItems[0].schedule.hardDeadline, null);
  assert.equal(result.proposedItems[1].schedule.hardDeadline.value.date, "2026-10-23");
  assert.throws(() => plannerPlanInput(p, { date: "2026-10-23", target: 4 }), /不存在/);
});
test("计划级最终成果在编辑与确认输入里都不会被丢掉", () => {
  const p = { ...makePlan(), outcome: "改好的正文与回复信" };
  assert.equal(plannerPlanInput(p).outcome, "改好的正文与回复信");
  const edited = plannerPlanInput(p, { date: "2026-10-23", target: "final" });
  assert.equal(edited.outcome, "改好的正文与回复信");
  assert.equal(p.outcome, "改好的正文与回复信");
});
test("creation rechecks the exact reviewed version and uses one stable confirmation key", async () => {
  const p = makePlan(),
    f = fake(p);
  const out = await createPlannerTasks(
    f.call,
    { key: "stable_confirmation_123", plan: p },
    () => true,
  );
  assert.deepEqual(out.taskIds, ["task_1", "task_2"]);
  assert.equal(f.calls.filter((c) => c.name === "confirmPlan").length, 1);
  assert.equal(
    f.calls.find((c) => c.name === "confirmPlan").args.idempotencyKey,
    "stable_confirmation_123",
  );
});
test("a stale reviewed version cannot confirm unseen changes", async () => {
  const p = makePlan(),
    changed = { ...p, version: 2, goal: "其他窗口的修改" },
    f = fake(changed);
  await assert.rejects(
    createPlannerTasks(f.call, { key: "stable_confirmation_123", plan: p }, () => true),
    /其他窗口/,
  );
  assert.equal(f.calls.filter((c) => c.name === "confirmPlan").length, 0);
});
test("uncertain confirmation is reconciled to real task links without a second confirmation", async () => {
  const p = makePlan(),
    f = fake(p, "confirm"),
    intent = { key: "stable_confirmation_123", plan: p };
  await assert.rejects(
    createPlannerTasks(f.call, intent, () => true),
    /reply lost/,
  );
  const out = await createPlannerTasks(f.call, intent, () => true);
  assert.deepEqual(out.taskIds, ["task_1", "task_2"]);
  assert.equal(f.calls.filter((c) => c.name === "confirmPlan").length, 1);
});
test("an acknowledged date edit with a lost reply is resumed once and confirmed under its exact new version", async () => {
  const p = makePlan(),
    f = fake(p, "edit"),
    intent = {
      key: "stable_confirmation_123",
      plan: p,
      deadline: { date: "2026-10-23", target: "final" },
    };
  await assert.rejects(
    createPlannerTasks(f.call, intent, () => true),
    /reply lost/,
  );
  const out = await createPlannerTasks(f.call, intent, () => true);
  assert.equal(f.calls.filter((c) => c.name === "editPlan").length, 1);
  assert.equal(out.plan.version, 3);
  assert.equal(
    out.plan.proposedItems[1].schedule.hardDeadline.value.date,
    "2026-10-23",
  );
});
test("account or thread cancellation after a read prevents all mutations", async () => {
  const p = makePlan(),
    f = fake(p);
  let active = true;
  const api = async (name, args) => {
    const v = await f.call(name, args);
    active = false;
    return v;
  };
  await assert.rejects(
    createPlannerTasks(api, { key: "stable_confirmation_123", plan: p }, () => active),
    /已切换/,
  );
  assert.equal(f.calls.length, 1);
});

test("editing a deadline keeps the reviewed supplements attached to the same task", () => {
  const plan = makePlan();
  plan.supplements = [{ id: "supp_qa", nodeId: plan.proposedItems[0].id, kind: "material", text: "已有实验结果" }];
  const input = plannerPlanInput(plan, { date: "2026-11-20", target: "final" });
  assert.deepEqual(input.supplements, plan.supplements);
  assert.equal(input.proposedItems.length, plan.proposedItems.length);
  assert.equal(input.proposedItems.at(-1).schedule.hardDeadline.value.date, "2026-11-20");
  assert.equal(plan.proposedItems.at(-1).schedule.hardDeadline, null);
});
