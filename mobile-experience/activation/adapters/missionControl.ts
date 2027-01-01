import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import { isThreadWorking } from "@t3tools/client-runtime/state/thread-inbox";
import { effectiveSnoozed } from "@t3tools/client-runtime/state/thread-settled";
import { isListedThreadLineage } from "@t3tools/contracts";
import { resolveThreadListV2Status } from "../threads/threadListV2";

export const missionBuckets = ["Needs you", "Working", "Review", "Sleeping"] as const;
export type MissionBucket = (typeof missionBuckets)[number];

export interface MissionRow {
  readonly key: string;
  readonly thread: EnvironmentThreadShell;
  readonly bucket: MissionBucket;
  readonly reason: string;
  readonly time: number;
}

/** Navigation shells already fold delegated work into the owning parent and apply hidden tags. */
export function missionRow(
  thread: EnvironmentThreadShell,
  live: ReadonlySet<string>,
  now: string,
): MissionRow | null {
  if (
    !live.has(thread.environmentId) ||
    thread.deletedAt != null ||
    thread.archivedAt != null ||
    thread.settledOverride === "settled" ||
    !isListedThreadLineage(thread.lineage)
  ) return null;

  const run = thread.latestRun;
  const row = (bucket: MissionBucket, reason: string, at?: string | null): MissionRow => ({
    key: JSON.stringify([thread.environmentId, thread.id]),
    thread,
    bucket,
    reason,
    time: Date.parse(at ?? thread.updatedAt) || 0,
  });

  // The shared snooze rule wakes early for approvals, new questions and fresh failures.
  if (effectiveSnoozed(thread, { now })) return row("Sleeping", "Snoozed", thread.snoozedUntil);
  const status = resolveThreadListV2Status(thread);
  switch (status) {
    case "approval":
      return row("Needs you", thread.pendingSubagentRequest === "approval" ? "Subagent approval" : "Approval requested");
    case "input":
      return row("Needs you", thread.pendingSubagentRequest === "user_input" ? "Subagent question" : "Answer requested", thread.pendingUserInputAt);
    case "request":
      return row("Needs you", "Guest message");
    case "limited":
      return row("Needs you", "Usage limit reached", run?.completedAt);
    case "failed":
      return row("Needs you", "Run failed", run?.completedAt);
  }
  if (isThreadWorking(thread)) {
    const reason = status === "waiting" ? "Waiting" : thread.runtime?.status === "queued" ? "Queued" : "Running";
    return row("Working", reason, run?.startedAt ?? run?.requestedAt);
  }
  if (thread.hasActionableProposedPlan) return row("Needs you", "Plan ready");
  if (run?.status === "failed") return row("Needs you", "Run failed", run.completedAt);
  if (run?.status === "interrupted") return row("Review", "Interrupted", run.completedAt);
  if (run?.status === "completed") return row("Review", "Completed", run.completedAt);
  return null;
}

/** Resolve the identity again on press so a stale row cannot open a different host or hidden thread. */
export function currentMissionTarget(
  row: MissionRow,
  live: ReadonlySet<string>,
  visible: readonly EnvironmentThreadShell[],
) {
  const { environmentId, id } = row.thread;
  if (!live.has(environmentId)) return null;
  return visible.some((thread) => thread.environmentId === environmentId && thread.id === id)
    ? { environmentId, threadId: id }
    : null;
}

export function missionSections(
  rows: readonly MissionRow[],
  environmentId: string | null,
  query: string,
  projectTitle: (thread: EnvironmentThreadShell) => string,
) {
  const groups = new Map(missionBuckets.map((bucket) => [bucket, [] as MissionRow[]]));
  const terms = query.toLowerCase().trim().split(/\s+/).filter(Boolean);
  for (const row of rows) {
    const { thread, reason, bucket } = row;
    if (environmentId !== null && thread.environmentId !== environmentId) continue;
    if (terms.length) {
      const text = [thread.title, projectTitle(thread), thread.branch, thread.modelSelection.model, reason]
        .join(" ").toLowerCase();
      if (!terms.every((term) => text.includes(term))) continue;
    }
    groups.get(bucket)?.push(row);
  }
  return Array.from(groups, ([title, data]) => {
    // Surface the next wake and the longest outstanding waits first. Review the newest results first.
    data.sort((a, b) => (title === "Review" ? b.time - a.time : a.time - b.time) || a.key.localeCompare(b.key));
    return { title, data };
  });
}
