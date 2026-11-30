import { useEffect, useSyncExternalStore } from "react";

import { hasAssistantWorkbenchJobs, subscribeServiceVersion } from "./service-version";
import { useResearchStore } from "./store";

const pollIntervalMs = 10_000;

export function AssistantWorkbenchBridge() {
  const supported = useSyncExternalStore(
    subscribeServiceVersion,
    hasAssistantWorkbenchJobs,
    () => false,
  );
  const memberId = useResearchStore((state) => state.actor?.member.id);
  const sessionActorId = useResearchStore((state) => state.sessionActorId);
  const generation = useResearchStore((state) => state.generation);

  useEffect(() => {
    const run = window.electronAPI?.localDsh?.runPendingAssistantWorkbenchJobs;
    if (!supported || !run || !memberId || sessionActorId !== memberId) return;

    let active = true;
    let timer: ReturnType<typeof setTimeout>;
    const poll = async () => {
      const state = useResearchStore.getState();
      if (
        !active ||
        state.generation !== generation ||
        state.sessionActorId !== memberId ||
        state.actor?.member.id !== memberId
      )
        return;
      try {
        await run(memberId);
      } catch {
        // The main process owns execution and the task records any durable failure.
      } finally {
        if (active) timer = setTimeout(() => void poll(), pollIntervalMs);
      }
    };
    void poll();
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [supported, memberId, sessionActorId, generation]);
  return null;
}
