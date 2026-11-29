import { createContext, useContext, useLayoutEffect, useMemo, useRef, useSyncExternalStore, type ReactNode } from "react";
import { useLocation } from "react-router-dom";
import { useResearchStore } from "./store";

export type AssistantPageEvidence = { label: string; text: string; citation?: string };

export type AssistantPageReference = {
  kind: "research_file" | "research_collection" | "personal_task" | "research_task" | "arxiv";
  id: string;
  version?: number;
};

export type AssistantPageSelection = { kind: string; id: string; label: string; version?: number; revision?: string; entryId?: string; repository?: string };

export type AssistantPageContext = {
  kind: "library" | "task" | "workbench" | "contact" | "community" | "personal" | "other";
  label: string;
  selection?: AssistantPageSelection;
  selections?: AssistantPageSelection[];
  reference?: AssistantPageReference;
  read?: (question: string, signal: AbortSignal) => Promise<AssistantPageEvidence[]>;
};

type Report = {
  priority: number;
  signature: string;
  context: AssistantPageContext;
};

function createRegistry() {
  const reports = new Map<symbol, Report>();
  const listeners = new Set<() => void>();
  let current: AssistantPageContext | undefined;
  const update = () => {
    let visible: Report | undefined;
    for (const report of reports.values()) {
      if (!visible || report.priority >= visible.priority) visible = report;
    }
    if (current !== visible?.context) {
      current = visible?.context;
      listeners.forEach(notify => notify());
    }
  };
  return {
    report(id: symbol, report: Report) {
      const existing = reports.get(id);
      if (existing?.priority === report.priority && existing.signature === report.signature) return;
      reports.set(id, report);
      update();
    },
    clear(id: symbol) {
      if (reports.delete(id)) update();
    },
    subscribe(notify: () => void) {
      listeners.add(notify);
      return () => { listeners.delete(notify); };
    },
    snapshot: () => current,
  };
}

const PageContextRegistry = createContext<ReturnType<typeof createRegistry> | null>(null);
const emptyRegistry = createRegistry();

export function AssistantPageContextProvider({ children }: { children: ReactNode }) {
  const { key } = useLocation();
  const generation = useResearchStore(state => state.generation);
  const registry = useMemo(createRegistry, [key, generation]);
  return <PageContextRegistry.Provider value={registry}>{children}</PageContextRegistry.Provider>;
}

export function useAssistantPageContext() {
  const registry = useContext(PageContextRegistry) ?? emptyRegistry;
  return useSyncExternalStore(registry.subscribe, registry.snapshot, registry.snapshot);
}

/** Report from the page's own confirmed view state. Detail views can override the parent. */
export function useReportAssistantPageContext(context: AssistantPageContext | undefined, priority = 0) {
  const registry = useContext(PageContextRegistry);
  const id = useRef(Symbol("assistant-page"));
  const reader = useRef(context?.read);
  useLayoutEffect(() => {
    reader.current = context?.read;
    if (!registry) return;
    if (!context) {
      registry.clear(id.current);
      return;
    }
    const { read, ...page } = context;
    registry.report(id.current, {
      priority,
      signature: JSON.stringify([page, Boolean(read)]),
      context: read ? { ...page, read: (question, signal) => reader.current?.(question, signal) ?? Promise.resolve([]) } : page,
    });
  });
  useLayoutEffect(() => {
    const key = id.current;
    return () => registry?.clear(key);
  }, [registry]);
}

export function assistantPageList(label: string, entries: string[], limit = 30): AssistantPageEvidence[] {
  const list = entries.slice(0, limit).map(entry => entry.slice(0, 110));
  if (entries.length > limit) list.push(`仅列出前 ${limit} 项`);
  const rows: AssistantPageEvidence[] = [];
  for (let index = 0; index < list.length; index += 12)
    rows.push({ label, text: list.slice(index, index + 12).join("\n") });
  return rows;
}

export function pageQuestionTerms(question: string) {
  const terms = new Intl.Segmenter("zh", { granularity: "word" }).segment(question.toLocaleLowerCase());
  return [...new Set([...terms].filter(term => term.isWordLike && term.segment.length >= 2).map(term => term.segment))].slice(0, 20);
}

export function assistantTextExcerpt(text: string, question: string, limit = 900) {
  const lower = text.toLocaleLowerCase();
  const hits = pageQuestionTerms(question).map(term => lower.indexOf(term)).filter(index => index >= 0);
  const start = hits.length ? Math.max(0, Math.min(...hits) - 100) : 0;
  const end = Math.min(start + limit, text.length);
  return { text: text.slice(start, end), range: `提取正文字符 ${start}–${end} / ${text.length}` };
}
