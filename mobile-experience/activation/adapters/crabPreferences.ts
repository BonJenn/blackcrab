import type { EnvironmentProject } from "@t3tools/client-runtime/state/shell";
import { parsePrefs, projectKey, resolveCrab, threadKey, type CrabPrefs } from "./crab";

type IconTarget = { readonly environmentId: string; readonly projectId: string; readonly id: string };
export type IconEdit =
  | { field: "enabled"; value: boolean }
  | { field: "project" | "color" | "face"; value: string | null; target: IconTarget };

// Only rows that already draw project artwork pass a project here. Mission Control has its
// own icon slot, so the host's artwork never suppresses its automatic crabs.
export type ProjectArtwork = Pick<EnvironmentProject, "projectIcon" | "faviconPath">;
export function resolveRowCrab(
  target: IconTarget,
  prefs: CrabPrefs,
  project?: ProjectArtwork | null,
) {
  if (!prefs.enabled) return null;
  const { environmentId, projectId, id } = target;
  if (project?.projectIcon != null || project?.faviconPath) {
    const agent = prefs.agents[threadKey(environmentId, id)];
    if (!agent?.face && !agent?.color && !prefs.projects[projectKey(environmentId, projectId)]) {
      return null;
    }
  }
  return resolveCrab(environmentId, projectId, id, prefs);
}

export function editCrabPrefs(previous: CrabPrefs, edit: IconEdit): CrabPrefs {
  if (edit.field === "enabled") return { ...previous, enabled: edit.value };
  const { environmentId, projectId, id } = edit.target;
  if (edit.field === "project") {
    const projects = { ...previous.projects };
    const key = projectKey(environmentId, projectId);
    if (edit.value === null) delete projects[key];
    else projects[key] = edit.value;
    return { ...previous, projects };
  }
  const key = threadKey(environmentId, id);
  const agents = { ...previous.agents };
  const agent = { ...agents[key] };
  if (edit.value === null) delete agent[edit.field];
  else agent[edit.field] = edit.value;
  if (agent.face || agent.color) agents[key] = agent;
  else delete agents[key];
  return { ...previous, agents };
}

interface Storage {
  getItem(key: string): Promise<string | null>;
  setItem(key: string, value: string): Promise<void>;
}
interface Snapshot {
  prefs: CrabPrefs;
  state: "loading" | "ready" | "read-error" | "write-error";
}

const key = "blackcrab.agentIcons.v1";

// Per-device preferences only. One lazy reader for the entire list, serialized writes,
// and no optimistic changes that can leak from a recycled row into the next thread.
export function createCrabPreferences(storage: Storage) {
  let current: Snapshot = { prefs: parsePrefs(null), state: "loading" };
  let started = false;
  let tail = Promise.resolve();
  const listeners = new Set<() => void>();
  const publish = (snapshot: Snapshot) => {
    current = snapshot;
    for (const listener of listeners) listener();
  };
  function load() {
    if (started && current.state !== "read-error") return tail;
    started = true;
    publish({ ...current, state: "loading" });
    tail = tail.then(async () => {
      try {
        const raw = await storage.getItem(key);
        if (raw !== null) {
          const value = JSON.parse(raw);
          if (typeof value?.enabled !== "boolean" || !value.projects || !value.agents) {
            throw new Error("Invalid icon preferences");
          }
        }
        publish({ prefs: parsePrefs(raw), state: "ready" });
      } catch {
        publish({ ...current, state: "read-error" });
      }
    });
    return tail;
  }
  return {
    snapshot: () => current,
    subscribe(listener: () => void) {
      listeners.add(listener);
      if (!started) void load();
      return () => { listeners.delete(listener); };
    },
    load,
    edit(edit: IconEdit) {
      if (!started) void load();
      tail = tail.then(async () => {
        if (current.state === "read-error") return;
        const prefs = editCrabPrefs(current.prefs, edit);
        try {
          await storage.setItem(key, JSON.stringify(prefs));
          publish({ prefs, state: "ready" });
        } catch {
          publish({ ...current, state: "write-error" });
        }
      });
      return tail;
    },
  };
}
