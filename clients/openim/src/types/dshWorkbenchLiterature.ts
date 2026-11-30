import type { LiteratureRecommendationItem, WorkbenchLiteratureRecommendationFeed } from "@research-agent-platform/contracts";

export type WorkbenchLiteratureFeed = Pick<WorkbenchLiteratureRecommendationFeed, "source" | "directions" | "updatedAt" | "stale"> & {
  items: Pick<LiteratureRecommendationItem, "id" | "title" | "authors" | "reason" | "summary" | "published">[];
  reason?: WorkbenchLiteratureRecommendationFeed["reason"] | "refresh_unsupported" | "refresh_busy";
};

export type WorkbenchLiteratureBridge = {
  canRefresh?: true;
  listRecommendations(options?: { refresh?: boolean }): Promise<WorkbenchLiteratureFeed>;
};
