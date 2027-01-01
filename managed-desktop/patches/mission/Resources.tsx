import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import {
  AuthDiagnosticsReadScope,
  AuthOrchestrationReadScope,
  AuthSettingsWriteScope,
  isManagedSettingPath,
  type BackgroundActivityProfile,
  type EnvironmentId,
  type ThreadId,
} from "@t3tools/contracts";
import * as Option from "effect/Option";
import { useState } from "react";
import { useNowMinute } from "../../hooks/useNowMinute";
import { useUpdateEnvironmentSettings } from "../../hooks/useSettings";
import { formatBytes } from "../../lib/formatBytes";
import { useResourceTelemetry } from "../../lib/resourceTelemetryState";
import {
  useConnectedEnvironmentIds,
  useEnvironments,
  type EnvironmentPresentation,
} from "../../state/environments";
import { useEnvironmentQuery } from "../../state/query";
import { serverEnvironment } from "../../state/server";
import { useEnvironmentScope } from "../../state/session";
import { useEnvironmentThread } from "../../state/threads";
import { resolveBackgroundActivityProfileOption } from "../settings/SettingsPanels.logic";
import { Button } from "../ui/button";
import { idleMinutes, providerState, providerUsage } from "./resourceState";

type Props = {
  threads: readonly EnvironmentThreadShell[];
  open: (thread: EnvironmentThreadShell) => void;
};

export function Resources({ threads, open }: Props) {
  const { environments } = useEnvironments();
  const connected = useConnectedEnvironmentIds();
  const [choice, setChoice] = useState<EnvironmentId | null>(() =>
    environments.length === 1 ? (environments[0]?.environmentId ?? null) : null,
  );
  const hosts = environments.filter((env) => connected.includes(env.environmentId));
  // Don't silently retarget a control when the selected machine goes offline.
  const selectedId = choice;
  const selected = hosts.find((env) => env.environmentId === selectedId);
  if (!hosts.length) return <p className="p-4 text-sm">Connect a machine to see resource usage.</p>;
  return (
    <div className="space-y-4 text-sm">
      <div className="flex flex-wrap items-center gap-2" role="group" aria-label="Resource host">
        {hosts.map(({ environmentId, label }) => (
          <Button
            key={environmentId}
            size="sm"
            variant={environmentId === selectedId ? "secondary" : "outline"}
            aria-pressed={environmentId === selectedId}
            onClick={() => setChoice(environmentId)}
          >
            {label}
          </Button>
        ))}
      </div>
      {selected ? (
        <HostResources
          key={selected.environmentId}
          host={selected}
          open={open}
          threads={threads.filter((thread) => thread.environmentId === selected.environmentId)}
        />
      ) : (
        <p className="text-muted-foreground">
          Choose a connected machine to inspect its resources.
        </p>
      )}
    </div>
  );
}

function Metric({ title, value, hint }: { title: string; value: string; hint: string }) {
  return (
    <div className="min-w-0 rounded-xl border border-border bg-muted/25 p-3">
      <p className="text-xs text-muted-foreground">{title}</p>
      <p className="my-1 text-lg font-medium tabular-nums">{value}</p>
      <p className="text-xs text-muted-foreground">{hint}</p>
    </div>
  );
}

const profiles = [
  ["balanced", "Balanced"],
  ["performance", "Performance"],
  ["battery-saver", "Battery saver"],
] as const satisfies readonly (readonly [BackgroundActivityProfile, string])[];

function PowerProfile({ host }: { host: EnvironmentPresentation }) {
  const canWrite = useEnvironmentScope(host.environmentId, AuthSettingsWriteScope);
  const update = useUpdateEnvironmentSettings(host.environmentId);
  const config = host.serverConfig;
  if (!config) return null;
  const active = resolveBackgroundActivityProfileOption(config.settings);
  const managed = isManagedSettingPath(config.managedPolicy, "backgroundActivity");
  return (
    <section className="flex flex-wrap items-center justify-between gap-3 border-b border-border pb-4">
      <div className="min-w-48 flex-1">
        <h3 className="font-medium">Background checks</h3>
        <p className="text-xs text-muted-foreground">
          {managed
            ? "Managed by your organization."
            : active === "advanced"
              ? "Custom intervals are active. Edit them in Settings."
              : "Battery saver pauses background checks on battery power. This changes the whole machine."}
        </p>
      </div>
      {active !== "advanced" && (
        <div className="flex flex-wrap gap-1" role="group" aria-label="Background checks">
          {profiles.map(([profile, label]) => (
            <Button
              key={profile}
              size="compact"
              variant={active === profile ? "secondary" : "ghost"}
              disabled={managed || !canWrite || active === profile}
              aria-pressed={active === profile}
              onClick={() =>
                update({ backgroundActivity: { schemaVersion: 1, profile, overrides: {} } })
              }
            >
              {label}
            </Button>
          ))}
        </div>
      )}
    </section>
  );
}

function HostResources({ host, threads, open }: Props & { host: EnvironmentPresentation }) {
  const { environmentId } = host;
  const capabilities = host.serverConfig?.environment.capabilities;
  const diagnostics = useEnvironmentScope(environmentId, AuthDiagnosticsReadScope);
  const readable = useEnvironmentScope(environmentId, AuthOrchestrationReadScope);
  const telemetry = useResourceTelemetry(environmentId);
  const database = useEnvironmentQuery(
    readable && capabilities?.databaseStorage
      ? serverEnvironment.databaseStorage({ environmentId, input: {} })
      : null,
  );
  const cleanup = useEnvironmentQuery(
    readable && capabilities?.storageCleanupRun
      ? serverEnvironment.storageCleanupReport({ environmentId, input: {} })
      : null,
  );
  const sample = diagnostics && !telemetry.error ? telemetry.data : null;
  const healthy = sample?.health.native.status === "healthy";
  const all = healthy ? sample.groups.allT3 : null;
  const providers = healthy ? providerUsage(sample.processes) : null;
  const storage = database.isSuccess ? database.data : null;
  const report = cleanup.isSuccess ? cleanup.data : null;
  return (
    <>
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        <Metric
          title="Blackcrab CPU"
          value={all ? all.currentCpuPercent.toFixed(1) + "%" : "—"}
          hint={all ? all.processCount.toLocaleString() + " processes" : "No live sample"}
        />
        <Metric
          title="Resident memory"
          value={all ? formatBytes(all.currentRssBytes) : "—"}
          hint="All tracked processes"
        />
        <Metric
          title="Provider memory"
          value={providers ? formatBytes(providers.bytes) : "—"}
          hint={
            providers
              ? providers.count + " roots · " + providers.cpu.toFixed(1) + "% CPU"
              : "No live sample"
          }
        />
        <Metric
          title="Database on disk"
          value={storage ? formatBytes(storage.databaseBytes) : "—"}
          hint={storage ? formatBytes(storage.reclaimableBytes) + " reusable" : "No storage report"}
        />
      </div>
      {!healthy && (
        <div className="flex items-center gap-2 text-xs text-muted-foreground">
          {!diagnostics
            ? "Diagnostics permission is required for process metrics."
            : telemetry.isPending
              ? "Reading process metrics…"
              : "Live process metrics unavailable."}
          {diagnostics && !telemetry.isPending && (
            <Button size="compact" variant="outline" onClick={telemetry.refresh}>
              Refresh
            </Button>
          )}
        </div>
      )}
      <PowerProfile host={host} />
      {readable && <IdleSessions threads={threads} open={open} />}
      <details className="rounded-xl border border-border p-3">
        <summary className="cursor-pointer font-medium">
          Last storage cleanup {report && " · " + formatBytes(report.bytesFreed) + " freed"}
        </summary>
        {report ? (
          <div className="mt-2 space-y-2 text-xs">
            <p className="text-muted-foreground">
              {new Date(report.finishedAt).toLocaleString()} · {report.counts.kept} kept ·{" "}
              {report.counts.removed} removed · {report.counts.failed} failed
            </p>
            {report.entries.map((entry, i) => (
              <div
                className="flex items-start justify-between gap-3 border-t border-border pt-2"
                key={i}
              >
                <div className="min-w-0 wrap-anywhere">
                  <p>{entry.threadTitle || entry.path || entry.kind}</p>
                  <p className="text-muted-foreground">
                    {entry.outcome} · {entry.reason}
                  </p>
                </div>
                {entry.bytes != null && (
                  <span className="shrink-0 tabular-nums">{formatBytes(entry.bytes)}</span>
                )}
              </div>
            ))}
            {report.omittedCount > 0 && <p>{report.omittedCount} more entries omitted.</p>}
          </div>
        ) : (
          <p className="mt-2 text-xs text-muted-foreground">
            No cleanup report available for this machine.
          </p>
        )}
      </details>
    </>
  );
}

function IdleSessions({ threads, open }: Props) {
  const now = Date.parse(useNowMinute() + ":00.000Z");
  const [selected, select] = useState<ThreadId | null>(null);
  const [olderOnly, setOlderOnly] = useState(true);
  const idle = threads
    .flatMap((thread) => {
      const minutes = idleMinutes(thread, now);
      return minutes === null || (olderOnly && minutes < 30) ? [] : [{ thread, minutes }];
    })
    .sort((a, b) => b.minutes - a.minutes);
  return (
    <section>
      <div className="mb-1 flex items-center justify-between gap-3">
        <h3 className="font-medium">Automatic hibernation</h3>
        <label className="flex items-center gap-2 text-xs">
          <input
            type="checkbox"
            checked={olderOnly}
            onChange={(event) => setOlderOnly(event.currentTarget.checked)}
          />
          Idle 30 min or more
        </label>
      </div>
      <p className="mb-3 max-w-prose text-xs leading-relaxed text-muted-foreground">
        The host normally releases idle provider sessions after 30 minutes. Shared or background
        work can delay release. Inspect a thread to check its session. Send a message in the thread
        to continue.
      </p>
      <div className="max-h-64 overflow-y-auto rounded-xl border border-border">
        {!idle.length && (
          <p className="p-3 text-xs text-muted-foreground">No matching idle threads.</p>
        )}
        {idle.map(({ thread, minutes }) => (
          <div key={thread.id} className="border-b border-border p-2 last:border-0">
            <div className="flex items-center gap-2">
              <button
                type="button"
                className="min-w-0 flex-1 truncate text-left hover:underline"
                onClick={() => open(thread)}
              >
                {thread.title}
              </button>
              <span className="text-xs tabular-nums text-muted-foreground">
                {minutes.toLocaleString()} min
              </span>
              <Button
                size="compact"
                variant="outline"
                aria-expanded={selected === thread.id}
                onClick={() => select(selected === thread.id ? null : thread.id)}
              >
                {selected === thread.id ? "Hide" : "Inspect"}
              </Button>
            </div>
            {selected === thread.id && <SessionStatus thread={thread} />}
          </div>
        ))}
      </div>
    </section>
  );
}

// Subscribe to just the expanded row. Listing hundreds of idle threads must not
// fetch hundreds of transcripts or interpret elapsed time as proof of release.
function SessionStatus({ thread }: { thread: EnvironmentThreadShell }) {
  const detail = useEnvironmentThread(thread.environmentId, thread.id);
  const projection = Option.getOrNull(detail.data);
  const label =
    Option.isSome(detail.error) || detail.status === "deleted"
      ? "Status unavailable"
      : detail.status === "live" && projection
        ? providerState(projection)
        : "Checking session…";
  return (
    <p role="status" className="mt-1 text-xs text-muted-foreground">
      {thread.modelSelection.model} · {label}
    </p>
  );
}
