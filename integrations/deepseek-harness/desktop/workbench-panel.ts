export const workbenchPanelLabels = {
  "research-documents": "文档写作",
  "research-proposals": "项目书",
  "research-slides": "PPT 工作台",
  "research-papers": "论文管理",
  "research-literature": "文献",
  "research-ip": "专利与软著",
  "research-ccf": "CCF 截稿",
  "research-contests": "竞赛",
  "research-competitions": "科研竞赛",
  "research-servers": "服务器",
} as const;

export type WorkbenchPanelId = keyof typeof workbenchPanelLabels;

export type WorkbenchPanelSnapshot = {
  revision: number;
  accountId?: string;
  panelId?: WorkbenchPanelId;
};

export function allowedWorkbenchPanel(id: unknown): WorkbenchPanelId | undefined {
  return typeof id === "string" && Object.prototype.hasOwnProperty.call(workbenchPanelLabels, id)
    ? id as WorkbenchPanelId
    : undefined;
}
