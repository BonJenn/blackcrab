import { describe, expect, it } from "vitest";
import { EnvironmentId, RunId, ThreadId } from "@t3tools/contracts";
import { presentThreadShell } from "@t3tools/client-runtime/state/shell";
import { makeRawThreadShell } from "../.generated/native-ui/apps/mobile/src/test-fixtures";
import {
  currentMissionTarget, currentSubagent, missionRow, missionSections, subagentSections,
} from "../.generated/native-ui/apps/mobile/src/features/mission/missionControl";

const mac = EnvironmentId.make("mac");
const build = EnvironmentId.make("build");
const live = new Set([mac, build]);
const now = "2026-11-01T12:00:00Z";
const later = "2026-11-01T13:00:00Z";
const shell = (status: ReturnType<typeof makeRawThreadShell>["status"], environment = mac) =>
  presentThreadShell(environment, makeRawThreadShell({ status, latestRunId: RunId.make("run") }));

describe("Mission Control", () => {
  it("groups working children by scoped parent, including cross-machine delegation", () => {
    const local = { ...shell("completed"), id: ThreadId.make("root"), title: "Release" };
    const server = { ...local, environmentId: build, title: "Deploy" };
    const running = shell("running");
    const agent = {
      ...running, id: ThreadId.make("child"), title: "Inspect files",
      lineage: { ...running.lineage, relationshipToParent: "subagent" as const, parentThreadId: local.id },
    };
    const remote = {
      ...shell("waiting", build), id: agent.id, title: "Test iOS", hasPendingUserInput: true,
      delegatedFrom: { environmentId: mac, threadId: local.id, title: "Stale parent name" },
    };
    const other = { ...agent, id: ThreadId.make("other"), environmentId: build };
    const all = [local, server, agent, remote, other];
    const groups = subagentSections(all, live, null, "", (thread) => thread.environmentId);
    expect(groups.map((s) => [s.title, s.data.length])).toEqual([["Deploy", 1], ["Release", 2]]);
    const filtered = subagentSections(all, live, build, "release ios", () => "");
    expect(filtered).toHaveLength(1);
    const row = filtered[0]!.data[0]!;
    expect(row.reason).toBe("Answer requested");
    expect(currentSubagent(row, live, all)).toBe(remote);
    expect(currentSubagent(row, live, [agent])).toBeNull();
    expect(currentSubagent(row, live, [{ ...remote, runtime: shell("completed").runtime }])).toBeNull();
    expect(currentSubagent(row, new Set([mac]), all)).toBeNull();
    const partial = subagentSections([local, remote], new Set([build]), null, "", () => "");
    expect(partial[0]).toMatchObject({ title: "Parent unavailable", parent: null });
    expect(partial[0]!.data[0]!.thread).toBe(remote);
  });

  it("excludes ordinary, retired, offline and side-chat threads from working subagents", () => {
    const running = shell("running");
    const child = {
      ...running,
      lineage: { ...running.lineage, relationshipToParent: "subagent" as const, parentThreadId: ThreadId.make("root") },
    };
    expect(subagentSections([
      running,
      { ...child, archivedAt: now },
      { ...child, deletedAt: now },
      { ...child, environmentId: build },
      { ...child, runtime: shell("completed").runtime },
      { ...child, runtime: shell("idle").runtime },
      { ...child, runtime: shell("failed").runtime },
      { ...child, lineage: { ...child.lineage, sideChat: true } },
      { ...child, lineage: { ...child.lineage, relationshipToParent: "fork" } },
    ], new Set([mac]), null, "", () => "")).toEqual([]);
    expect(subagentSections([child], live, null, "", () => "")[0]?.data[0]?.reason).toBe("Running");
    expect(missionRow(child, live, now)).toBeNull();
  });

  it("projects one action for the parent when an agent or a child raises a request", () => {
    const running = shell("running");
    expect(missionRow({ ...running, hasPendingApprovals: true }, live, now))
      .toMatchObject({ bucket: "Needs you", reason: "Approval requested" });
    expect(missionRow({ ...running, pendingSubagentRequest: "user_input" }, live, now))
      .toMatchObject({ bucket: "Needs you", reason: "Subagent question" });
    expect(missionRow({ ...running, pendingGuestMessageCount: 2 }, live, now)?.reason).toBe("Guest message");
    expect(missionRow({ ...shell("completed"), hasActionableProposedPlan: true }, live, now)?.reason).toBe("Plan ready");
    expect(missionRow(shell("failed"), live, now)?.bucket).toBe("Needs you");
  });

  it("honors the shared snooze deadline and wakes early only for a fresh question", () => {
    const waiting = {
      ...shell("waiting"), hasPendingUserInput: true, snoozedUntil: later,
      snoozedAt: "2026-11-01T11:00:00Z", pendingUserInputAt: "2026-11-01T10:00:00Z",
    };
    expect(missionRow(waiting, live, now)?.bucket).toBe("Sleeping");
    expect(missionRow(waiting, live, later)?.bucket).toBe("Needs you");
    expect(missionRow({ ...waiting, pendingUserInputAt: now }, live, now)?.bucket).toBe("Needs you");
    expect(missionRow({ ...waiting, hasPendingApprovals: true }, live, now)?.bucket).toBe("Needs you");
  });

  it("uses the live host and original thread on press, including duplicate IDs across machines", () => {
    const first = shell("running");
    const second = shell("running", build);
    const row = missionRow(second, live, now)!;
    expect(row.key).not.toBe(missionRow(first, live, now)!.key);
    expect(row.bucket).toBe("Working");
    expect(currentMissionTarget(row, live, [first, second])).toEqual({ environmentId: build, threadId: second.id });
    expect(currentMissionTarget(row, live, [first])).toBeNull();
    expect(currentMissionTarget(row, new Set([mac]), [second])).toBeNull();
    expect(missionRow(second, new Set([mac]), now)).toBeNull();
  });

  it("keeps hidden, retired and empty shells out of the inbox", () => {
    const running = shell("running");
    for (const other of [
      { ...running, settledOverride: "settled" as const },
      { ...running, archivedAt: now },
      { ...running, deletedAt: now },
      { ...running, lineage: { ...running.lineage, sideChat: true as const } },
      presentThreadShell(mac, makeRawThreadShell()),
    ]) expect(missionRow(other, live, now)).toBeNull();
  });

  it("sorts new results first and filters by machine and terms across fields", () => {
    const result = missionRow(shell("completed"), live, now)!;
    const newer = missionRow({
      ...shell("interrupted", build), id: ThreadId.make("new"), branch: "fix/camera",
    }, live, now)!;
    const rows = [result, { ...newer, time: result.time + 1000 }];
    const project = () => "Blackcrab";
    const all = missionSections(rows, null, "", project);
    expect(all.map((group) => group.title)).toEqual(["Needs you", "Working", "Review", "Sleeping"]);
    expect(all[2]?.data.map((row) => row.key)).toEqual([newer.key, result.key]);
    expect(missionSections(rows, build, "  camera BLACKCRAB  ", project)[2]?.data).toEqual([rows[1]]);
    expect(missionSections(rows, mac, "camera", project)[2]?.data).toEqual([]);
  });
});
