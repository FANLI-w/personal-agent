import { contextBridge, ipcRenderer, webUtils } from "electron";
import type { WorkbenchMaterialBridge } from "../../src/types/dshWorkbenchMaterials";
import type { WorkbenchLiteratureBridge } from "../../src/types/dshWorkbenchLiterature";

// Match DSH rc.3's desktop extension points. Keep this preload separate from
// DeepChat's application preload: the DSH document receives no app IPC or Node API.
if (process.isMainFrame && location.protocol === "http:" && location.hostname === "127.0.0.1") {
  contextBridge.exposeInMainWorld("__DSH_HOST_PATHS__", {
    // Use the same native File resolver as DSH Desktop. Synthetic browser Files
    // have no host path and retain DSH's attachment upload (as do images).
    pathFor: (file: File) => file instanceof File ? webUtils.getPathForFile(file) : "",
  });
  contextBridge.exposeInMainWorld("__DSH_DIRECTORY_PICKER__", {
    pick: () => ipcRenderer.invoke("local-dsh-pick-directory"),
  });
  const fromUser = <T>(read: () => Promise<T>) => navigator.userActivation?.isActive
    ? read()
    : Promise.reject(new Error("请从工作台中手动选择资料。"));
  const materials: WorkbenchMaterialBridge = {
    list: ({ kind, extensions }) => fromUser(() => ipcRenderer.invoke("dsh-workbench-materials-list", { kind, extensions })),
    read: ({ kind, id }) => fromUser(() => ipcRenderer.invoke("dsh-workbench-materials-read", { kind, id })),
    readMany: ({ selections }) => fromUser(() => ipcRenderer.invoke("dsh-workbench-materials-read-many", { selections })),
  };
  contextBridge.exposeInMainWorld("__DSH_WORKBENCH_MATERIALS__", materials);
  const literature: WorkbenchLiteratureBridge = {
    canRefresh: true,
    listRecommendations: (options) =>
      ipcRenderer.invoke("dsh-workbench-literature-recommendations", options?.refresh === true),
  };
  contextBridge.exposeInMainWorld("__DSH_WORKBENCH_LITERATURE__", literature);
  contextBridge.exposeInMainWorld("__DSH_WORKBENCH_PANEL__", {
    report: (id: unknown) => ipcRenderer.invoke("dsh-workbench-panel-report",
      typeof id === "string" && /^research-[a-z-]{1,40}$/.test(id) ? id : null),
  });
  contextBridge.exposeInMainWorld("__DSH_ASSISTANT_COMPOSER__", {
    saveDraft: (sessionId: string, token: string, revision: number, value: string, changedAt: number) =>
      ipcRenderer.invoke("dsh-assistant-composer-draft", sessionId, token, revision, value, changedAt),
  });
  contextBridge.exposeInMainWorld("__DSH_HTML_DELIVERY__", {
    describe: (sessionId: string, endSeq: number) => ipcRenderer.invoke("dsh-html-delivery", sessionId, endSeq, false),
    preview: (sessionId: string, endSeq: number) => fromUser(() => ipcRenderer.invoke("dsh-html-delivery", sessionId, endSeq, true)),
    describeSource: (sessionId: string, inputSeq: number) => ipcRenderer.invoke("dsh-html-source", sessionId, inputSeq, false),
    previewSource: (sessionId: string, inputSeq: number) => fromUser(() => ipcRenderer.invoke("dsh-html-source", sessionId, inputSeq, true)),
  });
  contextBridge.exposeInMainWorld("__DSH_ASSISTANT_DAYS__", {
    root: () => ipcRenderer.invoke("dsh-assistant-days-root"),
    record: (date: string) => fromUser(() => ipcRenderer.invoke("dsh-assistant-day-record", date)),
  });
  ipcRenderer.on("dsh-html-delivery-ready", (_event, value) => {
    window.dispatchEvent(new CustomEvent("dsh-html-delivery-ready", { detail: value }));
  });
  for (const channel of ["dsh-assistant-composer-files", "dsh-assistant-composer-clear"])
    ipcRenderer.on(channel, (_event, value) => {
      window.dispatchEvent(new CustomEvent(channel, { detail: value }));
    });
  ipcRenderer.on("dsh-workbench-panel-request", () => {
    window.dispatchEvent(new Event("dsh-workbench-panel-request"));
  });
  ipcRenderer.on("dsh-workbench-literature-reset", () => {
    window.dispatchEvent(new Event("dsh-workbench-literature-reset"));
  });
}
