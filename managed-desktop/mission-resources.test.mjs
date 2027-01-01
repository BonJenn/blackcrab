import assert from "node:assert/strict";
import test from "node:test";
import { idleMinutes, providerState, providerUsage } from "./patches/mission/resourceState.ts";

const completedAt = "2026-01-01T12:01:00.000Z";
const now = Date.parse(completedAt) + 30 * 60_000;
const idle = {
  activeProviderThreadId: "a",
  runtime: { status: "completed", activeRunId: null },
  latestRun: { status: "completed", completedAt },
  pendingBackgroundTasks: [],
};

test("the age filter reports completed turns only, including the 30-minute boundary", () => {
  assert.equal(idleMinutes(idle, now), 30);
  assert.equal(idleMinutes(idle, now - 1), 29);
  assert.equal(idleMinutes(idle, Date.parse(completedAt) - 1), null);
  assert.equal(idleMinutes(idle, NaN), null);
});

test("in-flight work, unsent decisions and inconsistent snapshots cannot appear idle", () => {
  for (const patch of [
    { runtime: null },
    { activeProviderThreadId: null },
    { archivedAt: completedAt },
    { runtime: { status: "completed", activeRunId: "run" } },
    { runtime: { status: "waiting" } },
    { latestRun: { status: "queued", completedAt } },
    { latestRun: { status: "completed", completedAt: "bad" } },
    { latestUserMessageAt: new Date(now).toISOString() },
    { latestUserMessageAt: "bad" },
    { hasPendingUserInput: true },
    { hasPendingApprovals: true },
    { pendingSubagentRequest: "approval" },
    { pendingGuestMessageCount: 1 },
    { hasActionableProposedPlan: true },
    { blockedOnThreadWait: true },
    { pendingBackgroundTasks: [{ type: "monitor" }] },
  ])
    assert.equal(idleMinutes({ ...idle, ...patch }, now), null);
});

test("session inspection uses the active provider and its exact session, never thread age", () => {
  const current = { id: "a", status: "idle", providerSessionId: "s" };
  const projection = {
    thread: idle,
    providerThreads: [{ id: "older", status: "not_loaded" }, current],
    providerSessions: [
      { id: "old", status: "stopped" },
      { id: "s", status: "running" },
    ],
  };
  assert.equal(providerState(projection), "Session running");
  assert.equal(
    providerState({ ...projection, providerSessions: [] }),
    "Session status unavailable",
  );
  assert.equal(
    providerState({ ...projection, providerSessions: [{ id: "s", status: "stopped" }] }),
    "Session released",
  );
  assert.equal(
    providerState({ ...projection, providerThreads: [{ ...current, status: "not_loaded" }] }),
    "Unloaded",
  );
  assert.equal(
    providerState({ ...projection, providerThreads: [{ ...current, providerSessionId: null }] }),
    "Detached",
  );
  assert.equal(providerState({ ...projection, providerThreads: [] }), "No active provider thread");
});

test("resource totals include only provider roots and exclude command text", () => {
  const processes = [
    { category: "provider-root", cpuPercent: 26, residentBytes: 100, command: "private" },
    { category: "terminal-root", cpuPercent: 100, residentBytes: 200 },
    { category: "provider-root", cpuPercent: 0.5, residentBytes: 300 },
    { category: "server-child", cpuPercent: 7, residentBytes: 1000 },
  ];
  assert.deepEqual(providerUsage(processes), { count: 2, bytes: 400, cpu: 26.5 });
  assert.deepEqual(providerUsage([]), { count: 0, bytes: 0, cpu: 0 });
});
