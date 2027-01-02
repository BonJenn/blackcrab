import "../src/index.css";
import { expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";
import { render } from "../test/render";
const { MissionControl } = await import("../src/components/mission/MissionControl");
import { ticketStorageKey } from "../src/components/mission/tickets";
vi.mock("../src/components/mission/Arena", () => ({ Arena: () => null }));
vi.mock("../src/components/mission/Resources", () => ({ Resources: () => null }));
vi.mock("../src/state/shell", () => ({ liveShellEnvironmentIdsAtom: new Set(["mac", "build"]) }));
vi.mock("@effect/atom-react", () => ({ useAtomValue: (value) => value }));
vi.mock("../src/components/Sidebar.logic", () => ({
  resolveSidebarThreadStatus: (t) => (t.hasPendingApprovals ? "approval" : "ready"),
}));
const state = vi.hoisted(() => ({ draft: "", visible: [] }));
vi.mock("../src/state/entities", () => ({
  useVisibleThreadShells: (enabled) => (enabled ? state.visible : []),
}));
vi.mock("../src/state/threads", () => ({
  environmentThreadShells: { visibleThreadShellsAtom: "visible" },
}));
vi.mock("../src/rpc/atomRegistry", () => ({
  appAtomRegistry: { get: (atom) => (atom === "visible" ? state.visible : atom) },
}));
vi.mock("../src/composerDraftStore", async () => ({
  DraftId: { make: (id) => id },
  useComposerDraftStore: {
    getState: () => ({ getComposerDraft: () => ({ prompt: state.draft }) }),
  },
}));
const props = () => {
  const connected = ["mac", "build", "cached"];
  const labels = new Map(connected.map((host) => [host, host]));
  const projects = [{ environmentId: "build", title: "App", id: "project", workspaceRoot: "/app" }];
  const threads = connected.map((environmentId) => ({
    environmentId,
    projectId: "project",
    id: "same-thread",
    title: "Request from " + environmentId,
    modelSelection: { model: "model" },
    hasPendingApprovals: true,
    lineage: { relationshipToParent: "root" },
    updatedAt: "2026-02-02T11:00:00Z",
    pullRequests: [],
  }));
  state.visible = [...threads];
  return {
    connected,
    projects,
    threads,
    labels,
    navigate: vi.fn(),
    newThread: vi.fn(),
    draft: vi.fn(async (_ref, options) => {
      state.draft = options.prompt;
      return { draftId: "draft", threadId: "created" };
    }),
  };
};
it("opens on live child crabs across machines, including a remote delegated to a local parent", async () => {
  const inputs = props();
  const child = {
    ...inputs.threads[0],
    id: "child",
    title: "Index files",
    runtime: { status: "running" },
    hasPendingApprovals: false,
    lineage: { relationshipToParent: "subagent", parentThreadId: "same-thread" },
  };
  const remote = {
    ...child,
    title: "Test remote",
    environmentId: "build",
    lineage: { relationshipToParent: null, parentThreadId: null },
    delegatedFrom: { environmentId: "mac", threadId: "same-thread", title: "Old title" },
  };
  state.visible.push(
    child,
    remote,
    { ...child, title: "Cached child", environmentId: "cached" },
    { ...child, id: "old", title: "Finished child", runtime: { status: "completed" } },
  );
  await using screen = await render(<MissionControl {...inputs} />);
  await screen.getByRole("button", { name: /Mission Control/ }).click();
  await expect.element(page.getByText("2 active subagents")).toBeVisible();
  await expect.element(page.getByText("Request from mac")).toBeVisible();
  await expect.element(page.getByText("Index files")).toBeVisible();
  await expect.element(page.getByText("Test remote")).toBeVisible();
  expect(document.body.innerText).not.toMatch(
    /Cached child|Finished child|Old title|Request from build/,
  );
  expect(document.querySelectorAll("section button img")).toHaveLength(2);
  await page.getByRole("searchbox").fill("mac app");
  await expect.element(page.getByText("Index files")).not.toBeInTheDocument();
  await page.getByText("Test remote").click();
  expect(inputs.navigate).toHaveBeenCalledExactlyOnceWith(remote);
  expect(inputs.draft).not.toHaveBeenCalled();
});
it("rechecks visible live child identity before opening from a stale card", async () => {
  const inputs = props();
  state.visible.push({
    ...inputs.threads[0],
    id: "child",
    title: "Watch checks",
    runtime: { status: "waiting" },
    lineage: { relationshipToParent: "subagent", parentThreadId: "same-thread" },
  });
  await using screen = await render(<MissionControl {...inputs} />);
  await screen.getByRole("button", { name: /Mission Control/ }).click();
  await expect.element(page.getByText("Watch checks")).toBeVisible();
  state.visible = inputs.threads;
  await page.getByText("Watch checks").click();
  await expect.element(page.getByRole("alert")).toBeVisible();
  expect(inputs.navigate).not.toHaveBeenCalled();
});
it("filters live machines and opens the exact scoped request, including duplicate thread IDs", async () => {
  const inputs = props();
  await using screen = await render(<MissionControl {...inputs} />);
  await screen.getByRole("button", { name: /Mission Control/ }).click();
  await expect.element(page.getByText("No active subagents")).toBeVisible();
  await page.getByRole("button", { name: "Inbox", exact: true }).click();
  await expect.element(page.getByText("Request from mac")).toBeVisible();
  expect(document.body.innerText).not.toContain("Request from cached");
  await page.getByRole("searchbox").fill("build");
  await expect.element(page.getByText("Request from mac")).not.toBeInTheDocument();
  await page.getByText("Request from build").click();
  expect(inputs.navigate).toHaveBeenCalledWith(inputs.threads[1]);
  expect(inputs.draft).not.toHaveBeenCalled();
});
it("opens an editable worktree draft and tracks only the canonical issue link", async () => {
  const inputs = props();
  const key = ticketStorageKey("build", "project", "created");
  const url = "https://github.com/example/app/issues/23";
  localStorage.removeItem(key);
  await using screen = await render(<MissionControl {...inputs} />);
  await screen.getByRole("button", { name: /Mission Control/ }).click();
  await page.getByRole("button", { name: "Issues" }).click();
  await page.getByRole("textbox", { name: "Issue URL" }).fill(url + "?source=test");
  await page.getByRole("button", { name: "Prepare draft" }).click();
  expect(inputs.draft).toHaveBeenCalledWith(
    { environmentId: "build", projectId: "project" },
    expect.objectContaining({ envMode: "worktree", prompt: expect.stringContaining(url) }),
  );
  expect(localStorage.getItem(key)).toBe(url);
  localStorage.removeItem(key);
});
it("does not bind an issue when another draft won the race", async () => {
  const inputs = props();
  inputs.draft.mockImplementationOnce(async () => {
    state.draft = "different text";
    return { draftId: "d", threadId: "other" };
  });
  const key = ticketStorageKey("build", "project", "other");
  await using screen = await render(<MissionControl {...inputs} />);
  await screen.getByRole("button", { name: /Mission Control/ }).click();
  await page.getByRole("button", { name: "Issues" }).click();
  await page
    .getByRole("textbox", { name: "Issue URL" })
    .fill("https://linear.app/acme/issue/PRO-13");
  await page.getByRole("button", { name: "Prepare draft" }).click();
  await expect.element(page.getByRole("alert")).toBeVisible();
  expect(localStorage.getItem(key)).toBeNull();
});
