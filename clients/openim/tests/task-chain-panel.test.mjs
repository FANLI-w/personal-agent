import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import vm from "node:vm";
import ts from "typescript";

const source = await readFile(
  new URL("../src/research/TaskChainPanel.tsx", import.meta.url),
  "utf8",
);
const compiled = ts.transpileModule(source, {
  compilerOptions: {
    module: ts.ModuleKind.CommonJS,
    jsx: ts.JsxEmit.ReactJSX,
  },
}).outputText;

const at = "2026-12-18T00:00:00Z";
const counts = { pending: 1, active: 1, blocked: 0, inReview: 0, changesRequested: 0, completed: 0, cancelled: 0 };
const index = {
  id: "chain_1", scope: "lab", unitId: "plan_1", version: 3,
  header: { title: "合成研究计划", goal: "合成研究目标", memberIds: ["member_A"], statusCounts: counts, updatedAt: at },
};
const detail = {
  ...index,
  route: {
    nodes: [
      { id: "task_1", title: "核对合成数据", status: "in_review", displayStatus: "in_review", ownerId: "member_B", dependsOn: [], summaryOnly: false },
      { id: "task_2", title: "摘要节点", status: "awaiting_acceptance", displayStatus: "pending", ownerId: null, dependsOn: [], summaryOnly: true },
    ],
    edges: [],
    points: [{
      id: "point_1", chainId: "chain_1", seq: 1, occurredAt: at, actorId: "member_B", action: "submitted", nodeRef: "task_1",
      fromStatus: "in_progress", toStatus: "in_review", sourceKind: "deliverable", sourceId: "delivery_1", sourceVersion: 1,
      detail: "提交交付", contentRefs: [{ kind: "deliverable", id: "delivery_1", version: 1, label: "交付 v1" }],
    }],
  },
};

function fixture() {
  const state = [];
  let cursor = 0;
  const listReads = [];
  const detailReads = [];
  const apiCalls = [];
  const jsx = (type, props) => ({ type, props });
  const imports = {
    antd: { Alert: "Alert", Button: "Button" },
    react: {
      useState(value) {
        const slot = cursor++;
        if (!(slot in state)) state[slot] = value;
        return [state[slot], (next) => { state[slot] = typeof next === "function" ? next(state[slot]) : next; }];
      },
    },
    "react/jsx-runtime": { jsx, jsxs: jsx },
    "./api": {
      researchApi: async (name, options) => {
        apiCalls.push({ name, options });
        if (name === "taskChains") return { data: [index] };
        if (name === "taskChain") return { data: detail };
        throw new Error(`unexpected API call ${name}`);
      },
    },
    "./useResearchRead": {
      useResearchRead(read, identity) {
        if (identity === "task-chains") {
          listReads.push(read);
          return { data: [index], error: undefined, refresh: async () => {} };
        }
        if (identity === "task-chain:chain_1") {
          detailReads.push(read);
          return { data: detail, error: undefined, refresh: async () => {} };
        }
        return { data: undefined, error: undefined, refresh: async () => {} };
      },
    },
    "./personal-memory.scss": {},
  };
  const module = { exports: {} };
  vm.runInNewContext(compiled, { module, exports: module.exports, require: (name) => imports[name] });
  const render = () => {
    cursor = 0;
    const nodes = [];
    const words = [];
    const walk = (node) => {
      if (Array.isArray(node)) return node.forEach(walk);
      if (typeof node === "function") return;
      if (typeof node === "string" || typeof node === "number") return words.push(String(node));
      if (!node?.props) return;
      if (typeof node.type === "function") return walk(node.type(node.props));
      nodes.push(node);
      walk(node.props.children);
    };
    walk(module.exports.TaskChainPanel());
    return {
      text: words.join(" ").replace(/\s+/g, " "),
      button(label) {
        return nodes.find((node) => node.type === "Button" && node.props.children === label);
      },
    };
  };
  return { render, listReads, detailReads, apiCalls };
}

test("opens the read-only task chain card on click and shows summary-only nodes without their history", async () => {
  const f = fixture();
  const initial = f.render();
  assert.match(initial.text, /任务链（只读）/);
  assert.doesNotMatch(initial.text, /合成研究计划|正在读取任务链/);
  assert.equal(f.listReads.length, 0);
  initial.button("查看任务链").props.onClick();
  const list = f.render();
  assert.equal(f.listReads.length, 1);
  assert.match(list.text, /合成研究计划/);
  assert.match(list.text, /待开始 1 · 进行中 1/);
  list.button("查看路线").props.onClick();
  const opened = f.render();
  assert.equal(f.detailReads.length, 1);
  for (const text of ["合成研究目标", "核对合成数据", "提交交付", "交付 v1", "当前账号仅有摘要权限，节点详情和历史记录不展示"]) {
    assert(opened.text.includes(text), `${text} missing in ${opened.text}`);
  }
  await f.listReads[0](new AbortController().signal);
  await f.detailReads[0](new AbortController().signal);
  assert.equal(JSON.stringify(f.apiCalls.map((call) => call.name)), JSON.stringify(["taskChains", "taskChain"]));
  assert.equal(f.apiCalls[0].options.query.limit, 100);
  assert.equal(f.apiCalls[1].options.params.id, "chain_1");
});
