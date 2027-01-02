import { threadRuntimeIsActive } from "@t3tools/client-runtime/state/models";
import { backgroundWorkHoldsCompletion } from "@t3tools/shared/orchestrationV2PendingBackgroundWork";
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

/** The navigation list folds these children into parents. Read tag-filtered visible shells instead. */
function workingParent(thread: EnvironmentThreadShell, live: ReadonlySet<string>) {
  if (
    !live.has(thread.environmentId) ||
    thread.deletedAt != null ||
    thread.archivedAt != null ||
    thread.lineage.sideChat ||
    (!threadRuntimeIsActive(thread.runtime) &&
      !(thread.runtime?.status === "idle" && backgroundWorkHoldsCompletion(thread.pendingBackgroundTasks)))
  ) return null;
  if (thread.delegatedFrom) return thread.delegatedFrom;
  if (thread.lineage.relationshipToParent !== "subagent" || !thread.lineage.parentThreadId) return null;
  return { environmentId: thread.environmentId, threadId: thread.lineage.parentThreadId };
}

export function currentSubagent(
  row: MissionRow,
  live: ReadonlySet<string>,
  visible: readonly EnvironmentThreadShell[],
) {
  const thread = visible.find((t) => t.environmentId === row.thread.environmentId && t.id === row.thread.id);
  return thread && workingParent(thread, live) ? thread : null;
}

export function subagentSections(
  visible: readonly EnvironmentThreadShell[],
  live: ReadonlySet<string>,
  environmentId: string | null,
  query: string,
  location: (thread: EnvironmentThreadShell) => string,
) {
  const parents = new Map<string, EnvironmentThreadShell>();
  const groups = new Map<string, {
    key: string; title: string; parent: EnvironmentThreadShell | null; data: MissionRow[];
  }>();
  const terms = query.toLowerCase().trim().split(/\s+/).filter(Boolean);
  for (const t of visible) {
    if (live.has(t.environmentId) && !t.archivedAt && !t.deletedAt && !t.lineage.sideChat) {
      parents.set(JSON.stringify([t.environmentId, t.id]), t);
    }
  }
  for (const thread of visible) {
    if (environmentId !== null && thread.environmentId !== environmentId) continue;
    const ref = workingParent(thread, live);
    if (!ref) continue;
    const key = JSON.stringify([ref.environmentId, ref.threadId]);
    // Never surface a cached or hidden parent title from a delegated task.
    const parent = parents.get(key) ?? null;
    const title = parent ? parent.title.trim() || "Untitled thread" : "Parent unavailable";
    const status = thread.runtime?.status;
    const reason =
      thread.hasPendingApprovals ? "Approval requested" :
      thread.hasPendingUserInput ? "Answer requested" :
      status === "queued" ? "Queued" :
      status === "preparing" || status === "starting" ? "Starting" :
      status === "waiting" || thread.blockedOnThreadWait ? "Waiting" :
      status === "idle" ? "Background work" : "Running";
    if (terms.length) {
      const text = [title, parent && location(parent), thread.title, location(thread),
        thread.branch, thread.modelSelection.model, reason].join(" ").toLowerCase();
      if (!terms.every((term) => text.includes(term))) continue;
    }
    let group = groups.get(key);
    if (!group) {
      group = { key, title, parent, data: [] };
      groups.set(key, group);
    }
    group.data.push({
      key: JSON.stringify([thread.environmentId, thread.id]),
      thread,
      bucket: thread.hasPendingApprovals || thread.hasPendingUserInput ? "Needs you" : "Working",
      reason,
      time: Date.parse(thread.runtime?.activityStartedAt ?? thread.latestRun?.startedAt ??
        thread.latestRun?.requestedAt ?? thread.createdAt) || 0,
    });
  }
  const sections = [...groups.values()];
  for (const section of sections) {
    section.data.sort((a, b) => a.time - b.time || a.key.localeCompare(b.key));
  }
  return sections.sort((a, b) => a.title.localeCompare(b.title) || a.key.localeCompare(b.key));
}
