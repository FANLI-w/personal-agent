import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import vm from "node:vm";
import ts from "typescript";
import * as contracts from "@research-agent-platform/contracts";

// Execute the actual page handlers. Only transport, React host and native shell
// are controlled here; rendered interactions are checked separately in IAB.
async function fixture(file) {
  const f = {
    states: [],
    cursor: 0,
    params: new URLSearchParams("panel=standards"),
    writes: [],
    current: true,
    fail: false,
    canPublish: true,
    opened: [],
    requests: 0,
    contextReads: [],
    reportEntries: [],
    reportScopes: [],
    mappings: [],
  };
  const researchState = () => ({
    actor: { member: { id: "member_demo", labId: "lab_demo" }, spaceKind: "laboratory" },
    generation: 1,
    mappings: f.mappings,
  });
  const reportBridge = {
    listDesktopReports: async (scope) => {
      f.reportScopes.push(scope);
      return f.reportEntries.filter((report) => report.conversationId === scope.conversationId);
    },
    openDesktopReport: async (scope, id) => f.opened.push({ scope, id }),
  };
  const record = (
    id,
    status = "active",
    allowedActions = ["revise", "confirm", "revoke"],
  ) => ({
    id,
    scope: "lab",
    scopeId: "lab_demo",
    kind: "rule",
    title: id,
    content: "Original content",
    status,
    version: 4,
    authorName: "Demo author",
    sourceTaskId: null,
    updatedAt: "2026-11-11T09:00:00Z",
    allowedActions,
  });
  f.records = [record("active_rule"), record("candidate_rule", "candidate")];
  f.plan = {
    id: "plan_demo",
    goal: "Prepare a research report",
    status: "draft",
    version: 2,
    createdAt: "2026-11-11T09:00:00Z",
    proposedItems: [
      {
        id: "step_demo",
        title: "Review evidence",
        goal: "Compare the source material",
      },
    ],
    unresolvedQuestions: ["Who is the audience?"],
  };
  const jsx = (type, props) => ({ type, props });
  const imports = {
    "@research-agent-platform/contracts": contracts,
    react: {
      useState(value) {
        const i = f.cursor++;
        if (!(i in f.states)) f.states[i] = value;
        return [
          f.states[i],
          (next) => {
            f.states[i] = typeof next === "function" ? next(f.states[i]) : next;
          },
        ];
      },
      useEffect() {},
      useLayoutEffect() {},
      useRef: (value) => ({ current: value }),
    },
    "react/jsx-runtime": { jsx, jsxs: jsx },
    antd: Object.fromEntries(
      ["Alert", "Button", "Dropdown", "Modal", "Segmented", "Select"].map((k) => [
        k,
        k,
      ]),
    ),
    "@ant-design/icons": new Proxy({}, { get: (_, name) => String(name) }),
    "react-router-dom": {
      useSearchParams: () => [
        f.params,
        (next) => {
          f.params = new URLSearchParams(next);
        },
      ],
      useNavigate: () => (path) => f.opened.push(path),
    },
    "./RecordWorkspace": { RecordWorkspace: "RecordWorkspace" },
    "./ScopedMemoryPanel": { ScopedMemoryPanel: "ScopedMemoryPanel" },
    "./library-workspace.scss": {},
    "./SafeMessageMarkdown": { default: "SafeMessageMarkdown" },
    "./assistant-page-context": {
      useReportAssistantPageContext: context => { f.pageContext = context; },
      assistantPageList: (label, entries) => entries.length ? [{ label, text: entries.join("\n") }] : [],
      assistantTextExcerpt: (text, _question, limit) => ({ text: text.slice(0, limit), range: "synthetic range" }),
    },
    "./desktop-work": { useDesktopWork: selector => selector({ jobs: [] }) },
    "./DesktopWorkCard": { default: "DesktopWorkCard" },
    "./workspace-api": { useWorkspaceConversation: () => async id => f.opened.push(id) },
    "./LocalLibraryPicker": { LocalLibraryPicker: "LocalLibraryPicker" },
    "./WorkspaceUnavailable": { WorkspaceUnavailable: "WorkspaceUnavailable" },
    "./useWorkspaceAvailability": {
      useWorkspaceAvailability: () => ({ supports: () => true }),
    },
    "./usePersonalOperation": {
      usePersonalOperation: () => ({
        scope: "demo",
        capture: () => ({ isCurrent: () => f.current }),
      }),
    },
    "./store": { useResearchStore: Object.assign(selector => selector(researchState()), { getState: researchState }) },
    "./api": {
      researchApi: async (name, options) => {
        if (name === "labWorkRules" || name === "chatConversation") {
          f.contextReads.push({ name, options });
          return name === "labWorkRules"
            ? { data: { records: f.liveRecords ?? f.records, platform: { version: "2", content: "Read-only policy" } } }
            : { data: { id: options.params.id } };
        }
        f.writes.push({ name, options });
        if (f.fail) throw Error("Save failed");
        return { data: { ...f.records[0], id: options?.body?.recordId || "new_rule" } };
      },
    },
    "./useResearchRead": {
      useResearchRead: (_read, id, enabled) => ({
        loading: false,
        error: "",
        refresh: async () => {
          f.requests++;
        },
        data: !enabled
          ? undefined
          : id === "personal-work-rules"
          ? { data: { records: f.records } }
          : id === "lab-work-rules"
          ? {
              data: {
                canPublish: f.canPublish,
                records: f.records,
                platform: { version: "2", content: "Read-only policy" },
              },
            }
          : id === "lab-standards-collections"
          ? { data: [] }
          : id.startsWith("chat-plan-history")
          ? { data: [{ ...f.plan }], nextCursor: null }
          : id.startsWith("history-plan-tasks")
          ? { data: { steps: [{ itemId: "step_demo", taskId: null, task: null }] } }
          : id.startsWith("history-plan:")
          ? { data: f.plan }
          : id === "chat-planning-request-history"
          ? { data: [] }
          : id.startsWith("workspace-native-reports:")
          ? f.reportEntries
          : undefined,
      }),
    },
  };
  imports.antd.Input = Object.assign("Input", { TextArea: "TextArea" });
  const load = async (name) => {
    const module = { exports: {} };
    vm.runInNewContext(
      ts.transpileModule(
        await readFile(new URL("../src/research/" + name, import.meta.url), "utf8"),
        {
          compilerOptions: {
            module: ts.ModuleKind.CommonJS,
            target: ts.ScriptTarget.ES2022,
            jsx: ts.JsxEmit.ReactJSX,
          },
        },
      ).outputText,
      {
        module,
        exports: module.exports,
        require: (name) => {
          assert(Object.hasOwn(imports, name), name);
          return imports[name];
        },
        URLSearchParams,
        Error,
        window: { electronAPI: reportBridge },
      },
    );
    return module.exports;
  };
  imports["./ppt-template"] = await load("ppt-template.ts");
  imports["./workbench-links"] = await load("workbench-links.ts");
  imports["./workbench-view"] = await load("workbench-view.ts");
  imports["./task-planning"] = await load("task-planning.ts");
  imports["./planner-chat"] = await load("planner-chat.ts");
  imports["./request-deadline"] = await load("request-deadline.ts");
  const exports = await load(file);
  f.render = (props = {}) => {
    f.cursor = 0;
    return Object.values(exports)[0](props);
  };
  return f;
}
const nodes = (n) =>
  !n || typeof n !== "object"
    ? []
    : Array.isArray(n)
    ? n.flatMap(nodes)
    : [
        n,
        ...nodes(n.props?.children),
        ...nodes(n.props?.list),
        ...nodes(n.props?.footer),
      ];
const text = (n) =>
  n == null
    ? ""
    : Array.isArray(n)
    ? n.map(text).join("")
    : typeof n === "object"
    ? text(n.props?.children)
    : String(n);
const button = (tree, label) =>
  nodes(tree).find((n) => n.type === "Button" && text(n) === label);

test("personal rules show an actionable empty state and save without a scope disclosure", async () => {
  const f = await fixture("PersonalRules.tsx");
  f.records = [];
  let tree = f.render();
  assert(nodes(tree).some((n) => n.type === "h3" && text(n) === "还没有固定要求"));
  assert(!nodes(tree).some((n) => n.type === "details"));
  button(tree, "新增要求").props.onClick();
  tree = f.render();
  for (const [label, value] of [
    ["规则标题", "研究记录"],
    ["规则正文", "先列原始证据。"],
  ]) {
    nodes(tree)
      .find((n) => n.props?.["aria-label"] === label)
      .props.onChange({ target: { value } });
  }
  button(f.render(), "保存").props.onClick();
  await new Promise(setImmediate);
  const { name, options } = f.writes[0];
  assert.equal(name, "savePersonalWorkRule");
  assert.equal(options.body.action, "save");
  assert.equal(options.body.expectedVersion, 0);
  assert.equal(options.body.title, "研究记录");
  assert.equal(options.body.content, "先列原始证据。");
  assert.equal(f.requests, 1);
});

test("active rules never offer confirm again, candidate confirms its exact id/version", async () => {
  const f = await fixture("LabStandards.tsx");
  let tree = f.render();
  assert.equal(button(tree, "确认生效"), undefined);
  const row = nodes(tree).find(
    (n) => n.type === "button" && text(n).includes("candidate_rule"),
  );
  row.props.onClick();
  tree = f.render();
  await button(tree, "确认生效").props.onClick();
  const body = f.writes[0].options.body;
  assert.equal(body.recordId, "candidate_rule");
  assert.equal(body.expectedVersion, 4);
  assert.equal(body.action, "confirm");
  assert.equal(body.scope, "lab");
});
test("readonly members see records without edit, publish, confirm or revoke affordances", async () => {
  const f = await fixture("LabStandards.tsx");
  f.canPublish = false;
  f.records = f.records.map((r) => ({ ...r, allowedActions: [] }));
  const tree = f.render();
  assert.equal(button(tree, "新增规范"), undefined);
  assert.equal(button(tree, "编辑规范"), undefined);
  assert.equal(button(tree, "确认生效"), undefined);
  const dropdown = nodes(tree).find((n) => n.type === "Dropdown");
  assert.deepEqual(
    Array.from(dropdown.props.menu.items, (x) => x.key),
    ["version"],
  );
});
test("failed edits preserve the draft; successful edits keep expectedVersion and current API shape", async () => {
  const f = await fixture("LabStandards.tsx");
  let tree = f.render();
  button(tree, "编辑规范").props.onClick();
  tree = f.render();
  nodes(tree)
    .find((n) => n.props?.["aria-label"] === "规范正文")
    .props.onChange({ target: { value: "Revised rule" } });
  f.fail = true;
  tree = f.render();
  await button(tree, "保存").props.onClick();
  await new Promise(setImmediate);
  tree = f.render();
  assert.equal(
    nodes(tree).find((n) => n.props?.["aria-label"] === "规范正文").props.value,
    "Revised rule",
  );
  assert(
    nodes(tree).some((n) => n.type === "Alert" && n.props.message === "Save failed"),
    JSON.stringify({
      states: f.states,
      alerts: nodes(tree)
        .filter((n) => n.type === "Alert")
        .map((n) => n.props),
      writes: f.writes,
    }),
  );
  f.fail = false;
  await button(tree, "保存").props.onClick();
  await new Promise(setImmediate);
  const body = f.writes.at(-1).options.body;
  assert.equal(body.recordId, "active_rule");
  assert.equal(body.expectedVersion, 4);
  assert.equal(body.content, "Revised rule");
  assert.equal(body.kind, "rule");
  assert.equal(
    nodes(f.render()).find(
      (n) => n.type === "Modal" && n.props.className === "record-editor",
    ).props.open,
    false,
  );
});
test("platform rules remain readonly and separate from local files and methods", async () => {
  const f = await fixture("LabStandards.tsx");
  f.params = new URLSearchParams("panel=standards&section=platform");
  const tree = f.render();
  assert(text(tree).includes("Read-only policy"));
  assert.equal(button(tree, "编辑规范"), undefined);
  assert.equal(button(tree, "新增规范"), undefined);
  assert.equal(
    nodes(tree).some((n) => n.props?.onClick && text(n) === "选择文件夹"),
    false,
  );
});
test("plan history shows records and opens an editable draft for the personal assistant", async () => {
  const f = await fixture("PlanningHistory.tsx");
  let draft;
  const tree = f.render({
    onDiscuss: (value) => {
      draft = value;
    },
  });
  assert.equal(
    nodes(tree).some((n) => n.type === "details"),
    false,
  );
  assert(
    nodes(tree).some(
      (n) => n.type === "button" && text(n).includes("Prepare a research report"),
    ),
  );
  button(tree, "和个人助理讨论").props.onClick();
  assert.match(draft, /Prepare a research report/);
  assert.equal(f.writes.length, 0);
  assert(text(tree).includes("Who is the audience?"));
  assert.equal(button(tree, "创建任务"), undefined);
});
test("search clears hidden plan details; confirmed plans cannot manufacture task links", async () => {
  const f = await fixture("PlanningHistory.tsx");
  let tree = f.render();
  nodes(tree)
    .find((n) => n.props?.["aria-label"] === "搜索本页计划")
    .props.onChange({ target: { value: "not present" } });
  tree = f.render();
  assert.equal(button(tree, "和个人助理讨论"), undefined);
  f.states = [];
  f.plan.status = "confirmed";
  tree = f.render();
  assert(text(tree).includes("此步骤暂无可访问的任务。"));
  assert.equal(f.writes.length, 0);
});

test("library standards navigation keeps each section's heading and only related tabs", async () => {
  const f = await fixture("LabStandards.tsx");
  for (const [section, heading, tabs] of [
    ["templates", "PPT 工作模板", ["PPT 模板", "可复用方法"]],
    ["methods", "可复用方法", ["PPT 模板", "可复用方法"]],
    ["platform", "平台基本规则", ["课题组规范", "平台基本规则"]],
  ]) {
    f.params.set("section", section);
    const tree = f.render();
    assert.equal(
      nodes(tree).find((node) => node.type === "header").props.children[0].props
        .children[0].props.children,
      heading,
    );
    const navigation = nodes(tree).find(
      (node) => node.type === "nav" && node.props["aria-label"] === "规范分类",
    );
    assert.deepEqual(
      nodes(navigation)
        .filter((node) => node.type === "button")
        .map(text),
      tabs,
    );
    assert.equal(button(tree, "返回资料"), undefined);
  }
  const details = nodes(f.render()).find((node) => node.type === "details");
  assert.match(text(details), /Read-only policy/);
  assert.equal(f.writes.length, 0);
});


test("identical rule titles and bodies do not repeat summaries or full body; distinct full bodies remain readable", async () => {
  const f = await fixture("LabStandards.tsx");
  f.records = [{ ...f.records[0], title: "回答先列关键依据", content: "回答先列关键依据" }];
  let tree = f.render();
  const row = nodes(tree).find(node => node.props?.className === "record-row");
  assert.equal(nodes(row).some(node => node.type === "p"), false);
  assert.equal(nodes(tree).some(node => node.type === "p" && text(node) === "回答先列关键依据"), false);
  assert(nodes(tree).some(node => node.type === "h3" && text(node) === "适用范围"));
  const complete = "回答先列关键依据。保留完整证据和无法确认的部分。";
  f.records[0].content = complete;
  tree = f.render();
  assert(nodes(tree).some(node => node.props?.className === "record-content" && text(node) === complete));
});

test("template browsing is visible and creation stays in the manager menu", async () => {
  const f = await fixture("LabStandards.tsx");
  f.records = [];
  f.params = new URLSearchParams("panel=standards&section=templates");
  let tree = f.render();
  const empty = nodes(tree).find(node => node.props?.className === "library-record-empty");
  assert(button(empty, "查看共享模板与范文"));
  const itemsFor = (tree) => nodes(tree)
    .find(node => node.type === "Dropdown" && text(node.props.children) === "管理模板")
    .props.menu.items;
  assert.deepEqual(Array.from(itemsFor(tree), item => item.label), ["新增模板", "关联课题组本机目录"]);
  assert.equal(button(tree, "新增模板"), undefined);
  f.canPublish = false;
  tree = f.render();
  assert.deepEqual(Array.from(itemsFor(tree), item => item.label), ["关联课题组本机目录"]);
});

test("assistant reads the selected template at its visible version and includes prepared files", async () => {
  const f = await fixture("LabStandards.tsx");
  f.params.set("section", "templates");
  f.records = [
    { ...f.records[0], title: "PPT 模板｜组会", authorId: "internal_author",
      content: "先写结论。\n\n需要准备的文件：\n- 组会母版.pptx\n- 数据.xlsx" },
    { ...f.records[1], title: "PPT 模板｜其他", content: "不要带入未选择的模板。" },
  ];
  f.render();
  assert.equal(f.pageContext.selection.label, "组会");
  const signal = new AbortController().signal;
  const evidence = JSON.stringify(await f.pageContext.read("需要准备什么？", signal));
  assert.match(evidence, /先写结论/);
  assert.match(evidence, /组会母版\.pptx/);
  assert.match(evidence, /数据\.xlsx/);
  assert.doesNotMatch(evidence, /未选择的模板|internal_author/);
  assert.equal(f.contextReads[0].name, "labWorkRules");
  f.liveRecords = [{ ...f.records[0], version: 5 }];
  await assert.rejects(() => f.pageContext.read("这个模板", signal), /版本已变化/);
});

test("assistant uses full platform rule text only after the visible disclosure is expanded", async () => {
  const f = await fixture("LabStandards.tsx");
  f.params.set("section", "platform");
  const signal = new AbortController().signal;
  const details = nodes(f.render()).find(node => node.type === "details");
  assert.doesNotMatch(JSON.stringify(await f.pageContext.read("这条规则", signal)), /Read-only policy/);
  details.props.onToggle({ currentTarget: { open: true } });
  f.render();
  assert.match(JSON.stringify(await f.pageContext.read("这条规则", signal)), /Read-only policy/);
});

test("assistant supplies only selected report metadata after exact chat authorization", async () => {
  const f = await fixture("WorkspaceReports.tsx");
  f.mappings = [{ researchConversationId: "chat_one" }, { researchConversationId: "chat_two" }];
  f.reportEntries = [
    { id: "report_one", conversationId: "chat_one", title: "实验简报", createdAt: "2026-11-20T12:00:00Z", contents: "未展示的正文" },
    { id: "report_two", conversationId: "chat_two", title: "下一轮安排", createdAt: "2026-11-21T12:00:00Z", contents: "其他正文" },
  ];
  let tree = f.render({ active: true });
  const row = nodes(tree).filter(node => node.type === "article")[0];
  button(row, "供助理参考").props.onClick();
  tree = f.render({ active: true });
  assert(button(tree, "已选供助理参考"));
  assert.equal(f.pageContext.selection.label, "实验简报");
  const signal = new AbortController().signal;
  const evidence = JSON.stringify(await f.pageContext.read("谈这个报告", signal));
  assert.match(evidence, /标题和保存时间/);
  assert.match(evidence, /实验简报/);
  assert.doesNotMatch(evidence, /未展示的正文|下一轮安排/);
  assert.equal(f.contextReads[0].options.params.id, "chat_one");
  assert.equal(f.reportScopes[0].actorId, "member_demo");
  assert.equal(f.reportScopes[0].conversationId, "chat_one");
  f.mappings = f.mappings.slice(1);
  await assert.rejects(() => f.pageContext.read("谈这个报告", signal), /不可用/);
});
