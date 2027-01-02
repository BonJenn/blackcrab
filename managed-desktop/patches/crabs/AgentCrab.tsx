import { backgroundWorkHoldsCompletion } from "@t3tools/shared/orchestrationV2PendingBackgroundWork";
import { useState, useSyncExternalStore, type ReactNode } from "react";
import { Dialog, DialogPopup, DialogTitle, DialogDescription } from "../ui/dialog";
import { Button } from "../ui/button";
import {
  type CrabPrefs,
  type CrabPose,
  type CrabActivity,
  crabPose,
  colors,
  faces,
  parsePrefs,
  projectKey,
  threadKey,
  resolveCrab,
  crabSvg,
} from "./crab";
import "./crabMotion.css";

export type CrabTarget = CrabActivity & {
  pendingBackgroundTasks?: Parameters<typeof backgroundWorkHoldsCompletion>[0];
  environmentId: string;
  projectId: string;
  id: string;
  title: string;
};

const key = "blackcrab.agentIcons.v1";
const listeners = new Set<() => void>();
let snapshot: { prefs: CrabPrefs; temporary: boolean } | undefined;
function read() {
  if (!snapshot) {
    try {
      snapshot = { prefs: parsePrefs(localStorage.getItem(key)), temporary: false };
    } catch {
      snapshot = { prefs: parsePrefs(null), temporary: true };
    }
  }
  return snapshot;
}
function notify() {
  for (const listener of listeners) listener();
}
function changed(event: StorageEvent) {
  if (event.key !== key && event.key !== null) return;
  snapshot = undefined;
  notify();
}
function subscribe(listener: () => void) {
  if (!listeners.size) {
    window.addEventListener("storage", changed);
    // The sidebar can be unmounted while another window edits a crab.
    if (!snapshot?.temporary) snapshot = undefined;
  }
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
    if (!listeners.size) window.removeEventListener("storage", changed);
  };
}
function usePrefs() {
  return useSyncExternalStore(subscribe, read, read);
}
function update(edit: (before: CrabPrefs) => CrabPrefs) {
  // Read again before a write so a delayed storage event cannot undo another window's change.
  if (!snapshot?.temporary) snapshot = undefined;
  const current = read();
  const prefs = edit(current.prefs);
  let temporary = current.temporary;
  try {
    if (!temporary) localStorage.setItem(key, JSON.stringify(prefs));
  } catch {
    temporary = true;
  }
  snapshot = { prefs, temporary };
  notify();
}

const icons = new Map<string, string>();
function Picture({
  color,
  face,
  width,
  pose = "still",
}: {
  color: string;
  face: string;
  width: number;
  pose?: CrabPose;
}) {
  const name = color + " " + face + " " + pose;
  let src = icons.get(name);
  if (!src) {
    src = "data:image/svg+xml;charset=UTF-8," + encodeURIComponent(crabSvg(color, face, pose));
    icons.set(name, src);
  }
  return (
    <img
      className="pointer-events-none block shrink-0 select-none"
      width={width}
      height={Math.round((width * 7) / 8)}
      data-crab-pose={pose}
      draggable={false}
      alt=""
      src={src}
    />
  );
}

function identity(t: CrabTarget, prefs: CrabPrefs) {
  return resolveCrab(t.environmentId, t.projectId, t.id, prefs);
}

export function AgentCrab({
  thread,
  children,
  preferProjectIcon = false,
  width = 22,
}: {
  thread: CrabTarget;
  children?: ReactNode;
  preferProjectIcon?: boolean;
  width?: number;
}) {
  const { prefs } = usePrefs();
  if (
    !prefs.enabled ||
    (preferProjectIcon &&
      !prefs.projects[projectKey(thread.environmentId, thread.projectId)] &&
      !prefs.agents[threadKey(thread.environmentId, thread.id)])
  )
    return children ?? null;
  return (
    <Picture
      {...identity(thread, prefs)}
      width={width}
      pose={crabPose(
        thread,
        thread.runtime?.status === "idle" &&
          backgroundWorkHoldsCompletion(thread.pendingBackgroundTasks ?? []),
      )}
    />
  );
}

export function CrabToggle() {
  const { prefs } = usePrefs();
  return (
    <label className="inline-flex cursor-pointer items-center gap-2 text-xs text-muted-foreground">
      <input
        type="checkbox"
        checked={prefs.enabled}
        onChange={(e) => {
          const enabled = e.currentTarget.checked;
          update((before) => ({ ...before, enabled }));
        }}
      />{" "}
      Crab icons
    </label>
  );
}

export function CrabEditor({ thread, close }: { thread: CrabTarget; close: () => void }) {
  const { prefs, temporary } = usePrefs();
  const [scope, choose] = useState<"agent" | "project">("agent");
  const p = projectKey(thread.environmentId, thread.projectId);
  const t = threadKey(thread.environmentId, thread.id);
  const current = identity(thread, prefs);
  const inherited = identity(thread, { ...prefs, agents: {} });
  const color = scope === "project" ? inherited.color : current.color;
  const edit = (field: "color" | "face", value?: string) => {
    update((before) => {
      if (field === "color" && scope === "project") {
        const projects = { ...before.projects };
        if (value) projects[p] = value;
        else delete projects[p];
        return { ...before, projects };
      }
      const agents = { ...before.agents };
      const choice = { ...agents[t] };
      if (value) choice[field] = value;
      else delete choice[field];
      if (choice.color || choice.face) agents[t] = choice;
      else delete agents[t];
      return { ...before, agents };
    });
  };
  const option =
    "flex flex-col items-center justify-center gap-1 rounded-xl border border-transparent px-1 py-2 text-xs transition-colors hover:bg-muted aria-pressed:border-primary aria-pressed:bg-muted";
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) close();
      }}
    >
      <DialogPopup className="max-w-[450px] gap-0 overflow-y-auto p-5">
        <DialogTitle>Agent crab</DialogTitle>
        <DialogDescription className="mt-1 truncate pr-6">{thread.title}</DialogDescription>
        <div className="my-4 flex flex-col items-center gap-1 rounded-2xl border bg-muted/35 py-4">
          <Picture color={color} face={current.face} width={88} />
          <span className="text-sm font-medium">
            {color} · {current.face}
          </span>
        </div>
        <div className="flex items-center justify-between gap-2">
          <CrabToggle />
          <span role="status" className="text-xs text-muted-foreground">
            {temporary ? "Temporary changes only" : "On this device"}
          </span>
        </div>
        {prefs.enabled && (
          <>
            <div className="mt-5 mb-2 flex items-center justify-between gap-2">
              <h3 className="text-sm font-medium">Expression</h3>
              <button
                className="text-xs text-muted-foreground hover:underline disabled:opacity-60"
                disabled={!prefs.agents[t]?.face}
                onClick={() => edit("face")}
              >
                Automatic
              </button>
            </div>
            <div
              role="group"
              aria-label="Expression"
              className="grid grid-cols-3 gap-1 sm:grid-cols-6"
            >
              {faces.map((face) => (
                <button
                  key={face}
                  aria-pressed={current.face === face}
                  className={option}
                  onClick={() => edit("face", face)}
                >
                  <Picture color={current.color} face={face} width={42} />
                  {face}
                </button>
              ))}
            </div>
            <div className="mt-4 mb-2 flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-sm font-medium">Shell color</h3>
              <div
                role="group"
                aria-label="Color applies to"
                className="flex gap-1 rounded-lg bg-muted p-1"
              >
                {(["agent", "project"] as const).map((mode) => (
                  <button
                    key={mode}
                    aria-pressed={scope === mode}
                    className="rounded-md px-2 py-1 text-xs aria-pressed:bg-background aria-pressed:shadow-sm"
                    onClick={() => choose(mode)}
                  >
                    {mode === "agent" ? "This agent" : "Project default"}
                  </button>
                ))}
              </div>
            </div>
            <div
              className="grid grid-cols-4 gap-1 sm:grid-cols-8"
              role="group"
              aria-label="Shell color"
            >
              {colors.map((c) => (
                <button
                  key={c}
                  aria-label={c}
                  title={c}
                  className={option}
                  aria-pressed={color === c}
                  onClick={() => edit("color", c)}
                >
                  <Picture color={c} face={current.face} width={36} />
                </button>
              ))}
            </div>
            <p className="mt-2 text-xs text-muted-foreground">
              {scope === "project"
                ? "Applies to agents in this project unless they have their own color."
                : prefs.agents[t]?.color
                  ? "This agent has its own color."
                  : "Following the project color."}
            </p>
          </>
        )}
        <div className="mt-5 flex items-center justify-between gap-3">
          {prefs.enabled && (
            <Button
              variant="ghost"
              size="sm"
              disabled={scope === "project" ? !prefs.projects[p] : !prefs.agents[t]?.color}
              onClick={() => edit("color")}
            >
              {scope === "project" ? "Reset project color" : "Use project color"}
            </Button>
          )}
          <Button size="sm" className="ml-auto" onClick={close}>
            Done
          </Button>
        </div>
      </DialogPopup>
    </Dialog>
  );
}

export function CrabButton({ thread }: { thread: CrabTarget }) {
  const [open, show] = useState(false);
  const { prefs } = usePrefs();
  const crab = identity(thread, prefs);
  return (
    <>
      {prefs.enabled && (
        <button
          type="button"
          className="mr-1 flex shrink-0 cursor-pointer items-center rounded-md hover:bg-muted [-webkit-app-region:no-drag]"
          aria-label={"Customize crab for " + thread.title}
          title={crab.color + " · " + crab.face + " · Customize crab"}
          onClick={() => show(true)}
        >
          <Picture
            {...crab}
            width={25}
            pose={crabPose(
              thread,
              thread.runtime?.status === "idle" &&
                backgroundWorkHoldsCompletion(thread.pendingBackgroundTasks ?? []),
            )}
          />
        </button>
      )}
      {open && <CrabEditor thread={thread} close={() => show(false)} />}
    </>
  );
}
