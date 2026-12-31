import { expect, it, vi } from "vite-plus/test";
import { render } from "../test/render";
import { Arena } from "../src/components/mission/Arena";
vi.mock("../src/state/environments", () => ({ useEnvironmentIdentities: () => [] }));
vi.mock("../src/state/entities", () => ({
  useProjects: () => [],
  useThreadStatus: () => "live",
  useThreadHistory: () => ({ hasMoreHistory: false }),
  useQuietThreadProjection: (ref) =>
    ref
      ? {
          projection: {
            runs: [
              {
                id: "r",
                status: "completed",
                ordinal: 1,
                modelSelection: { model: ref.threadId + "-recorded" },
              },
            ],
            providerTurns: [
              { turnTokenUsage: { usageStatus: "complete", inputTokens: 10, outputTokens: 4 } },
            ],
            turnItems: [
              {
                type: "file_change",
                id: "file",
                threadId: ref.threadId,
                runId: "r",
                fileName: "foo.ts",
                status: "completed",
              },
              { type: "command_execution", input: "npm test", exitCode: 0, status: "completed" },
            ],
            checkpoints: [{ status: "ready", runId: "r", appRunOrdinal: 1 }],
          },
        }
      : null,
}));
vi.mock("@t3tools/client-runtime/work-log/item-detail", () => ({
  turnItemDetailRevision: () => "revision",
}));
vi.mock("../src/state/queries", () => ({
  useCheckpointDiff: (ref) => ({
    isSuccess: true,
    data: {
      threadId: ref.threadId,
      fromTurnCount: 0,
      toTurnCount: 1,
      diff:
        "diff --git a/foo.ts b/foo.ts\nindex cbeeffa..abcdef1 100644\n--- a/foo.ts\n+++ b/foo.ts\n@@ -1 +1 @@\n-old\n+" +
        ref.threadId +
        "\n",
    },
  }),
  useTurnItemDetail: (ref) =>
    ref
      ? {
          isSuccess: true,
          data: {
            item: {
              id: "file",
              status: "completed",
              threadId: ref.threadId,
              type: "file_change",
              runId: "r",
              diffStr: "@@ -1 +1 @@\n-old\n+" + ref.threadId + "\n",
            },
          },
        }
      : { isSuccess: false },
}));
it("compares only selected worktrees, surfaces a shared line, labels tool evidence and drafts review", async () => {
  const threads = ["codex", "claude"].map((id) => ({
    id,
    projectId: "project",
    environmentId: "host",
    title: "Fix a bug",
    modelSelection: { model: id },
    createdAt: "2026-06-01T00:00:00Z",
    worktreePath: "/tree/" + id,
    latestRun: { status: "completed", runId: "r" },
  }));
  const open = vi.fn(),
    newThread = vi.fn();
  await using screen = await render(<Arena threads={threads} open={open} newThread={newThread} />);
  expect(document.body.innerText).toContain("A + B · Base line 1");
  expect(document.body.innerText).toContain("claude-recorded");
  expect(document.body.innerText).toContain("codex-recorded");
  expect(document.body.innerText).toContain("1 OK · 0 failed");
  await screen.getByRole("button", { name: "Draft independent review" }).click();
  expect(newThread.mock.calls[0][0]).toContain("/tree/claude");
  expect(newThread.mock.calls[0][1].id).toBe("codex");
  await screen.getByRole("button", { name: "Pick B" }).click();
  await screen.getByRole("button", { name: "Draft combination (1)" }).click();
  expect(newThread.mock.calls[1][0]).toContain("/tree/claude");
  expect(newThread.mock.calls[1][0]).not.toContain("/tree/codex");
  expect(newThread.mock.calls[1][0]).toContain("foo.ts");
  await screen.getByRole("button", { name: /Continue with B/ }).click();
  expect(open.mock.calls[0][0].id).toBe("claude");
});
it("flags an active file edit even before the next checkpoint", async () => {
  const threads = ["a", "b"].map((id) => ({
    id,
    projectId: "project",
    environmentId: "host",
    title: "Parallel changes",
    modelSelection: { model: id },
    createdAt: "2026-06-02T00:00:00Z",
    worktreePath: "/tree/" + id,
    latestRun: { status: "running", runId: "r" },
  }));
  await using screen = await render(<Arena threads={threads} open={vi.fn()} newThread={vi.fn()} />);
  expect(screen.container.textContent).toContain("Active edit on a shared file");
});
