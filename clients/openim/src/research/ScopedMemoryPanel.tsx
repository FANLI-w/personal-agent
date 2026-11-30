import { Alert, Button, Input, Modal, Popconfirm, Select } from "antd";
import { useRef, useState, useSyncExternalStore } from "react";
import {
  scopedMemoryLimits,
  type ScopedMemoryEntry,
  type ScopedMemoryWrite,
} from "@research-agent-platform/contracts";
import { researchApi, ResearchApiError } from "./api";
import { getScopedMemorySupport, subscribeServiceVersion } from "./service-version";
import { saveTaskArtifact as saveDownload } from "./task-artifact-download";
import { usePersonalOperation } from "./usePersonalOperation";
import { useResearchRead } from "./useResearchRead";
import { useWorkspaceAvailability } from "./useWorkspaceAvailability";
import "./scoped-memory.scss";

type Scope =
  | { kind: "personal"; scopeId?: never }
  | {
      kind: "lab" | "project";
      scopeId: string;
    };

type EditableEntry = ScopedMemoryEntry & { kind: ScopedMemoryWrite["kind"] };
type FormDraft = Pick<ScopedMemoryWrite, "title" | "text" | "kind" | "status"> & {
  id?: string;
  expectedVersion?: number;
};

const labels = { personal: "个人记忆", lab: "课题组记忆", project: "项目记忆" };
const kindLabels = {
  decision: "决定",
  progress: "进展",
  thread: "待跟进",
  note: "笔记",
  preference: "偏好",
};
const kinds = (["decision", "progress", "thread", "note"] as const).map((value) => ({
  value,
  label: kindLabels[value],
}));
const fileNames = { current: "memory_current.md", log: "memory_log.md" };

function readMemory(scope: Scope, signal?: AbortSignal) {
  switch (scope.kind) {
    case "personal":
      return researchApi("personalScopedMemory", { signal });
    case "lab":
      return researchApi("labScopedMemory", {
        params: { labId: scope.scopeId },
        signal,
      });
    case "project":
      return researchApi("projectScopedMemory", {
        params: { taskId: scope.scopeId },
        signal,
      });
  }
}

function writeMemory(scope: Scope, body: ScopedMemoryWrite) {
  switch (scope.kind) {
    case "personal":
      return researchApi("savePersonalScopedMemory", { body });
    case "lab":
      return researchApi("saveLabScopedMemory", {
        params: { labId: scope.scopeId },
        body,
      });
    case "project":
      return researchApi("saveProjectScopedMemory", {
        params: { taskId: scope.scopeId },
        body,
      });
  }
}

export function ScopedMemoryPanel(scope: Scope) {
  const [expanded, setExpanded] = useState(false);
  const operation = usePersonalOperation(
    expanded,
    `scoped-memory:${scope.kind}:${scope.scopeId ?? ""}`,
  );
  if (!operation.actorId) return null;
  return (
    <details
      className="scoped-memory"
      onToggle={(event) => setExpanded(event.currentTarget.open)}
    >
      <summary>{labels[scope.kind]} Markdown</summary>
      {expanded && (
        <MemoryContents
          key={operation.scope}
          scope={scope}
          capture={operation.capture}
        />
      )}
    </details>
  );
}

function MemoryContents({
  scope,
  capture,
}: {
  scope: Scope;
  capture: ReturnType<typeof usePersonalOperation>["capture"];
}) {
  const availability = useWorkspaceAvailability(true);
  const supported = useSyncExternalStore(
    subscribeServiceVersion,
    getScopedMemorySupport,
    getScopedMemorySupport,
  );
  const memory = useResearchRead(
    (signal) => readMemory(scope, signal),
    `scoped-memory:${scope.kind}:${scope.scopeId ?? ""}`,
    supported === true,
    { poll: false },
  );
  const [view, setView] = useState<"entries" | keyof typeof fileNames>("entries");
  const [draft, setDraft] = useState<FormDraft>();
  const [pending, setPending] = useState<"save" | "download">();
  const [failure, setFailure] = useState("");
  const [notice, setNotice] = useState("");
  const inFlight = useRef(false);
  const data = memory.data?.data;
  const target = draft?.id
    ? data?.entries.find((record) => record.id === draft.id)
    : undefined;
  const conflicted = target && target.version !== draft?.expectedVersion;
  const canSave =
    data?.canWrite &&
    draft?.title.trim() &&
    draft?.text.trim() &&
    (!draft.id || (target?.editable && !conflicted));

  async function run(command: "save" | "download", action: () => Promise<void>) {
    if (inFlight.current) return;
    const { isCurrent } = capture();
    if (!isCurrent()) return;
    inFlight.current = true;
    setPending(command);
    setFailure("");
    setNotice("");
    try {
      await action();
    } catch (error) {
      if (!isCurrent()) return;
      setFailure(error instanceof Error ? error.message : "操作未完成，请重试。");
      if (error instanceof ResearchApiError && [403, 404, 409].includes(error.status)) {
        memory.invalidate(true);
        void memory.refresh();
      }
    } finally {
      inFlight.current = false;
      if (isCurrent()) setPending(undefined);
    }
  }

  function save(body: ScopedMemoryWrite) {
    const { isCurrent } = capture();
    return run("save", async () => {
      await writeMemory(scope, body);
      if (!isCurrent()) return;
      setDraft(undefined);
      setNotice(
        {
          active: "已保存。",
          resolved: "条目已结束。",
          revoked: "条目已移除。",
        }[body.status],
      );
      memory.invalidate(true);
      await memory.refresh();
    });
  }

  function updateStatus(entry: EditableEntry, status: ScopedMemoryWrite["status"]) {
    const { id, version: expectedVersion, title, text, kind } = entry;
    return save({ id, expectedVersion, title, text, kind, status });
  }

  function download(file: keyof typeof fileNames) {
    const { isCurrent } = capture();
    return run("download", async () => {
      const { data: latest } = await readMemory(scope);
      if (isCurrent()) {
        saveDownload(
          new Blob([latest[file]], { type: "text/markdown;charset=utf-8" }),
          fileNames[file],
        );
      }
    });
  }

  function beginEdit(entry?: EditableEntry) {
    setFailure("");
    setNotice("");
    const next = entry
      ? {
          title: entry.title,
          text: entry.text,
          kind: entry.kind,
          status: entry.status,
          id: entry.id,
          expectedVersion: entry.version,
        }
      : ({ title: "", text: "", kind: "note", status: "active" } as const);
    setDraft(next);
  }

  function saveDraft() {
    if (!draft || !canSave) return;
    const { id, expectedVersion, title, text, kind, status } = draft;
    if (id && expectedVersion)
      void save({ id, expectedVersion, title, text, kind, status });
    else void save({ title, text, kind, status: "active" });
  }

  if (!supported) {
    return (
      <div className="scoped-memory-content">
        {supported === false ? (
          <p>当前服务需要升级以查看 Markdown 记忆。</p>
        ) : availability.error ? (
          <Alert
            type="warning"
            message={availability.error}
            action={<Button onClick={availability.refresh}>重试</Button>}
          />
        ) : (
          <p role="status">正在检查服务版本…</p>
        )}
      </div>
    );
  }

  return (
    <div className="scoped-memory-content">
      <div className="scoped-memory-actions" role="group" aria-label="记忆操作">
        {data?.canWrite && (
          <Button disabled={!!pending} onClick={() => beginEdit()}>
            新增条目
          </Button>
        )}
        <Button loading={memory.loading} disabled={!!pending} onClick={memory.refresh}>
          刷新
        </Button>
      </div>
      {memory.error && (
        <Alert type="error" message="无法读取记忆" description={memory.error} />
      )}
      {failure && !draft && <Alert type="error" message={failure} />}
      {notice && <p role="status">{notice}</p>}
      {!data && !memory.error && <p role="status">正在读取记忆…</p>}
      {data && (
        <>
          <div className="scoped-memory-actions" role="group" aria-label="记忆视图">
            <Button
              aria-pressed={view === "entries"}
              type={view === "entries" ? "primary" : "default"}
              onClick={() => setView("entries")}
            >
              条目
            </Button>
            {(["current", "log"] as const).map((file) => (
              <Button
                key={file}
                aria-pressed={view === file}
                type={view === file ? "primary" : "default"}
                onClick={() => setView(file)}
              >
                {fileNames[file]}
              </Button>
            ))}
          </div>
          {view === "entries" ? (
            data.entries.length ? (
              <div className="scoped-memory-entries">
                {data.entries.map((entry) => {
                  const edit =
                    data.canWrite && entry.editable && entry.kind !== "preference"
                      ? { ...entry, kind: entry.kind }
                      : undefined;
                  return (
                    <article key={entry.id}>
                      <strong>{entry.title}</strong>
                      <p>
                        {kindLabels[entry.kind]}
                        {entry.status === "resolved" && " · 已结束"}
                      </p>
                      <p className="scoped-memory-text">{entry.text}</p>
                      {edit && (
                        <div className="scoped-memory-actions">
                          <Button
                            size="small"
                            disabled={!!pending}
                            onClick={() => beginEdit(edit)}
                          >
                            编辑
                          </Button>
                          <Button
                            size="small"
                            disabled={!!pending}
                            onClick={() =>
                              void updateStatus(
                                edit,
                                edit.status === "active" ? "resolved" : "active",
                              )
                            }
                          >
                            {edit.status === "active" ? "结束" : "恢复"}
                          </Button>
                          <Popconfirm
                            title="移除这条记忆？"
                            description="这条内容也会从可下载的记录中移除。"
                            okText="移除"
                            cancelText="取消"
                            onConfirm={() => updateStatus(edit, "revoked")}
                          >
                            <Button size="small" danger disabled={!!pending}>
                              移除
                            </Button>
                          </Popconfirm>
                        </div>
                      )}
                    </article>
                  );
                })}
              </div>
            ) : (
              <p>暂无可见条目。</p>
            )
          ) : (
            <>
              <div className="scoped-memory-actions">
                <Button
                  loading={pending === "download"}
                  disabled={!!pending}
                  onClick={() => void download(view)}
                >
                  下载 {fileNames[view]}
                </Button>
              </div>
              <pre className="scoped-memory-text" aria-label={fileNames[view]}>
                {data[view]}
              </pre>
            </>
          )}
        </>
      )}
      {draft && (
        <Modal
          open
          title={draft.id ? "编辑条目" : "新增条目"}
          okText="保存"
          cancelText="取消"
          confirmLoading={pending === "save"}
          okButtonProps={{ disabled: !canSave }}
          maskClosable={!pending}
          onOk={saveDraft}
          onCancel={() => !pending && setDraft(undefined)}
        >
          <div className="scoped-memory-form">
            {failure && <Alert type="error" message={failure} />}
            {!memory.loading && draft.id && !target && (
              <Alert type="warning" message="当前无法编辑这条记录。" />
            )}
            {conflicted && (
              <Alert
                type="warning"
                message={`最新版本 · ${target.title}`}
                description={
                  <>
                    <p className="scoped-memory-text">{target.text}</p>
                    <Button
                      onClick={() =>
                        setDraft({
                          ...draft,
                          expectedVersion: target.version,
                          status: target.status,
                        })
                      }
                    >
                      保留我的修改，使用最新版本
                    </Button>
                  </>
                }
              />
            )}
            <label>
              标题{" "}
              <Input
                value={draft.title}
                disabled={!!pending}
                maxLength={scopedMemoryLimits.title}
                onChange={(event) => setDraft({ ...draft, title: event.target.value })}
              />
            </label>
            <label>
              正文{" "}
              <Input.TextArea
                value={draft.text}
                disabled={!!pending}
                maxLength={scopedMemoryLimits.text}
                rows={5}
                onChange={(event) => setDraft({ ...draft, text: event.target.value })}
              />
            </label>
            <label>
              类型{" "}
              <Select
                aria-label="类型"
                value={draft.kind}
                disabled={!!pending || !!draft.id}
                options={kinds}
                onChange={(kind) => setDraft({ ...draft, kind })}
              />
            </label>
          </div>
        </Modal>
      )}
    </div>
  );
}
