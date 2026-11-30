import { Alert, Button, Select, Space } from "antd";
import { useLayoutEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import type { WorkbenchCard } from "@research-agent-platform/contracts";
import type { TaskPaperReceipt } from "../../../../integrations/deepseek-harness/desktop/task-workspace";
import { taskPaperCandidates, type AssistantTaskPaperSelection } from "./assistant-task-paper";
import { researchApi } from "./api";
import { useResearchStore } from "./store";
import { usePersonalOperation } from "./usePersonalOperation";
import { useResearchRead } from "./useResearchRead";
import { workbenchTaskPath } from "./workbench-links";

const cardKind = (card: WorkbenchCard) => card.source === "research_task" ? "research" : "personal";
export function AssistantTaskPaperAction({
  papers, onClose,
}: {
  papers: readonly AssistantTaskPaperSelection[];
  onClose: () => void;
}) {
  const { capture, actorId, generation, scope } = usePersonalOperation(true, "assistant-task-paper");
  const bridge = window.electronAPI?.localDsh?.taskImportTeamPapers;
  const ready = Boolean(bridge && papers.length && papers.length <= 6);
  const tasks = useResearchRead(async (signal) => {
    const cards = new Map<string, WorkbenchCard>();
    let cursor: string | undefined;
    for (let page = 0; page < 10; page++) {
      const response = await researchApi("workbench", { signal, query: { category: "all", limit: 100, cursor } });
      for (const card of response.data) cards.set(card.id, card);
      if (!response.nextCursor) return taskPaperCandidates(cards.values());
      cursor = response.nextCursor;
    }
    throw Error("暂未找到完整的任务结果。请先打开要加入论文的任务，再试一次。");
  }, scope, ready, { poll: false });
  const [pickedTask, setPickedTask] = useState<{ scope: string; id: string }>();
  const [receipt, setReceipt] = useState<{ card: WorkbenchCard; items: TaskPaperReceipt[] }>();
  const [progress, setProgress] = useState<{ busy?: boolean; error?: string }>();
  const writing = useRef(false);
  const mounted = useRef(false);
  useLayoutEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);
  const busy = progress?.busy;
  const cards = tasks.data ?? [];
  const task = cards.length === 1 ? cards[0] : cards.find(card => pickedTask?.scope === scope && card.id === pickedTask.id);
  const titleCounts = new Map<string, number>();
  for (const card of cards) titleCounts.set(card.title, (titleCounts.get(card.title) ?? 0) + 1);
  const confirm = async () => {
    const operation = capture();
    if (writing.current || !operation.isCurrent() || !task?.taskId || !ready || !bridge || !actorId) return;
    const sameAccount = () => {
      const active = useResearchStore.getState();
      return mounted.current && active.generation === generation && active.actor?.member.id === actorId;
    };
    writing.current = true;
    setProgress({ busy: true });
    try {
      const result = await bridge(
        { kind: cardKind(task), taskId: task.taskId },
        papers.map(({ path, revision, repository }) => ({ path, revision, repository })),
        actorId,
      );
      // The native write enforces task access through commit. A stale panel
      // must never display its result under another account.
      if (!sameAccount()) return;
      setProgress(undefined);
      setReceipt({ card: task, items: result });
    } catch (error) {
      if (sameAccount()) setProgress({ error: error instanceof Error ? error.message : "未能加入论文，请重试。" });
    } finally {
      writing.current = false;
    }
  };

  if (receipt) {
    const added = receipt.items.filter(item => !item.existing).length;
    return <Alert type="success" showIcon closable onClose={onClose}
      message={added ? `已将 ${added} 篇论文加入「${receipt.card.title}」的本机资料` : `所选论文已在「${receipt.card.title}」的本机资料中`}
      description={<>
        {receipt.items.map(item => item.filename).join("、")}
        {receipt.card.taskId && <> · <Link to={workbenchTaskPath(receipt.card.taskId, cardKind(receipt.card)) + "&materials=1"}>查看任务资料</Link></>}
      </>} />;
  }

  const issue = !bridge ? "请在 DeepChat 桌面版加入论文。" :
    !papers.length ? "请先选择 GitHub 仓库里的 PDF 论文。" :
    papers.length > 6 ? "一次可加入六篇论文，请在资料页重新选择。" :
    tasks.error ? tasks.error :
    !cards.length && tasks.data ? "未找到匹配且可编辑的任务。请打开对应的在办任务，核对标题和权限后重试。" : "";

  return <Alert type={issue ? "warning" : "info"} showIcon closable={!busy} onClose={onClose}
    message={issue || "确认论文和任务"}
    description={issue ? (tasks.error ? <Button size="small" onClick={() => void tasks.refresh()}>重试</Button> : undefined) : <>
      <ul>{papers.map(paper => <li key={paper.path}>{paper.path}</li>)}</ul>
      <Space wrap>
        {cards.length > 1 ? <Select aria-label="选择要加入论文的任务" placeholder="请选择具体任务"
          style={{ minWidth: 200 }} value={task?.id} disabled={busy}
          onChange={id => setPickedTask({ scope, id })}
          options={cards.map(card => ({ value: card.id,
            label: `${card.title} · ${card.owner.displayName}${(titleCounts.get(card.title) ?? 0) > 1 ? ` · ${card.taskId?.slice(-6)}` : ""}` }))} /> :
          <span>{task?.title ?? "正在查找任务…"}</span>}
        <Button size="small" type="primary" loading={busy}
          disabled={!task || !ready}
          onClick={() => void confirm()}>确认加入任务资料</Button>
      </Space>
      {progress?.error && <p role="alert">{progress.error}</p>}
    </>} />;
}
