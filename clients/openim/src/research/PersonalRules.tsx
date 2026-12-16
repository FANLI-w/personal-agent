import { Alert, Button, Input, Modal, Popconfirm } from "antd";
import { EditOutlined, PlusOutlined } from "@ant-design/icons";
import { useRef, useState } from "react";

import { researchApi } from "./api";
import { useResearchRead } from "./useResearchRead";
import { useWorkspaceAvailability } from "./useWorkspaceAvailability";
import { WorkspaceUnavailable } from "./WorkspaceUnavailable";
import { usePersonalOperation } from "./usePersonalOperation";

const statusLabels = { active: "生效中", candidate: "待确认", revoked: "已撤回" };
type Draft = { id?: string; version: number; title: string; content: string };

export function PersonalRules() {
  const availability = useWorkspaceAvailability(true);
  const supported = availability.supports(45);
  const operation = usePersonalOperation(supported, "personal-rules");
  const read = useResearchRead(
    (signal) => researchApi("personalWorkRules", { signal }),
    `personal-work-rules:${operation.scope}`,
    supported,
  );
  const [editing, setEditing] = useState<Draft>();
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState("");
  const [notice, setNotice] = useState("");
  const pending = useRef(false);

  const submit = async (action: "save" | "confirm" | "revoke", draft: Draft) => {
    const { isCurrent } = operation.capture();
    if (pending.current || !isCurrent()) return;
    pending.current = true;
    setBusy(true);
    setFailure("");
    setNotice("");
    try {
      await researchApi("savePersonalWorkRule", {
        body: {
          kind: "rule",
          title: draft.title.trim(),
          content: draft.content.trim(),
          recordId: draft.id ?? null,
          expectedVersion: draft.version,
          action,
        },
      });
      if (!isCurrent()) return;
      setEditing(undefined);
      setNotice(action === "revoke" ? "已撤回固定要求。" : "已保存固定要求。");
      await read.refresh();
    } catch (error) {
      if (isCurrent()) {
        setFailure(error instanceof Error ? error.message : "操作未完成，请重试。");
        await read.refresh();
      }
    } finally {
      pending.current = false;
      if (isCurrent()) setBusy(false);
    }
  };

  const openEditor = (draft: Draft) => {
    setFailure("");
    setNotice("");
    setEditing(draft);
  };
  return (
    <section
      id="assistant-fixed-requirements"
      className="assistant-settings-rules"
      aria-label="固定要求"
    >
      <header className="assistant-settings-section-heading">
        <div>
          <h3>固定要求</h3>
          <p>用于个人助理私聊与相关工作台任务，由助理在适用情境中遵循。</p>
        </div>
        <Button
          icon={<PlusOutlined aria-hidden="true" />}
          disabled={!read.data?.data.canPublish || busy}
          onClick={() => openEditor({ version: 0, title: "", content: "" })}
        >
          添加固定要求
        </Button>
      </header>
      {notice && (
        <p className="my-saved-notice" role="status">
          {notice}
        </p>
      )}
      {!editing && failure && <Alert type="error" message={failure} />}
      {!supported ? (
        <WorkspaceUnavailable
          feature="固定要求"
          pending={!availability.data && !availability.error}
          error={availability.error}
          onRetry={availability.refresh}
        />
      ) : read.error ? (
        <Alert
          type="error"
          message="固定要求暂不可用"
          description={read.error}
          action={<Button onClick={read.refresh}>重试读取</Button>}
        />
      ) : (
        <div className="assistant-settings-list">
          {!read.data && (
            <p className="assistant-settings-empty" role="status">
              正在读取固定要求…
            </p>
          )}
          {read.data?.data.records.length === 0 && (
            <p className="assistant-settings-empty">还没有固定要求。</p>
          )}
          {read.data?.data.records.map((record) => (
            <article key={record.id} className="assistant-settings-row">
              <div className="assistant-settings-row-copy">
                <strong>{record.title}</strong>
                <p>{record.content}</p>
                <small>{statusLabels[record.status]}</small>
              </div>
              <div className="assistant-settings-row-actions">
                {record.allowedActions.includes("revise") && (
                  <Button
                    type="text"
                    icon={<EditOutlined />}
                    title="修改固定要求"
                    aria-label={`修改${record.title}`}
                    disabled={busy}
                    onClick={() => openEditor(record)}
                  />
                )}
                {record.status === "candidate" &&
                  record.allowedActions.includes("confirm") && (
                    <Button
                      size="small"
                      disabled={busy}
                      onClick={() => void submit("confirm", record)}
                    >
                      确认生效
                    </Button>
                  )}
                {record.allowedActions.includes("revoke") && (
                  <Popconfirm
                    title="撤回这条固定要求？"
                    description="之后的会话和任务将停止使用这条要求。"
                    okText="撤回"
                    cancelText="取消"
                    onConfirm={() => submit("revoke", record)}
                  >
                    <Button
                      type="text"
                      size="small"
                      danger
                      disabled={busy}
                      aria-label={`撤回${record.title}`}
                    >
                      撤回
                    </Button>
                  </Popconfirm>
                )}
              </div>
            </article>
          ))}
        </div>
      )}
      {editing && (
        <Modal
          title={editing.id ? "修改固定要求" : "添加固定要求"}
          open
          centered
          width={480}
          footer={null}
          closable={!busy}
          keyboard={!busy}
          maskClosable={!busy}
          onCancel={() => setEditing(undefined)}
        >
          <form
            className="assistant-settings-form"
            onSubmit={(event) => {
              event.preventDefault();
              if (editing.title.trim() && editing.content.trim())
                void submit("save", editing);
            }}
          >
            {failure && <Alert type="error" message={failure} />}
            <label>
              名称
              <Input
                autoFocus
                maxLength={80}
                disabled={busy}
                value={editing.title}
                onChange={(event) =>
                  setEditing({ ...editing, title: event.target.value })
                }
              />
            </label>
            <label>
              具体内容
              <Input.TextArea
                rows={4}
                maxLength={2000}
                disabled={busy}
                value={editing.content}
                onChange={(event) =>
                  setEditing({ ...editing, content: event.target.value })
                }
              />
            </label>
            <footer>
              <Button disabled={busy} onClick={() => setEditing(undefined)}>
                取消
              </Button>
              <Button
                type="primary"
                htmlType="submit"
                loading={busy}
                disabled={!editing.title.trim() || !editing.content.trim()}
              >
                保存
              </Button>
            </footer>
          </form>
        </Modal>
      )}
    </section>
  );
}
