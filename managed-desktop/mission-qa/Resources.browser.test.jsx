import { expect, it, vi } from "vite-plus/test";
import { render } from "../test/render";
import { Resources } from "../src/components/mission/Resources";
const state = vi.hoisted(() => ({
  write: vi.fn(),
  inspect: vi.fn(),
  readOnly: false,
  hosts: ["one", "two"],
}));
vi.mock("../src/hooks/useSettings", () => ({
  useUpdateEnvironmentSettings: (id) => (patch) => state.write(id, patch),
}));
vi.mock("../src/hooks/useNowMinute", () => ({ useNowMinute: () => "2026-01-01T12:30" }));
vi.mock("../src/components/settings/SettingsPanels.logic", () => ({
  resolveBackgroundActivityProfileOption: () => "balanced",
}));
vi.mock("../src/lib/resourceTelemetryState", () => ({
  useResourceTelemetry: (id) => ({
    data: {
      health: { native: { status: "healthy" } },
      groups: { allT3: { currentCpuPercent: 21, processCount: 5, currentRssBytes: 4096 } },
      processes: [{ category: "provider-root", residentBytes: 4096, cpuPercent: 12 }],
    },
  }),
}));
vi.mock("../src/state/environments", () => ({
  useConnectedEnvironmentIds: () => state.hosts,
  useEnvironments: () => ({
    environments: ["one", "two"].map((environmentId) => ({
      environmentId,
      label: environmentId,
      serverConfig: {
        environment: { capabilities: { databaseStorage: true, storageCleanupRun: true } },
        settings: {},
      },
    })),
  }),
}));
vi.mock("../src/state/session", () => ({
  useEnvironmentScope: (_id, scope) => !state.readOnly || scope === "orchestration:read",
}));
vi.mock("../src/state/query", () => ({
  useEnvironmentQuery: (data) => ({ data, isSuccess: true }),
}));
vi.mock("../src/state/server", () => ({
  serverEnvironment: {
    databaseStorage: () => ({ databaseBytes: 8192, reclaimableBytes: 0 }),
    storageCleanupReport: () => ({
      entries: [{ kind: "worktree", outcome: "kept", reason: "Dirty tree", bytes: 1000 }],
      counts: { removed: 0, kept: 1, failed: 0 },
      finishedAt: "2026-01-01T12:00:00Z",
      bytesFreed: 0,
      omittedCount: 0,
    }),
  },
}));
vi.mock("../src/state/threads", async () => {
  const Option = await import("effect/Option");
  return {
    useEnvironmentThread: (env, id) => {
      state.inspect(env, id);
      return {
        status: "live",
        error: Option.none(),
        data: Option.some({
          thread: { activeProviderThreadId: "a" },
          providerThreads: [{ id: "a", providerSessionId: "s" }],
          providerSessions: [{ id: "s", status: "stopped" }],
        }),
      };
    },
  };
});
const agent = {
  id: "same",
  activeProviderThreadId: "a",
  modelSelection: { model: "model" },
  runtime: { status: "completed" },
  latestRun: { status: "completed", completedAt: "2026-01-01T12:00:00Z" },
  pendingBackgroundTasks: [],
};
const threads = [
  { ...agent, title: "hidden", environmentId: "one" },
  { ...agent, title: "visible", environmentId: "two" },
];
it("scopes idle inspection and resource controls to the chosen host", async () => {
  const open = vi.fn();
  const screen = await render(<Resources threads={threads} open={open} />);
  try {
    await screen.getByRole("button", { name: "two" }).click();
    await expect.element(screen.getByText("21.0%")).toBeVisible();
    expect(screen.container.textContent).not.toContain("hidden");
    expect(state.inspect).not.toHaveBeenCalled();
    await screen.getByRole("button", { name: "Inspect" }).click();
    await expect.element(screen.getByText("model · Session released")).toBeVisible();
    expect(state.inspect).toHaveBeenCalledWith("two", "same");
    await screen.getByRole("button", { name: "visible" }).click();
    expect(open).toHaveBeenCalledWith(threads[1]);
    await screen.getByRole("button", { name: "Battery saver" }).click();
    expect(state.write).toHaveBeenCalledWith("two", {
      backgroundActivity: { schemaVersion: 1, profile: "battery-saver", overrides: {} },
    });
    await screen.getByText(/Last storage cleanup/).click();
    await expect.element(screen.getByText(/Dirty tree/)).toBeVisible();
    state.readOnly = true;
    await screen.rerender(<Resources threads={[...threads]} open={open} />);
    await expect.element(screen.getByRole("button", { name: "Battery saver" })).toBeDisabled();
    expect(screen.container.textContent).not.toContain("21.0%");
    state.hosts = ["one"];
    await screen.rerender(<Resources threads={[...threads]} open={open} />);
    expect(screen.container.textContent).not.toContain("visible");
    expect(screen.container.textContent).not.toContain("hidden");
  } finally {
    await screen[Symbol.asyncDispose]();
  }
});
