import { useAtomValue } from "@effect/atom-react";
import { liveShellEnvironmentIdsAtom } from "../../state/shell";
import { useState } from "react";
import {
  ActivityIcon,
  ArrowUpRightIcon,
  CheckCheckIcon,
  CircleHelpIcon,
  Columns2Icon,
  CpuIcon,
  InboxIcon,
  MoonIcon,
  RadarIcon,
  TicketIcon,
} from "lucide-react";
import type {
  EnvironmentThreadShell as Thread,
  EnvironmentProject,
} from "@t3tools/client-runtime/state/models";
import { scopeProjectRef } from "@t3tools/client-runtime/environment";
import type { EnvironmentId } from "@t3tools/contracts";
import { useComposerDraftStore } from "../../composerDraftStore";
import { useNowMinute } from "../../hooks/useNowMinute";
import type { NewThreadHandler } from "../../hooks/useHandleNewThread";
import { Dialog, DialogPopup, DialogTitle } from "../ui/dialog";
import { missionRow, missionSections, type MissionBucket } from "./missionRows";
import { ticketStorageKey, ticketPrompt, type Ticket } from "./tickets";
import { Arena } from "./Arena";
import { Resources } from "./Resources";
import { Tasks } from "./Tasks";

const tabs = [
  ["Inbox", InboxIcon],
  ["Model Arena", Columns2Icon],
  ["Resources", CpuIcon],
  ["Issues", TicketIcon],
] as const;
const styles = {
  "Needs you": [CircleHelpIcon, "text-amber-600 dark:text-amber-400"],
  Working: [ActivityIcon, "text-sky-600 dark:text-sky-400"],
  Review: [CheckCheckIcon, "text-emerald-600 dark:text-emerald-400"],
  Sleeping: [MoonIcon, "text-muted-foreground"],
} as const;

interface Props {
  threads: readonly Thread[];
  projects: readonly EnvironmentProject[];
  labels: ReadonlyMap<EnvironmentId, string>;
  connected: readonly EnvironmentId[];
  navigate: (thread: Thread) => void;
  draft: NewThreadHandler;
  newThread: () => void;
}

export function MissionControl({
  threads,
  projects,
  labels,
  connected: online,
  navigate,
  draft,
  newThread,
}: Props) {
  const [visible, show] = useState(false);
  const [tab, select] = useState<(typeof tabs)[number][0]>("Inbox");
  const [filter, setFilter] = useState<MissionBucket | null>(null);
  const [query, search] = useState("");
  const [machine, setMachine] = useState("");
  const [error, setError] = useState("");
  const now = useNowMinute();
  const snapshots = useAtomValue(liveShellEnvironmentIdsAtom);
  const connected = online.filter((id) => snapshots.has(id));
  const live = new Set(connected);
  const active = threads.filter((t) => live.has(t.environmentId) && !t.archivedAt && !t.deletedAt);
  const rows = active.flatMap((t) => missionRow(t, live, now) ?? []);
  const count = rows.filter((r) => r.bucket === "Needs you").length;
  const choices = projects.filter(
    (p) => live.has(p.environmentId) && !p.archivedAt && !p.isScratch,
  );
  const label = (p: EnvironmentProject) =>
    p.title + " · " + (labels.get(p.environmentId) ?? p.environmentId);
  const byProject = new Map(
    projects.map((p) => [JSON.stringify([p.environmentId, p.id]), label(p)]),
  );
  const location = (t: Thread) =>
    byProject.get(JSON.stringify([t.environmentId, t.projectId])) ??
    labels.get(t.environmentId) ??
    t.environmentId;
  const sections =
    visible && tab === "Inbox" ? missionSections(rows, machine || null, query, location) : [];
  const shown = sections.filter((s) => (!filter || s.title === filter) && s.data.length);
  const open = (t: Thread) => {
    show(false);
    navigate(t);
  };
  const prepare = async (project: EnvironmentProject, prompt: string, ticket?: Ticket) => {
    const result = await draft(scopeProjectRef(project.environmentId, project.id), {
      prompt,
      envMode: "worktree",
      worktreePath: null,
      branch: null,
    });
    if (
      !result ||
      useComposerDraftStore.getState().getComposerDraft(result.draftId)?.prompt !== prompt
    ) {
      throw Error("Draft changed");
    }
    if (ticket) {
      try {
        localStorage.setItem(
          ticketStorageKey(project.environmentId, project.id, result.threadId),
          ticket.url,
        );
      } catch {
        setError("Draft prepared. This device could not save its issue link.");
        return;
      }
    }
    show(false);
  };
  return (
    <>
      <button
        type="button"
        onClick={() => {
          select("Inbox");
          setError("");
          setMachine("");
          search("");
          setFilter(null);
          show(true);
        }}
        className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-sm hover:bg-sidebar-accent [-webkit-app-region:no-drag]"
      >
        <RadarIcon className="size-4 text-muted-foreground" />
        Mission Control
        {count > 0 && (
          <span
            aria-label={count + " need attention"}
            className="ml-auto rounded-full bg-amber-500/15 px-2 text-xs font-medium text-amber-600 dark:text-amber-400"
          >
            {count}
          </span>
        )}
      </button>
      <Dialog open={visible} onOpenChange={show}>
        <DialogPopup className="h-[min(80dvh,800px)] max-w-[1100px] gap-0 overflow-hidden p-0">
          <div className="flex items-center gap-3 px-5 pb-3 pt-5">
            <RadarIcon className="size-5" />
            <DialogTitle>Mission Control</DialogTitle>
            <span className="text-xs text-muted-foreground">{connected.length} connected</span>
          </div>
          <nav aria-label="Mission Control" className="flex gap-1 overflow-x-auto border-b px-4">
            {tabs.map(([name, Icon]) => (
              <button
                key={name}
                aria-pressed={tab === name}
                className="flex shrink-0 items-center gap-2 border-b-2 border-transparent px-3 py-2.5 text-sm font-medium text-muted-foreground hover:text-foreground aria-pressed:border-primary aria-pressed:text-foreground"
                onClick={() => {
                  select(name);
                  setError("");
                }}
              >
                <Icon className="size-4" />
                {name}
              </button>
            ))}
          </nav>
          {error && (
            <p className="px-5 pt-3 text-sm text-destructive" role="alert">
              {error}
            </p>
          )}
          <div key={tab} className="min-h-0 flex-1 overflow-y-auto p-5">
            {visible && tab === "Inbox" && (
              <div className="space-y-4">
                <div className="flex flex-wrap gap-2">
                  <input
                    type="search"
                    className="min-w-0 flex-1 rounded-lg border bg-background px-3 py-2 text-sm"
                    aria-label="Filter agents"
                    placeholder="Find a project, model, branch or thread…"
                    value={query}
                    onChange={(e) => search(e.target.value)}
                  />
                  <select
                    className="min-w-0 max-w-full rounded-lg border bg-background px-3 py-2 text-sm"
                    aria-label="Filter by machine"
                    value={machine}
                    onChange={(e) => setMachine(e.target.value)}
                  >
                    <option value="">All machines</option>
                    {machine && !connected.some((id) => id === machine) && (
                      <option value={machine}>Disconnected</option>
                    )}
                    {connected.map((id) => (
                      <option key={id} value={id}>
                        {labels.get(id) ?? id}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                  {sections.map(({ title, data }) => {
                    const [Icon, tone] = styles[title];
                    return (
                      <button
                        key={title}
                        aria-pressed={filter === title}
                        onClick={() => setFilter(filter === title ? null : title)}
                        className="flex flex-wrap items-center gap-2 rounded-xl border bg-muted/20 p-3 text-sm font-medium hover:bg-muted aria-pressed:border-primary"
                      >
                        <Icon className={"size-4 " + tone} />
                        {title}
                        <span className="ml-auto text-base tabular-nums">{data.length}</span>
                      </button>
                    );
                  })}
                </div>
                {!shown.length && (
                  <div className="py-14 text-center text-sm text-muted-foreground">
                    {connected.length === 0
                      ? "Connect a machine to see live threads."
                      : query || filter || machine
                        ? "No threads match these filters."
                        : "No active requests or recent runs."}
                    {(filter || query || machine) && (
                      <button
                        className="ml-2 underline"
                        onClick={() => {
                          setFilter(null);
                          search("");
                          setMachine("");
                        }}
                      >
                        Clear filters
                      </button>
                    )}
                  </div>
                )}
                {shown.map(({ title, data }) => (
                  <section key={title}>
                    <h3 className="mb-2 text-xs font-medium text-muted-foreground">
                      {title}
                      {title === "Sleeping" ? " · snoozed until" : ""}
                    </h3>
                    <div className="divide-y rounded-xl border">
                      {data.map(({ key, thread: t, time, reason }) => (
                        <button
                          key={key}
                          onClick={() => open(t)}
                          className="group flex w-full items-center gap-3 px-3 py-2.5 text-left text-sm hover:bg-muted/60"
                        >
                          <span className="min-w-0 flex-1">
                            <span className="block truncate font-medium">{t.title}</span>
                            <span className="block truncate text-xs text-muted-foreground">
                              {[location(t), t.branch, t.modelSelection.model]
                                .filter(Boolean)
                                .join("  ·  ")}
                            </span>
                          </span>
                          <span className="text-right text-xs">
                            <span className={styles[title][1]}>{reason}</span>
                            <span className="block text-muted-foreground">
                              {time
                                ? new Date(time).toLocaleString(undefined, {
                                    dateStyle: "short",
                                    timeStyle: "short",
                                  })
                                : ""}
                            </span>
                          </span>
                          <ArrowUpRightIcon className="size-4 text-muted-foreground group-hover:text-foreground" />
                        </button>
                      ))}
                    </div>
                  </section>
                ))}
              </div>
            )}
            {visible && tab === "Model Arena" && (
              <Arena
                threads={active}
                open={open}
                newThread={(prompt, t) => {
                  if (!prompt || !t) {
                    show(false);
                    newThread();
                    return;
                  }
                  const project = choices.find(
                    (p) => p.environmentId === t.environmentId && p.id === t.projectId,
                  );
                  if (!project) {
                    setError("Reconnect or unarchive this project before starting review.");
                    return;
                  }
                  void prepare(project, prompt).catch(() =>
                    setError("Could not prepare the review. Check the project and draft."),
                  );
                }}
              />
            )}
            {visible && tab === "Resources" && <Resources threads={active} open={open} />}
            {visible && tab === "Issues" && (
              <Tasks
                projects={choices}
                label={label}
                threads={active}
                open={open}
                start={(project, ticket) => prepare(project, ticketPrompt(ticket), ticket)}
              />
            )}
          </div>
        </DialogPopup>
      </Dialog>
    </>
  );
}
