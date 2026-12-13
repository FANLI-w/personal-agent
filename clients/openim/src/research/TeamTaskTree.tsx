import "./team-task-tree.scss";
import {
  DownOutlined,
  FileTextOutlined,
  FolderOutlined,
  MinusOutlined,
  NodeIndexOutlined,
  PlusOutlined,
  RightOutlined,
} from "@ant-design/icons";
import { Alert, Button, Dropdown } from "antd";
import {
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
} from "react";
import type {
  ResearchWorkspaceRow,
  TeamTaskNodeModel,
} from "@research-agent-platform/contracts";
import { isFullTask, teamDeadline, teamTaskStatus } from "./research-team";
import { taskDate, taskDeadline } from "./TaskWeekSchedule";
import {
  filterTeamTaskForest,
  teamNodeLabel,
  teamTaskForest,
  teamTaskSearchText,
  type TeamTaskBranch,
} from "./team-task-tree";
import {
  TeamNodeCreate,
  TeamTaskNodeEditor,
  TeamTaskPlacement,
  type TeamNodeCreation,
} from "./TeamTaskNodeEditor";
import { workspaceStatusLabel } from "./workspace-labels";

type BranchControls = {
  rows: Map<string, ResearchWorkspaceRow>;
  people: Map<string, string>;
  closed: ReadonlySet<string>;
  selectedTask?: string;
  onToggle: (id: string) => void;
  onOpen: (node: TeamTaskNodeModel) => void;
  onCreate: (creation: TeamNodeCreation) => void;
  onMove: (id: string) => void;
};

const kindIcons = {
  direction: <NodeIndexOutlined aria-hidden />,
  project: <FolderOutlined aria-hidden />,
  task: <FileTextOutlined aria-hidden />,
};

const nodeKinds = Object.entries(teamNodeLabel).map(([key, label]) => ({
  key,
  label: `新建${label}`,
}));

function TaskCardMetadata({
  row,
  draft,
  people,
}: {
  row?: ResearchWorkspaceRow;
  draft?: TeamTaskNodeModel["draft"];
  people: Map<string, string>;
}) {
  const task = row?.task;
  const status = task ? teamTaskStatus(task) : draft ? "draft" : "unavailable";
  const statusLabel = task?.allowedActions.includes("claim")
    ? "待认领"
    : (
        {
          ready: "待开始",
          in_review: "待验收",
          changes_requested: "待修改",
          draft: "草稿",
          unavailable: "状态待读取",
        } as Record<string, string>
      )[status] ||
      workspaceStatusLabel[status] ||
      status;
  const memberId =
    row?.acceptedAssignment?.memberId ||
    row?.pendingInvitation?.memberId ||
    (task && isFullTask(task) ? task.leadId : draft?.memberId);
  const due = draft?.deadline;
  const date = task
    ? taskDeadline(task.schedule)
    : due
    ? due.kind === "date"
      ? due.date
      : taskDate(due.at)
    : undefined;
  return (
    <div className="team-tree-node-meta">
      <span className="team-tree-node-status" data-status={status}>
        {statusLabel}
      </span>
      {(memberId || date) && (
        <span className="team-tree-node-byline">
          {memberId && (
            <span title={people.get(memberId)}>
              {people.get(memberId) || "成员待读取"}
            </span>
          )}
          {date && (
            <time
              dateTime={date}
              title={task ? teamDeadline(task).label : `截止 ${date}`}
            >
              {date}
            </time>
          )}
        </span>
      )}
    </div>
  );
}

function TreeBranch({
  branch,
  controls,
}: {
  branch: TeamTaskBranch;
  controls: BranchControls;
}) {
  const { node, children } = branch;
  const leaf = node.kind === "task";
  const open = children.length > 0 && !controls.closed.has(node.id);
  const row = node.taskId ? controls.rows.get(node.taskId) : undefined;
  return (
    <li className="team-tree-branch">
      <article
        className={`team-tree-node is-${node.kind}`}
        aria-current={
          Boolean(node.taskId && node.taskId === controls.selectedTask) || undefined
        }
      >
        <div className="team-tree-node-head">
          <span className="team-tree-node-kind">
            {kindIcons[node.kind]}
            {node.kind === "direction" && !node.parentId
              ? "主方向"
              : teamNodeLabel[node.kind]}
          </span>
          <div className="team-tree-node-tools">
            {children.length > 0 && (
              <button
                type="button"
                className="team-tree-icon"
                aria-expanded={open}
                aria-controls={open ? `team-tree-children-${node.id}` : undefined}
                aria-label={`${open ? "收起" : "展开"} ${node.title}`}
                title={open ? "收起下级" : "展开下级"}
                onClick={() => controls.onToggle(node.id)}
              >
                {open ? <DownOutlined aria-hidden /> : <RightOutlined aria-hidden />}
              </button>
            )}
            {!leaf && (
              <Dropdown
                trigger={["click"]}
                menu={{
                  items: nodeKinds,
                  onClick: ({ key }) =>
                    controls.onCreate({
                      kind: key as TeamTaskNodeModel["kind"],
                      parentId: node.id,
                    }),
                }}
              >
                <button
                  type="button"
                  className="team-tree-icon"
                  aria-label={`在 ${node.title} 下新建`}
                  title="新建下级"
                >
                  <PlusOutlined aria-hidden />
                </button>
              </Dropdown>
            )}
            {leaf && node.taskId && node.canEdit && (
              <button
                type="button"
                className="team-tree-icon"
                aria-label={`移动 ${node.title}`}
                title="移动任务"
                onClick={() => controls.onMove(node.id)}
              >
                <NodeIndexOutlined aria-hidden />
              </button>
            )}
          </div>
        </div>
        <button
          type="button"
          className="team-tree-node-title"
          title={node.title}
          onClick={() => controls.onOpen(node)}
        >
          {node.title}
        </button>
        {leaf && (
          <TaskCardMetadata row={row} draft={node.draft} people={controls.people} />
        )}
      </article>
      {open && (
        <ul
          className="team-tree-children"
          id={`team-tree-children-${node.id}`}
          aria-label={`${node.title} 的下级`}
        >
          {children.map((child) => (
            <TreeBranch key={child.node.id} branch={child} controls={controls} />
          ))}
        </ul>
      )}
    </li>
  );
}

type TeamTaskTreeProps = {
  labId: string;
  actorId: string;
  data?: { nodes: TeamTaskNodeModel[]; truncated: boolean };
  rows: ResearchWorkspaceRow[];
  matchingRows: Map<string, ResearchWorkspaceRow>;
  people: Map<string, string>;
  search: string;
  parentId?: string;
  draftMatches: (node: TeamTaskNodeModel) => boolean;
  filterTasks: boolean;
  selectedTask?: string;
  rootCreationRequested?: TeamTaskNodeModel["kind"];
  onRootCreationHandled: () => void;
  onOpenTask: (id: string, detail: true) => void;
  onRefresh: () => void;
  rowsTruncated: boolean;
};

const noNodes: TeamTaskNodeModel[] = [];
const noClosedNodes: ReadonlySet<string> = new Set();

export function TeamTaskTree({
  labId,
  actorId,
  data,
  rows,
  matchingRows,
  people,
  search,
  parentId,
  draftMatches,
  filterTasks,
  selectedTask,
  rootCreationRequested,
  onRootCreationHandled,
  onOpenTask,
  onRefresh,
  rowsTruncated,
}: TeamTaskTreeProps) {
  const nodes = data?.nodes || noNodes;
  const byId = useMemo(() => new Map(nodes.map((node) => [node.id, node])), [nodes]);
  const byTaskId = useMemo(
    () => new Map(rows.map((row) => [row.task.id, row])),
    [rows],
  );
  const placedIds = useMemo(() => new Set(nodes.map((node) => node.taskId)), [nodes]);
  const forest = useMemo(() => teamTaskForest(nodes), [nodes]);
  const rootCreation = useRef(onRootCreationHandled);
  rootCreation.current = onRootCreationHandled;
  const [creation, setCreation] = useState<TeamNodeCreation>();
  const [editingId, setEditingId] = useState<string>();
  const [placingId, setPlacingId] = useState<string>();
  const [zoom, setZoom] = useState(100);
  const viewport = useRef<HTMLDivElement>(null);
  const [collapse, setCollapse] = useState<{ filterKey: string; ids: Set<string> }>();
  const filterKey = JSON.stringify([search, parentId, filterTasks]);
  const closed = collapse?.filterKey === filterKey ? collapse.ids : noClosedNodes;
  useEffect(() => {
    if (rootCreationRequested) {
      setCreation({ parentId: null, kind: rootCreationRequested });
      rootCreation.current();
    }
  }, [rootCreationRequested]);
  const roots = filterTeamTaskForest(forest, {
    rows: matchingRows,
    search,
    parentId,
    draftMatches,
    filterTasks,
  });
  const unplaced =
    data && !data.truncated && !parentId
      ? rows.filter(
          (row) =>
            !placedIds.has(row.task.id) &&
            matchingRows.has(row.task.id) &&
            (!search || teamTaskSearchText(row).includes(search)),
        )
      : [];
  const editing = editingId ? byId.get(editingId) : undefined;
  const placing = placingId ? byTaskId.get(placingId) : undefined;
  const onChanged = (node: TeamTaskNodeModel) => {
    if (node.parentId && closed.has(node.parentId)) {
      const ids = new Set(closed);
      ids.delete(node.parentId);
      setCollapse({ filterKey, ids });
    }
    onRefresh();
  };
  const controls: BranchControls = {
    rows: byTaskId,
    people,
    selectedTask,
    closed,
    onCreate: setCreation,
    onMove: setEditingId,
    onOpen: (node) => {
      if (node.taskId) onOpenTask(node.taskId, true);
      else setEditingId(node.id);
    },
    onToggle: (id) => {
      const ids = new Set(closed);
      if (ids.has(id)) ids.delete(id);
      else ids.add(id);
      setCollapse({ filterKey, ids });
    },
  };
  const hasTree = roots.length > 0;
  const hasUnplaced = unplaced.length > 0;
  const filtered = Boolean(parentId || search || filterTasks);
  // Start with the whole tree when a readable zoom level fits the viewport.
  useLayoutEffect(() => {
    const canvas = viewport.current;
    if (!canvas || canvas.scrollWidth <= canvas.clientWidth) return;
    const ratio = canvas.clientWidth / canvas.scrollWidth;
    setZoom((level) => Math.max(85, Math.floor((level * ratio) / 5) * 5));
  }, [hasTree]);
  useLayoutEffect(() => {
    const canvas = viewport.current;
    if (canvas) canvas.scrollLeft = (canvas.scrollWidth - canvas.clientWidth) / 2;
  }, [hasTree, zoom]);
  return (
    <>
      {data?.truncated && (
        <Alert type="warning" message="当前只显示已读取的任务树节点。" />
      )}
      {hasTree && (
        <>
          <div className="team-tree-zoom" aria-label="任务树缩放">
            <Button
              size="small"
              type="text"
              icon={<MinusOutlined />}
              aria-label="缩小任务树"
              disabled={zoom <= 70}
              onClick={() => setZoom((value) => Math.max(70, value - 10))}
            />
            <Button
              size="small"
              type="text"
              onClick={() => setZoom(100)}
              aria-label="重置任务树缩放"
            >
              {zoom}%
            </Button>
            <Button
              size="small"
              type="text"
              icon={<PlusOutlined />}
              aria-label="放大任务树"
              disabled={zoom >= 130}
              onClick={() => setZoom((value) => Math.min(130, value + 10))}
            />
          </div>
          <div
            className="team-tree-viewport"
            ref={viewport}
            tabIndex={0}
            role="region"
            aria-label="任务树，可横向滚动"
          >
            <ul
              className="team-tree-forest"
              style={{ "--team-tree-zoom": zoom / 100 } as CSSProperties}
              aria-label="任务树根节点"
            >
              {roots.map((branch) => (
                <TreeBranch key={branch.node.id} branch={branch} controls={controls} />
              ))}
            </ul>
          </div>
        </>
      )}
      {hasUnplaced && (
        <section className="team-tree-unplaced" aria-label="未归类任务">
          <h2>未归类任务</h2>
          <div className="team-tree-unplaced-grid">
            {unplaced.map((row) => (
              <article className="team-tree-node is-task" key={row.task.id}>
                <div className="team-tree-node-head">
                  <span className="team-tree-node-kind">{kindIcons.task}任务</span>
                  {isFullTask(row.task) && row.task.initiatorId === actorId && (
                    <button
                      type="button"
                      className="team-tree-icon"
                      aria-label={`归类 ${row.task.title}`}
                      title="归类任务"
                      onClick={() => setPlacingId(row.task.id)}
                    >
                      <NodeIndexOutlined aria-hidden />
                    </button>
                  )}
                </div>
                <button
                  type="button"
                  className="team-tree-node-title"
                  title={row.task.title}
                  onClick={() => onOpenTask(row.task.id, true)}
                >
                  {row.task.title}
                </button>
                <TaskCardMetadata row={row} people={people} />
              </article>
            ))}
          </div>
        </section>
      )}
      {data && !hasTree && !hasUnplaced && !data.truncated && !rowsTruncated && (
        <div className="team-tree-empty">
          <NodeIndexOutlined aria-hidden />
          <h2>{filtered ? "没有符合当前筛选的节点" : "还没有任务树节点"}</h2>
          {!filtered && (
            <Button
              type="primary"
              icon={<PlusOutlined aria-hidden />}
              onClick={() => setCreation({ parentId: null, kind: "direction" })}
            >
              新建方向
            </Button>
          )}
        </div>
      )}
      {creation && (
        <TeamNodeCreate
          labId={labId}
          nodes={nodes}
          creation={creation}
          onClose={() => setCreation(undefined)}
          onChanged={onChanged}
        />
      )}
      {editing && (
        <TeamTaskNodeEditor
          key={editing.id}
          labId={labId}
          actorId={actorId}
          node={editing}
          nodes={nodes}
          people={people}
          onClose={() => setEditingId(undefined)}
          onChanged={onChanged}
          onRefresh={onRefresh}
          onActivate={(id) => onOpenTask(id, true)}
        />
      )}
      {placing && (
        <TeamTaskPlacement
          key={placing.task.id}
          labId={labId}
          nodes={nodes}
          row={placing}
          onClose={() => setPlacingId(undefined)}
          onChanged={onChanged}
        />
      )}
    </>
  );
}
