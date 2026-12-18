import { Alert, Button, Checkbox, Input, Modal, Select } from "antd";
import { useRef, useState } from "react";
import { TeamLibraryEntry, type ResponseFor } from "@research-agent-platform/contracts";
import type { TeamLibraryPreview, TeamLibraryProposal, TeamLibrarySnapshot } from "@/types/teamLibrary";
import { researchApi } from "./api";
import { usePersonalOperation } from "./usePersonalOperation";
import { message, purposes } from "./team-library-labels";

export function ProjectEditor({
  revision,
  onClose,
  onSaved,
}: {
  revision: string;
  onClose: () => void;
  onSaved: (value: TeamLibraryProposal) => void;
}) {
  const operation = usePersonalOperation(true, "team-project-editor"),
    id = useRef("project_" + crypto.randomUUID().replaceAll("-", ""));
  const [name, setName] = useState(""),
    [description, setDescription] = useState(""),
    [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  return (
    <Modal
      open
      title="新增资料项目"
      className="team-library-editor"
      closable={!busy}
      maskClosable={!busy}
      cancelButtonProps={{ disabled: busy }}
      onCancel={onClose}
      confirmLoading={busy}
      okText="提交待审项目"
      onOk={async () => {
        const ticket = operation.capture();
        setBusy(true);
        setError("");
        try {
          const value = await window.electronAPI!.teamLibrary.proposeProject(revision, {
            id: id.current,
            name,
            description,
          });
          if (ticket.isCurrent()) onSaved(value);
        } catch (e) {
          if (ticket.isCurrent()) setError(message(e));
        } finally {
          if (ticket.isCurrent()) setBusy(false);
        }
      }}
    >
      {error && <Alert type="error" message={error} />}
      <label>
        项目名称
        <Input value={name} maxLength={100} onChange={(e) => setName(e.target.value)} />
      </label>
      <label>
        项目说明
        <Input.TextArea
          value={description}
          maxLength={2000}
          onChange={(e) => setDescription(e.target.value)}
        />
      </label>
      <p>审核并合并到发布分支后，团队同步时可见。</p>
    </Modal>
  );
}

export function EntryEditor({
  snapshot,
  entry,
  projectId,
  preview,
  onClose,
  onSaved,
}: {
  snapshot: TeamLibrarySnapshot;
  entry?: TeamLibraryEntry;
  projectId: string;
  preview?: TeamLibraryPreview;
  onClose: () => void;
  onSaved: (value: TeamLibraryProposal) => void;
}) {
  const operation = usePersonalOperation(true, "team-entry-editor");
  const [draft, setDraft] = useState<TeamLibraryEntry>(
    entry || {
      id: "material_" + crypto.randomUUID().replaceAll("-", ""),
      projectId: projectId || snapshot.manifest.projects[0]?.id || "",
      name: "",
      purpose: "reference",
      summary: "",
      maintainer: "",
      recommended: false,
      source: { kind: "git", path: "", sha256: "0".repeat(64) },
    },
  );
  const [text, setText] = useState(
      entry && preview?.kind === "text" ? preview.text : "",
    ),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false),
    [kind, setKind] = useState(entry?.source.kind || "git");
  const [collections, setCollections] = useState<
      ResponseFor<"researchCollections">["data"]
    >([]),
    [files, setFiles] = useState<ResponseFor<"researchFiles">["data"]>([]),
    [locals, setLocals] = useState<{ rel: string; name: string }[]>([]);
  const [editBody, setEditBody] = useState(!entry);
  const readShared = async () => {
    const ticket = operation.capture();
    try {
      const response = await researchApi("researchCollections", {
        query: { scope: "visible", limit: 100 },
      });
      if (ticket.isCurrent())
        setCollections(
          response.data.filter(
            (c) =>
              ["lab_shared", "public"].includes(c.scope) && c.status === "available",
          ),
        );
    } catch (e) {
      if (ticket.isCurrent()) setError(message(e));
    }
  };
  const save = async () => {
    const ticket = operation.capture();
    setBusy(true);
    setError("");
    try {
      const value = TeamLibraryEntry.parse(draft);
      const result = await window.electronAPI!.teamLibrary.propose(
        snapshot.revision,
        value,
        kind === "git" && editBody ? text : undefined,
      );
      if (ticket.isCurrent()) onSaved(result);
    } catch (e) {
      if (ticket.isCurrent()) setError(message(e));
    } finally {
      if (ticket.isCurrent()) setBusy(false);
    }
  };
  const changeKind = (value: "git" | "shared" | "local") => {
    setKind(value);
    setEditBody(value === "git" && !entry);
    setDraft((d) => ({
      ...d,
      source:
        value === "git"
          ? { kind: "git", path: "", sha256: "0".repeat(64) }
          : value === "shared"
          ? { kind: "shared", fileId: "unselected", version: 1, sha256: "0".repeat(64) }
          : { kind: "local", path: "", sha256: null },
    }));
    if (value === "shared") void readShared();
  };
  return (
    <Modal
      open
      width={700}
      title={entry ? "提交资料更新" : "导入团队资料"}
      className="team-library-editor"
      closable={!busy}
      maskClosable={!busy}
      cancelButtonProps={{ disabled: busy }}
      onCancel={onClose}
      onOk={save}
      okText="提交待审更新"
      confirmLoading={busy}
    >
      {error && <Alert type="error" message={error} />}
      <p>
        更新会进入仓库待审分支；这里不直接覆盖发布版本。公开仓库的目录、说明和正文均对所有人可见。
      </p>
      <label>
        项目
        <Select
          style={{ width: "100%" }}
          value={draft.projectId}
          options={snapshot.manifest.projects.map((p) => ({
            value: p.id,
            label: p.name,
          }))}
          onChange={(projectId) => setDraft((d) => ({ ...d, projectId }))}
        />
      </label>
      <label>
        资料名称
        <Input
          value={draft.name}
          maxLength={200}
          onChange={(e) => setDraft((d) => ({ ...d, name: e.target.value }))}
        />
      </label>
      <label>
        用途
        <Select
          style={{ width: "100%" }}
          value={draft.purpose}
          options={Object.entries(purposes).map(([value, label]) => ({ value, label }))}
          onChange={(purpose) => setDraft((d) => ({ ...d, purpose }))}
        />
      </label>
      <label>
        使用说明
        <Input.TextArea
          value={draft.summary}
          maxLength={4000}
          onChange={(e) => setDraft((d) => ({ ...d, summary: e.target.value }))}
        />
      </label>
      <label>
        维护者
        <Input
          value={draft.maintainer}
          maxLength={100}
          onChange={(e) => setDraft((d) => ({ ...d, maintainer: e.target.value }))}
        />
      </label>
      {!entry && (
        <label>
          原件方式
          <Select
            style={{ width: "100%" }}
            value={kind}
            onChange={changeKind}
            options={[
              { value: "git", label: "新建 Markdown 说明 / 要求" },
              { value: "shared", label: "登记已上传的团队共享原件" },
              { value: "local", label: "登记本地资料文件（仅共享指针）" },
            ]}
          />
        </label>
      )}
      {kind === "git" && draft.source.kind === "git" && (
        <>
          <label>
            仓库相对路径
            <Input
              disabled={!!entry}
              placeholder="项目/项目要求.md"
              value={draft.source.path}
              onChange={(e) =>
                setDraft((d) => ({
                  ...d,
                  source: { kind: "git", path: e.target.value, sha256: "0".repeat(64) },
                }))
              }
            />
          </label>
          {entry &&
            draft.source.path.endsWith(".md") &&
            preview?.kind === "text" &&
            !preview.truncated && (
              <Checkbox
                checked={editBody}
                onChange={(e) => {
                  setEditBody(e.target.checked);
                  if (e.target.checked && preview?.kind === "text")
                    setText(preview.text);
                }}
              >
                修改正文
              </Checkbox>
            )}
          {editBody && (
            <label>
              Markdown 正文
              <Input.TextArea
                rows={8}
                value={text}
                onChange={(e) => setText(e.target.value)}
              />
            </label>
          )}
        </>
      )}
      {!entry && kind === "shared" && (
        <>
          <label>
            共享集合
            <Select
              style={{ width: "100%" }}
              placeholder="选择团队共享集合"
              options={collections.map((c) => ({ value: c.id, label: c.name }))}
              onChange={async (id) => {
                const ticket = operation.capture();
                try {
                  const value = await researchApi("researchFiles", {
                    params: { id },
                    query: { limit: 100 },
                  });
                  if (ticket.isCurrent())
                    setFiles(value.data.filter((f) => f.status === "available"));
                } catch (e) {
                  if (ticket.isCurrent()) setError(message(e));
                }
              }}
            />
          </label>
          <label>
            原件
            <Select
              style={{ width: "100%" }}
              placeholder="选择已上传文件"
              options={files.map((f) => ({
                value: f.id,
                label: f.filename + " · v" + f.version,
              }))}
              onChange={(id) => {
                const file = files.find((f) => f.id === id)!;
                setDraft((d) => ({
                  ...d,
                  name: d.name || file.filename,
                  source: {
                    kind: "shared",
                    fileId: id,
                    version: file.version,
                    sha256: file.sha256,
                  },
                }));
              }}
            />
          </label>
          <p>
            尚未上传？先在“共享原件与飞书资料”导入，再回来登记；支持现有大文件上传流程。
          </p>
        </>
      )}
      {!entry && kind === "local" && (
        <>
          <Button
            onClick={async () => {
              const ticket = operation.capture();
              try {
                const result = await window.electronAPI!.localLibrary.pick();
                if (result && ticket.isCurrent()) setLocals(result.files);
              } catch (e) {
                if (ticket.isCurrent()) setError(message(e));
              }
            }}
          >
            选择课题组文件的本机目录
          </Button>
          <Select
            style={{ width: "100%" }}
            placeholder="选择文件，仅发布相对位置和校验值"
            options={locals.map((f) => ({ value: f.rel, label: f.rel }))}
            onChange={async (rel) => {
              const ticket = operation.capture();
              try {
                const value = await window.electronAPI!.localLibrary.hash(rel);
                if (ticket.isCurrent())
                  setDraft((d) => ({
                    ...d,
                    name: d.name || locals.find((f) => f.rel === rel)!.name,
                    source: { kind: "local", path: rel, sha256: value.sha256 },
                  }));
              } catch (e) {
                if (ticket.isCurrent()) setError(message(e));
              }
            }}
          />
          <p>其他成员需要有同一份本地原件。要跨电脑直接取用，请选择团队共享原件。</p>
        </>
      )}
      <Checkbox
        checked={draft.recommended}
        onChange={(e) => setDraft((d) => ({ ...d, recommended: e.target.checked }))}
      >
        推荐用于此项目
      </Checkbox>
    </Modal>
  );
}
