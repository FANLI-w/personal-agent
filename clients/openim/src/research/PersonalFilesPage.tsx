import "./personal-files.scss";

import { FileTextOutlined, FolderOpenOutlined, PlusOutlined, ReloadOutlined } from "@ant-design/icons";
import { Alert, Button, Input } from "antd";
import { useState } from "react";

import { usePersonalOperation } from "./usePersonalOperation";
import { useResearchRead } from "./useResearchRead";
import { formatLocalFileSize } from "./local-file-size";
import { assistantPageList, assistantTextExcerpt, useReportAssistantPageContext } from "./assistant-page-context";
import { assertRequestActive } from "./request-deadline";

const errorMessage = (error: unknown) =>
  error instanceof Error
    ? error.message.replace(/^Error invoking remote method '[^']+': (?:Error: )?/, "")
    : "操作未完成，请重试。";

export function PersonalFilesPage() {
  const bridge = window.electronAPI?.localLibrary;
  const supported = Boolean(bridge?.personalScan);
  const operation = usePersonalOperation(supported, "personal-files");
  const ready = supported && Boolean(operation.actorId);
  const read = useResearchRead(
    async () => {
      try {
        return await bridge!.personalScan();
      } catch (error) {
        throw new Error(errorMessage(error));
      }
    },
    "personal-files",
    ready,
    { poll: false },
  );
  const [query, setQuery] = useState("");
  const [selection, setSelection] = useState<{ scope: string; rel: string }>();
  const [action, setAction] = useState<{ scope: string; name: string }>();
  const [failure, setFailure] = useState<{ scope: string; message: string }>();
  const busy = action?.scope === operation.scope ? action.name : undefined;
  const actionError = failure?.scope === operation.scope ? failure.message : "";
  const files = read.data?.files ?? [];
  const search = query.trim().toLocaleLowerCase();
  const visible = search
    ? files.filter((file) => file.rel.toLocaleLowerCase().includes(search))
    : files;
  const selected = selection?.scope === operation.scope ? visible.find(file => file.rel === selection.rel) : undefined;
  useReportAssistantPageContext(ready ? {
    kind: "library",
    label: "我的资料",
    selection: selected ? { kind: "personal_file", id: selected.rel, label: selected.name } : undefined,
    read: async (question, signal) => {
      if (!selected) return assistantPageList("本机个人资料文件名", visible.map(file => file.name));
      const { isCurrent } = operation.capture();
      let text = "";
      try { text = await bridge?.readPersonalText?.(selected.rel) ?? ""; }
      catch { /* An unsupported or unreadable document supplies no text. */ }
      assertRequestActive(signal);
      if (!isCurrent()) throw new DOMException("账号已切换，请重新选择资料。", "AbortError");
      if (!text.trim()) return [{ label: selected.name, text: "这份本机资料的正文暂不可读。" }];
      const excerpt = assistantTextExcerpt(text, question, 1600);
      return [{ label: selected.name, text: excerpt.text, citation: `本机个人资料 · ${selected.name} · ${excerpt.range}` }];
    },
  } : undefined, 1);
  const act = async (name: string, work: (isCurrent: () => boolean) => Promise<unknown>) => {
    const { isCurrent } = operation.capture();
    if (!isCurrent()) return;
    setAction({ scope: operation.scope, name });
    setFailure(undefined);
    try {
      await work(isCurrent);
    } catch (error) {
      if (isCurrent()) setFailure({ scope: operation.scope, message: errorMessage(error) });
    } finally {
      if (isCurrent()) setAction(undefined);
    }
  };
  return (
    <section className="personal-files" aria-labelledby="personal-files-heading">
      <header className="personal-files-header">
        <div>
          <h2 id="personal-files-heading">我的资料</h2>
          <p>文件保存在这台电脑的 myfiles 文件夹中。</p>
        </div>
        {ready && (
          <div className="personal-files-actions">
            <Button
              type="primary"
              icon={<PlusOutlined />}
              loading={busy === "add"}
              disabled={Boolean(busy) || read.loading}
              onClick={() => void act("add", async (isCurrent) => {
                const added = await bridge!.addPersonalFiles();
                if (added && isCurrent()) await read.refresh();
              })}
            >
              添加文件
            </Button>
            <Button
              icon={<FolderOpenOutlined />}
              loading={busy === "folder"}
              disabled={Boolean(busy)}
              onClick={() => void act("folder", () => bridge!.openPersonalFolder())}
            >
              打开文件夹
            </Button>
            <Button
              icon={<ReloadOutlined />}
              loading={read.loading}
              disabled={Boolean(busy)}
              onClick={() => {
                setFailure(undefined);
                void read.refresh();
              }}
            >
              刷新
            </Button>
          </div>
        )}
      </header>
      {!supported && <p>请在 Windows 桌面客户端查看本机资料。</p>}
      {supported && !ready && <p>登录后可以查看当前账号的本机资料。</p>}
      {read.data && <p className="personal-files-path">{read.data.root}</p>}
      {read.error && (
        <Alert type="error" showIcon message="暂时无法读取我的资料" description={read.error} />
      )}
      {actionError && <Alert type="error" showIcon message={actionError} />}
      {ready && !read.data && !read.error && <p role="status">正在读取文件…</p>}
      {read.data && files.length === 0 && (
        <div className="personal-files-empty">
          <h3>还没有文件</h3>
          <p>可以添加文件，也可以打开文件夹后直接粘贴。</p>
        </div>
      )}
      {files.length > 0 && (
        <Input.Search
          aria-label="搜索我的资料"
          placeholder="按文件名或路径查找"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          allowClear
        />
      )}
      {files.length > 0 && visible.length === 0 && <p>没有匹配的文件。</p>}
      {visible.length > 0 && (
        <ul className="personal-files-list">
          {visible.map((file) => (
            <li key={file.rel}>
              <FileTextOutlined aria-hidden="true" />
              <div className="personal-files-name">
                  <Button type="text" size="small" aria-pressed={file.rel === selected?.rel}
                    onClick={() => setSelection(file.rel === selected?.rel ? undefined : { scope: operation.scope, rel: file.rel })}>
                    {file.name}
                  </Button>
                {file.rel !== file.name && <small>{file.rel}</small>}
              </div>
              <span className="personal-files-size">
                {formatLocalFileSize(file.size)}
              </span>
              <Button
                size="small"
                aria-label={`定位文件 ${file.rel}`}
                disabled={Boolean(busy)}
                onClick={() => void act("reveal", () => bridge!.revealPersonalFile(file.rel))}
              >
                定位文件
              </Button>
            </li>
          ))}
        </ul>
      )}
      {read.data?.truncated && (
        <p>文件较多，这里显示部分结果。打开文件夹可查看完整内容。</p>
      )}
    </section>
  );
}
