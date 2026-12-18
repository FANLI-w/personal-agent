import type { WorkbenchCard } from "@research-agent-platform/contracts";
import type { TeamLibrarySnapshot } from "@/types/teamLibrary";

export const canUseMaterials = (card: WorkbenchCard) =>
  !!card.taskId &&
  !card.summaryOnly &&
  card.source !== "followup" &&
  card.category !== "completed" &&
  card.allowedActions.some((a) => ["run", "submit"].includes(a));

export type LibraryNavigation = {
  scope: string;
  revision: string;
  mode: "tree" | "catalog";
  directory: string;
  path: string;
  entryId: string;
};

/** Selections are tied to repository identity and revision. */
export function libraryNavigation(
  snapshot: TeamLibrarySnapshot | undefined,
  snapshotScope: string,
  navigation: LibraryNavigation | undefined,
  { project, purpose, query }: { project: string; purpose: string; query: string },
) {
  const nav =
    navigation?.scope === snapshotScope && navigation.revision === snapshot?.revision
      ? navigation
      : {
          scope: snapshotScope,
          revision: snapshot?.revision || "",
          mode: "tree" as const,
          directory: "",
          path: "",
          entryId: "",
        };
  const tree = snapshot?.tree;
  const treeRows = tree
    ?.filter((item) => {
      const prefix = nav.directory ? nav.directory + "/" : "";
      return (
        item.path.startsWith(prefix) &&
        !item.path.slice(prefix.length).includes("/") &&
        item.path !== nav.directory
      );
    })
    .slice()
    .sort(
      (a, b) =>
        Number(b.kind === "folder") - Number(a.kind === "folder") ||
        a.path.localeCompare(b.path, "zh-CN"),
    );
  const selectedFile =
    nav.mode === "tree" ? tree?.find((item) => item.path === nav.path) : undefined;
  const entries = snapshot?.manifest.entries || [];
  const visible = entries.filter(
    (e) =>
      (!project || e.projectId === project) &&
      (!purpose || e.purpose === purpose) &&
      (!query ||
        [e.name, e.summary, e.maintainer].some((s) =>
          s.toLowerCase().includes(query.toLowerCase()),
        )),
  );
  const entry =
    nav.mode === "catalog"
      ? visible.find((e) => e.id === nav.entryId)
      : selectedFile?.kind === "file"
      ? entries.find(
          (e) => e.source.kind === "git" && e.source.path === selectedFile.path,
        )
      : undefined;
  const selectedName = entry?.name || selectedFile?.path.split("/").pop() || "";
  const revision = snapshot?.revision;
  const gitPath = entry?.source.kind === "git" ? entry.source.path
    : selectedFile?.kind === "file" ? selectedFile.path : undefined;
  return { nav, tree, treeRows, selectedFile, entries, visible, entry, selectedName, revision, gitPath };
}
