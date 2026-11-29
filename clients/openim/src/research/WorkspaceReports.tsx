import { Alert, Button } from "antd";
import { useState } from "react";
import { useNavigate } from "react-router-dom";
import type { DesktopReportArtifact } from "@/types/desktopWork";
import { researchApi } from "./api";
import { assertRequestActive } from "./request-deadline";
import { useResearchRead } from "./useResearchRead";
import { useResearchStore } from "./store";
import { usePersonalOperation } from "./usePersonalOperation";
import { useWorkspaceConversation } from "./workspace-api";
import DesktopWorkCard from "./DesktopWorkCard";
import { useDesktopWork } from "./desktop-work";
import { assistantPageList, useReportAssistantPageContext } from "./assistant-page-context";

const reportDate = (report: DesktopReportArtifact) =>
  new Date(report.createdAt).toLocaleString("zh-CN");
const reportId = (report: DesktopReportArtifact & { conversationId: string }) =>
  `${report.conversationId}:${report.id}`;

export function WorkspaceReports({ active }: { active: boolean }) {
  const navigate = useNavigate();
  const actorId = useResearchStore((s) => s.actor?.member.id),
    mappings = useResearchStore((s) => s.mappings);
  const jobs = useDesktopWork((s) => s.jobs);
  const operation = usePersonalOperation(active, "workspace-reports"),
    openConversation = useWorkspaceConversation();
  const [selection, setSelection] = useState<{ scope: string; id: string }>();
  const [feedback, setFeedback] = useState<{ scope: string; message: string }>();
  const ids = mappings.map((m) => m.researchConversationId).sort();
  const activeJobScopes = [
    ...new Set(
      jobs
        .filter(
          (j) => j.scope.actorId === actorId && ids.includes(j.scope.conversationId),
        )
        .map((j) => j.scope.conversationId),
    ),
  ];
  const supported = Boolean(window.electronAPI?.listDesktopReports);
  const available = supported && !!actorId;
  const read = useResearchRead(
    async () => {
      const startGeneration = useResearchStore.getState().generation,
        startActor = actorId;
      const reports: (DesktopReportArtifact & { conversationId: string })[] = [];
      for (let offset = 0; offset < ids.length; offset += 5) {
        const batch = await Promise.all(
          ids.slice(offset, offset + 5).map(async (conversationId) => {
            if (
              useResearchStore.getState().actor?.member.id !== startActor ||
              useResearchStore.getState().generation !== startGeneration
            )
              throw new Error("账号已切换，已停止读取报告。");
            const stillAuthorized = useResearchStore
              .getState()
              .mappings.some((m) => m.researchConversationId === conversationId);
            if (!stillAuthorized) return [];
            return (
              await window.electronAPI!.listDesktopReports({
                actorId: startActor!,
                conversationId,
              })
            ).map((r) => ({ ...r, conversationId }));
          }),
        );
        reports.push(...batch.flat());
      }
      return reports.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    },
    `workspace-native-reports:${actorId}:${ids.join(",")}`,
    active && available,
  );
  const reports = read.data?.filter((report) => ids.includes(report.conversationId));
  const selected =
    (selection?.scope === operation.scope
      ? reports?.find((report) => reportId(report) === selection.id)
      : undefined) ?? (reports?.length === 1 ? reports[0] : undefined);
  useReportAssistantPageContext(active && available && reports && !read.error ? {
    kind: "library",
    label: "本机报告",
    selection: selected ? { kind: "desktop_report", id: reportId(selected), label: selected.title } : undefined,
    read: async (_question, signal) => {
      if (!selected)
        return assistantPageList("报告目录（仅标题和保存时间）", reports
          .map((report) => `${report.title} · ${reportDate(report)}`));
      const captured = operation.capture();
      const stillAuthorized = () =>
        captured.isCurrent() &&
        useResearchStore.getState().mappings.some((item) => item.researchConversationId === selected.conversationId);
      if (!actorId || !stillAuthorized()) throw Error("当前报告已不可用。");
      const { data } = await researchApi("chatConversation", {
        params: { id: selected.conversationId },
        signal,
      });
      assertRequestActive(signal);
      if (data.id !== selected.conversationId || !stillAuthorized())
        throw Error("当前报告已不可用。");
      const list = await window.electronAPI!.listDesktopReports({
        actorId, conversationId: selected.conversationId,
      });
      assertRequestActive(signal);
      const report = list.find((item) => item.id === selected.id && item.title === selected.title && item.createdAt === selected.createdAt);
      if (!report || !stillAuthorized()) throw Error("报告已变化，请刷新页面后重试。");
      return [{
        label: report.title,
        text: `保存时间 ${reportDate(report)}。助理只收到标题和保存时间；正文可通过“打开报告”查看。`,
      }];
    },
  } : undefined, 1);
  const act = async (
    report: DesktopReportArtifact & { conversationId: string },
    action: "open" | "chat",
  ) => {
    const { isCurrent } = operation.capture();
    const authorized = () =>
      isCurrent() &&
      useResearchStore
        .getState()
        .mappings.some((m) => m.researchConversationId === report.conversationId);
    if (!authorized() || !actorId) return;
    try {
      if (action === "open") {
        setSelection({ scope: operation.scope, id: reportId(report) });
        await window.electronAPI!.openDesktopReport(
          { actorId, conversationId: report.conversationId },
          report.id,
        );
      } else await openConversation(report.conversationId, authorized);
    } catch (error) {
      if (authorized())
        setFeedback({
          scope: operation.scope,
          message:
            error instanceof Error
              ? error.message.replace(/^.*DESKTOP_REPORT_[A-Z_]+:\s*/, "")
              : "暂未能打开，请稍后重试。",
        });
    }
  };
  return (
    <section className="workspace-reports">
      <h2>本机报告</h2>
      <p className="workspace-muted">仅显示当前获准聊天中保存在这台电脑上的报告。助理可查看所选报告的标题和保存时间。</p>
      {!supported && (
        <p className="workspace-muted mt-6">
          Windows 桌面客户端可以在这里查看本机报告。
        </p>
      )}
      {supported && !actorId && (
        <p className="workspace-muted mt-6">登录后即可查看当前账号的本机报告。</p>
      )}
      {read.error && (
        <Alert
          type="error"
          message={read.error}
          action={<Button onClick={read.refresh}>重试</Button>}
        />
      )}
      {feedback?.scope === operation.scope && (
        <Alert type="warning" message={feedback.message} />
      )}
      {!!actorId &&
        activeJobScopes.map((conversationId) => (
          <div key={conversationId} className="mt-4">
            <DesktopWorkCard scope={{ actorId, conversationId }} variant="chat" />
          </div>
        ))}
      {available && !read.data && !read.error && (
        <p role="status" className="mt-6">
          正在读取本机报告…
        </p>
      )}
      {reports?.map((report) => (
        <article
          className="workspace-report-row"
          key={reportId(report)}
        >
          <div>
            <h3>{report.title}</h3>
            <p>{reportDate(report)}</p>
          </div>
          <Button onClick={() => void act(report, "open")}>打开报告</Button>
          <Button type="text" aria-pressed={selected && reportId(selected) === reportId(report)}
            onClick={() => setSelection({ scope: operation.scope, id: reportId(report) })}>
            {selected && reportId(selected) === reportId(report) ? "已选供助理参考" : "供助理参考"}
          </Button>
          <Button type="text" onClick={() => void act(report, "chat")}>
            返回聊天
          </Button>
        </article>
      ))}
      {reports && !reports.length && !activeJobScopes.length && (
        <div className="workspace-empty">
          <h2>还没有保存的报告</h2>
          <p>在本机工作台处理文件，保存后的报告会出现在这里。</p>
          <Button type="primary" onClick={() => navigate("/dsh")}>
            打开本机工作台
          </Button>
        </div>
      )}
    </section>
  );
}
