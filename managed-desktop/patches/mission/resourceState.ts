import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import type {
  OrchestrationV2ThreadProjection,
  ResourceTelemetryProcess,
} from "@t3tools/contracts";

// This is an age filter, never a process-state test. Only the host can decide
// whether a session is safe to unload, including other threads sharing it.
export function idleMinutes(thread: EnvironmentThreadShell, nowMs: number): number | null {
  if (
    thread.archivedAt != null ||
    thread.activeProviderThreadId == null ||
    thread.latestRun?.status !== "completed" ||
    thread.runtime?.status !== "completed" ||
    thread.runtime.activeRunId != null ||
    thread.hasPendingApprovals ||
    thread.hasPendingUserInput ||
    thread.hasActionableProposedPlan ||
    thread.pendingSubagentRequest != null ||
    thread.blockedOnThreadWait ||
    thread.pendingBackgroundTasks.length > 0 ||
    (thread.pendingGuestMessageCount ?? 0) > 0
  ) return null;
  const completedAt = Date.parse(thread.latestRun.completedAt ?? "");
  if (!Number.isFinite(completedAt) || !Number.isFinite(nowMs) || completedAt > nowMs) return null;
  if (thread.latestUserMessageAt != null && !(Date.parse(thread.latestUserMessageAt) <= completedAt)) {
    return null;
  }
  return Math.floor((nowMs - completedAt) / 60_000);
}

export function providerState(
  projection: Pick<OrchestrationV2ThreadProjection, "thread" | "providerThreads" | "providerSessions">,
): string {
  const provider = projection.providerThreads.find(
    (item) => item.id === projection.thread.activeProviderThreadId,
  );
  if (!provider) return "No active provider thread";
  if (provider.status === "error") return "Provider error";
  if (provider.status === "not_loaded") return "Unloaded";
  if (provider.providerSessionId == null) return "Detached";
  const session = projection.providerSessions.find((item) => item.id === provider.providerSessionId);
  switch (session?.status) {
    case "stopped": return "Session released";
    case "running": return "Session running";
    case "waiting": return "Session waiting";
    case "ready": return "Session ready";
    case "starting": return "Session starting";
    case "error": return "Session error";
    default: return "Session status unavailable";
  }
}

// Count only identified roots. Descendants can share the same process tree,
// and the host doesn't expose a reliable session-to-PID association.
export function providerUsage(processes: readonly ResourceTelemetryProcess[]) {
  let count = 0;
  let bytes = 0;
  let cpu = 0;
  for (const process of processes) {
    if (process.category !== "provider-root") continue;
    count += 1;
    bytes += process.residentBytes;
    cpu += process.cpuPercent;
  }
  return { count, bytes, cpu };
}
