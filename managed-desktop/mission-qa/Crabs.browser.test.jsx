import "../src/index.css";
import { expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";
import { render } from "../test/render";
import { AgentCrab, CrabButton, CrabToggle } from "../src/components/crabs/AgentCrab";
import { SidebarSubagents } from "../src/components/sidebar/SidebarSubagents";
import { crabSvg, resolveCrab, parsePrefs, projectKey } from "../src/components/crabs/crab";
vi.mock("../src/composerDraftStore", () => ({ DraftId: { make: (id) => id } }));

const first = { environmentId: "host", projectId: "project", id: "one", title: "Indexer" };
const second = { ...first, id: "two", title: "Tests" };
const key = "blackcrab.agentIcons.v1";
const auto = (thread) =>
  resolveCrab(thread.environmentId, thread.projectId, thread.id, parsePrefs(null));
function Rows() {
  return (
    <>
      <CrabButton thread={first} />
      <div id="self">
        <AgentCrab thread={first}>Old icon</AgentCrab>
      </div>
      <div id="peer">
        <AgentCrab thread={second} />
      </div>
      <div id="logo">
        <AgentCrab thread={first} preferProjectIcon>
          Custom logo
        </AgentCrab>
      </div>
      <CrabToggle />
    </>
  );
}
const art = (id) => {
  const img = document.querySelector("#" + id + " img");
  return img ? decodeURIComponent(img.src.slice(img.src.indexOf(",") + 1)) : "";
};
const button = (name) => page.getByRole("button", { name, exact: true });
function reset() {
  localStorage.removeItem(key);
  window.dispatchEvent(new StorageEvent("storage", { key }));
}
it("edits a single crab, updates project siblings and restores saved choices after an opt-out", async () => {
  reset();
  await using screen = await render(<Rows />);
  await expect.element(screen.getByText("Custom logo")).toBeVisible();
  await button("Customize crab for Indexer").click();
  await button("Wink").click();
  await button("Mint").click();
  await button("Project default").click();
  await button("Sky").click();
  expect(art("self")).toBe(crabSvg("Mint", "Wink"));
  expect(art("logo")).toBe(art("self"));
  expect(art("peer")).toBe(crabSvg("Sky", auto(second).face));
  await button("This agent").click();
  await button("Use project color").click();
  expect(art("self")).toBe(crabSvg("Sky", "Wink"));
  await button("Done").click();
  const toggle = screen.getByRole("checkbox", { name: "Crab icons" });
  await toggle.click();
  await expect.element(screen.getByText("Old icon")).toBeVisible();
  expect(parsePrefs(localStorage.getItem(key)).enabled).toBe(false);
  await toggle.click();
  expect(art("self")).toBe(crabSvg("Sky", "Wink"));
  await document.querySelector("#self img").decode();
  expect(document.querySelector("#self img").naturalWidth).toBeGreaterThan(0);
  await button("Customize crab for Indexer").click();
  await button("Automatic").click();
  expect(art("logo")).toBe(crabSvg("Sky", auto(first).face));
  await button("Project default").click();
  await button("Reset project color").click();
  await button("Done").click();
  expect(parsePrefs(localStorage.getItem(key))).toEqual(parsePrefs(null));
  await expect.element(screen.getByText("Custom logo")).toBeVisible();
});
it("tracks other windows and gracefully degrades when local storage cannot be written", async () => {
  reset();
  await using screen = await render(<Rows />);
  localStorage.setItem(key, JSON.stringify({ enabled: false }));
  window.dispatchEvent(new StorageEvent("storage", { key }));
  await expect.element(screen.getByText("Old icon")).toBeVisible();
  reset();
  await button("Customize crab for Indexer").click();
  const write = vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
    throw new Error("quota");
  });
  try {
    await button("Scout").click();
    await expect.element(page.getByText("Temporary changes only")).toBeVisible();
    expect(art("self")).toBe(crabSvg(auto(first).color, "Scout"));
    await button("Done").click();
  } finally {
    write.mockRestore();
    reset();
  }
});

vi.mock("../src/state/entities", () => ({
  useQuietThreadProjection: () => ({
    projection: { subagents: [{ childThreadId: "two", title: "Review", status: "running" }] },
  }),
  useHiddenThreadKeys: () => new Set(),
}));
vi.mock("../src/components/chat/useSubagentActions", () => ({ useSubagentActions: () => ({}) }));
it("keeps a running subagent's status and follows its own project when the child shell arrives", async () => {
  reset();
  const open = vi.fn();
  const parent = { environmentId: "host", threadId: "one" };
  const list = (shells) => (
    <ul id="family">
      <SidebarSubagents
        parent={parent}
        projectId="project"
        shells={shells}
        activeFamily
        current={parent}
        open={open}
      />
    </ul>
  );
  localStorage.setItem(
    key,
    JSON.stringify({
      projects: {
        [projectKey("host", "project")]: "Honey",
        [projectKey("host", "child")]: "Violet",
      },
    }),
  );
  await using screen = await render(list([]));
  expect(art("family")).toBe(crabSvg("Honey", auto(second).face));
  await screen.rerender(list([{ ...second, projectId: "child", runtime: null }]));
  expect(art("family")).toBe(crabSvg("Violet", auto(second).face));
  await expect.element(screen.getByRole("button", { name: /running.*Review/ })).toBeVisible();
  await screen.getByRole("button", { name: /Review/ }).click();
  expect(open).toHaveBeenCalledWith({ environmentId: "host", threadId: "two" });
  reset();
});

it("follows the live shell in place, cancels motion on requests, and rests after completion", async () => {
  reset();
  const row = (flags) => (
    <div id="motion">
      <AgentCrab thread={{ ...first, ...flags }} />
    </div>
  );
  const running = { runtime: { status: "running" } };
  await using screen = await render(row(running));
  const icon = document.querySelector("#motion img");
  const motion = matchMedia("(prefers-reduced-motion: no-preference)").matches;
  expect(icon.dataset.crabPose).toBe("dance");
  expect(getComputedStyle(icon).animationName).toBe(motion ? "crab-scuttle" : "none");
  expect(icon.alt).toBe("");
  const size = [icon.width, icon.height];
  await screen.rerender(row({ ...running, blockedOnThreadWait: true }));
  expect(getComputedStyle(icon).animationName).toBe(motion ? "crab-ponder" : "none");
  await screen.rerender(row({ ...running, hasPendingUserInput: true }));
  expect(getComputedStyle(icon).animationName).toBe("none");
  await screen.rerender(row({ runtime: { status: "completed" } }));
  expect(icon.dataset.crabPose).toBe("relax");
  await screen.rerender(row({ runtime: { status: "idle" } }));
  expect(icon.dataset.crabPose).toBe("sleep");
  expect(art("motion")).toBe(crabSvg(auto(first).color, auto(first).face, "sleep"));
  expect([icon.width, icon.height]).toEqual(size);
  expect(getComputedStyle(icon).animationName).toBe("none");
  expect(localStorage.getItem(key)).toBeNull();
});
