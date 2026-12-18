import { Alert, Button } from "antd";
import { useState } from "react";
import type {
  TaskChainContentRef,
  TaskChainDetail,
  TaskChainDisplayStatus,
  TaskChainIndex,
  TaskChainStatusCounts,
} from "@research-agent-platform/contracts";
import { researchApi } from "./api";
import { useResearchRead } from "./useResearchRead";
import "./personal-memory.scss";

const statusLabel: Record<TaskChainDisplayStatus, string> = {
  pending: "待开始",
  active: "进行中",
  blocked: "阻塞",
  in_review: "待审阅",
  changes_requested: "待修改",
  completed: "已完成",
  cancelled: "已取消",
};

const rawStatusLabel: Record<string, string> = {
  proposed: "待开始",
  unassigned: "待承接",
  awaiting_acceptance: "待承接",
  ready: "待开始",
  in_progress: "进行中",
  running: "进行中",
  in_review: "待审阅",
  awaiting_review: "待审阅",
  changes_requested: "待修改",
  completed: "已完成",
  cancelled: "已取消",
};

const countKeys: [keyof TaskChainStatusCounts, string][] = [
  ["pending", "待开始"],
  ["active", "进行中"],
  ["blocked", "阻塞"],
  ["inReview", "待审阅"],
  ["changesRequested", "待修改"],
  ["completed", "已完成"],
  ["cancelled", "已取消"],
];

const contentKindLabel: Record<TaskChainContentRef["kind"], string> = {
  deliverable: "交付",
  artifact: "附件",
  review: "评审",
  task_event: "任务事件",
  change_proposal: "变更",
  message: "结果",
};

const localTime = (value: string) => new Date(value).toLocaleString("zh-CN");

function statusSummary(counts: TaskChainStatusCounts) {
  const parts = countKeys
    .filter(([key]) => counts[key] > 0)
    .map(([key, label]) => `${label} ${counts[key]}`);
  return parts.length ? parts.join(" · ") : "暂无节点";
}

function PointList({ chain, nodeId }: { chain: TaskChainDetail; nodeId: string }) {
  const points = chain.route.points.filter((point) => point.nodeRef === nodeId);
  if (!points.length) return <p className="habit-row-meta">暂无记录点。</p>;
  return (
    <ol className="task-chain-points">
      {points.map((point) => {
        const transition =
          point.fromStatus !== point.toStatus && (point.fromStatus || point.toStatus)
            ? `${rawStatusLabel[point.fromStatus ?? ""] ?? point.fromStatus ?? ""} → ${
                rawStatusLabel[point.toStatus ?? ""] ?? point.toStatus ?? ""
              }`
            : null;
        return (
          <li key={point.id}>
            <p>{point.detail}</p>
            <p className="habit-row-meta">
              {localTime(point.occurredAt)}
              {transition ? ` · ${transition}` : ""}
              {point.actorId ? ` · 操作者 ${point.actorId}` : ""}
            </p>
            {point.contentRefs?.length ? (
              <ul className="task-chain-content-refs">
                {point.contentRefs.map((ref) => (
                  <li key={`${ref.kind}:${ref.id}:${ref.version ?? ""}`}>
                    {contentKindLabel[ref.kind]}
                    {ref.label ? `：${ref.label}` : ""}
                  </li>
                ))}
              </ul>
            ) : null}
          </li>
        );
      })}
    </ol>
  );
}

function TaskChainDetailView({ id }: { id: string }) {
  const detail = useResearchRead(
    async (signal) => {
      const result = await researchApi("taskChain", { signal, params: { id } });
      if (result.data.id !== id) throw new Error("返回的任务链与当前选择不符。");
      return result.data;
    },
    `task-chain:${id}`,
  );
  if (detail.error) {
    return (
      <Alert
        type="error"
        showIcon
        message={detail.error}
        action={
          <Button size="small" onClick={() => void detail.refresh()}>
            重试读取
          </Button>
        }
      />
    );
  }
  if (!detail.data) {
    return (
      <p role="status" className="habit-row-meta">
        正在读取任务链…
      </p>
    );
  }
  const chain = detail.data;
  const nodeTitle = new Map(chain.route.nodes.map((node) => [node.id, node.title]));
  const edgeText = chain.route.edges
    .map((edge) => `${nodeTitle.get(edge.from) ?? edge.from} → ${nodeTitle.get(edge.to) ?? edge.to}`)
    .join("；");
  return (
    <div className="task-chain-detail" aria-label="任务链详情">
      {chain.header.goal ? <p className="task-chain-goal">{chain.header.goal}</p> : null}
      <p className="habit-row-meta">
        {statusSummary(chain.header.statusCounts)} · 更新 {localTime(chain.header.updatedAt)}
      </p>
      {edgeText ? <p className="habit-row-meta">依赖：{edgeText}</p> : null}
      {chain.route.nodes.map((node) => (
        <details key={node.id} className="task-chain-node">
          <summary>
            <strong>{node.title}</strong> · {statusLabel[node.displayStatus]}
            {node.summaryOnly ? " · 摘要" : ""}
          </summary>
          {node.summaryOnly ? (
            <p className="habit-row-meta">当前账号仅有摘要权限，节点详情和历史记录不展示。</p>
          ) : (
            <>
              {node.dependsOn.length ? (
                <p className="habit-row-meta">
                  依赖任务：{node.dependsOn.map((taskId) => nodeTitle.get(taskId) ?? taskId).join("、")}
                </p>
              ) : null}
              <PointList chain={chain} nodeId={node.id} />
            </>
          )}
        </details>
      ))}
    </div>
  );
}

function TaskChainBrowser() {
  const [selected, setSelected] = useState<string>();
  const list = useResearchRead(
    async (signal) => (await researchApi("taskChains", { signal, query: { limit: 100 } })).data,
    "task-chains",
  );
  return (
    <div className="task-chain-browser">
      {list.error ? (
        <Alert
          type="error"
          showIcon
          message={list.error}
          action={
            <Button size="small" onClick={() => void list.refresh()}>
              重试读取
            </Button>
          }
        />
      ) : null}
      {!list.data && !list.error ? (
        <p role="status" className="habit-row-meta">
          正在读取任务链…
        </p>
      ) : null}
      {list.data && !list.data.length ? (
        <p className="habit-row-meta">当前账号还没有可查看的任务链。</p>
      ) : null}
      {list.data?.map((chain: TaskChainIndex) => {
        const open = selected === chain.id;
        return (
          <article key={chain.id} className="assistant-habit-row task-chain-row">
            <strong>{chain.header.title ?? (chain.scope === "lab" ? "科研计划任务链" : "个人任务链")}</strong>
            <span className="text-xs text-slate-500"> · {chain.scope === "lab" ? "团队计划" : "个人任务"}</span>
            <p className="habit-row-meta">{statusSummary(chain.header.statusCounts)}</p>
            <p className="habit-row-meta">最近更新 {localTime(chain.header.updatedAt)}</p>
            <div className="topic-actions">
              <Button
                size="small"
                aria-expanded={open}
                onClick={() => setSelected(open ? undefined : chain.id)}
              >
                {open ? "收起路线" : "查看路线"}
              </Button>
            </div>
            {open ? <TaskChainDetailView id={chain.id} /> : null}
          </article>
        );
      })}
    </div>
  );
}

export function TaskChainPanel() {
  const [open, setOpen] = useState(false);
  return (
    <section className="task-chain-card" aria-label="任务链（只读）">
      <div className="task-chain-card-heading">
        <div>
          <h4>任务链（只读）</h4>
          <p className="habit-row-meta">查看当前账号有权读取的科研计划与个人工作任务记录。</p>
        </div>
        <Button size="small" aria-expanded={open} onClick={() => setOpen(!open)}>
          {open ? "收起任务链" : "查看任务链"}
        </Button>
      </div>
      {open ? <TaskChainBrowser /> : null}
    </section>
  );
}
