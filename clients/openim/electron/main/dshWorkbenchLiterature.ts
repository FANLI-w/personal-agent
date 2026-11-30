import { randomUUID } from "node:crypto";
import { ipcMain, type IpcMainInvokeEvent } from "electron";
import type { WorkbenchLiteratureFeed } from "../../src/types/dshWorkbenchLiterature";
import type { dshAccount } from "./localDshAccount";

const { assistantLiteratureRoutes, LiteratureRecommendationFeed, WorkbenchLiteratureRecommendationFeed } =
  require("./localDshRuntime") as typeof import("../../../../integrations/deepseek-harness/desktop/local-runtime");
const unavailable: WorkbenchLiteratureFeed = { source: "unavailable", directions: [], items: [] };

type Connection = {
  account: Awaited<ReturnType<typeof dshAccount>>;
  valid: () => Promise<void>;
  revoke: () => void;
  signal: AbortSignal;
};

type FeedResponse = { status?: number; data?: unknown };

async function requestFeed(
  { account, signal, valid, revoke }: Connection,
  route: { path: string; method: "GET" | "POST" },
) {
  signal.throwIfAborted();
  const refresh = route.method === "POST";
  const result = await new Promise<FeedResponse>((resolve) => {
    const request = account.request(route.path, route.method);
    request.setHeader("Accept", "application/json");
    request.setHeader("Cache-Control", "no-cache");
    if (refresh) {
      request.setHeader("Content-Type", "application/json");
      request.setHeader("X-CSRF-Token", account.csrf);
      request.setHeader("Idempotency-Key", randomUUID());
    }
    const chunks: Buffer[] = [];
    let size = 0;
    let finished = false;
    const finish = (response: FeedResponse, abort = false) => {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      signal.removeEventListener("abort", fail);
      if (abort) request.abort();
      resolve(response);
    };
    const fail = () => finish({}, true);
    const timer = setTimeout(fail, refresh ? 35000 : 10000);
    signal.addEventListener("abort", fail, { once: true });
    request.on("error", fail);
    request.on("response", (response) => {
      response.on("error", fail);
      if (finished) return;
      if (response.statusCode !== 200) {
        finish({ status: response.statusCode }, true);
        return;
      }
      response.on("data", (chunk: Buffer) => {
        if (finished) return;
        size += chunk.length;
        if (size > 12 * 1024 * 1024) fail();
        else chunks.push(chunk);
      });
      response.on("end", () => {
        if (finished) return;
        try {
          finish({ status: 200, data: JSON.parse(Buffer.concat(chunks).toString("utf8"))?.data });
        } catch { fail(); }
      });
    });
    request.end(refresh ? "{}" : undefined);
  });
  await valid();
  if (result.status === 401 || result.status === 403) {
    revoke();
    throw Error("DeepChat 登录已失效，请重新登录。");
  }
  return result;
}

function withRefreshStatus(
  feed: WorkbenchLiteratureFeed,
  reason: "refresh_unsupported" | "refresh_busy",
): WorkbenchLiteratureFeed {
  return { ...feed, reason, ...((feed.updatedAt || feed.items.length) && { stale: true }) };
}

export function registerDshWorkbenchLiteratureBridge(
  connect: (event: IpcMainInvokeEvent, requireActivePage: boolean) => Promise<Connection>,
) {
  const {
    assistantLiteratureRecommendations,
    workbenchLiteratureRecommendations,
    refreshWorkbenchLiteratureRecommendations,
  } = assistantLiteratureRoutes;
  ipcMain.handle("dsh-workbench-literature-recommendations", async (event, value: unknown): Promise<WorkbenchLiteratureFeed> => {
    try {
      const refresh = value === true;
      const connection = await connect(event, refresh);
      const initial = await requestFeed(
        connection, refresh ? refreshWorkbenchLiteratureRecommendations : workbenchLiteratureRecommendations,
      );
      const legacy = initial.status === 404 || initial.status === 405;
      const busy = refresh && initial.status === 429;
      let response = initial;
      if (legacy) response = await requestFeed(connection, assistantLiteratureRecommendations);
      if (busy) response = await requestFeed(connection, workbenchLiteratureRecommendations);
      const feed = (legacy ? LiteratureRecommendationFeed : WorkbenchLiteratureRecommendationFeed).safeParse(response.data);
      let result = unavailable;
      if (feed.success) {
        const { source, directions, updatedAt } = feed.data;
        const papers: WorkbenchLiteratureFeed["items"] = feed.data.items;
        result = {
          source, directions,
          items: papers.map(({ id, title, authors, reason, summary, published }) => ({
            id, title, authors,
            ...(reason !== undefined && { reason }),
            ...(summary !== undefined && { summary }),
            ...(published !== undefined && { published }),
          })),
          ...(updatedAt !== undefined && { updatedAt }),
          ...("stale" in feed.data && feed.data.stale !== undefined && { stale: feed.data.stale }),
          ...("reason" in feed.data && feed.data.reason !== undefined && { reason: feed.data.reason }),
        };
      }
      if (refresh && legacy) return withRefreshStatus(result, "refresh_unsupported");
      if (busy) return withRefreshStatus(result, "refresh_busy");
      return result;
    } catch {
      return unavailable;
    }
  });
}
