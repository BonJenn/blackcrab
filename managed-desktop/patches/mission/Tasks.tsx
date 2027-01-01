import { useState } from "react";
import type {
  EnvironmentProject,
  EnvironmentThreadShell,
} from "@t3tools/client-runtime/state/models";
import { parseTicket, ticketStorageKey, type IssueReader, type Ticket } from "./tickets";

const inputClass = "min-w-0 rounded-lg border bg-background px-3 py-2 text-sm";
const buttonClass =
  "rounded-lg bg-primary px-3 py-2 text-sm font-medium text-primary-foreground disabled:opacity-40";
const projectKey = (p: EnvironmentProject) => JSON.stringify([p.environmentId, p.id]);

function linkedTicket(t: EnvironmentThreadShell) {
  try {
    return parseTicket(
      localStorage.getItem(ticketStorageKey(t.environmentId, t.projectId, t.id)) ?? "",
    );
  } catch {
    return null;
  }
}

export function Tasks({
  projects,
  threads,
  label,
  start,
  open,
}: {
  projects: readonly EnvironmentProject[];
  threads: readonly EnvironmentThreadShell[];
  label: (p: EnvironmentProject) => string;
  start: (p: EnvironmentProject, ticket: Ticket) => Promise<void>;
  open: (t: EnvironmentThreadShell) => void;
}) {
  const [destination, setDestination] = useState(
    projects.length === 1 ? projectKey(projects[0]!) : "",
  );
  const [provider, setProvider] = useState("GitHub");
  const [paste, setPaste] = useState("");
  const [rows, setRows] = useState<Ticket[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const project = projects.find((p) => projectKey(p) === destination);
  const ticket = parseTicket(paste);
  const reader = (window as Window & { blackcrabIssues?: IssueReader }).blackcrabIssues;
  const launch = async (item: Ticket) => {
    if (!project || busy) return;
    setBusy(true);
    setMessage("");
    try {
      await start(project, item);
    } catch {
      setMessage("Could not prepare this draft. Check the project connection and try again.");
    } finally {
      setBusy(false);
    }
  };
  const links = threads.flatMap((t) => {
    if (!project || t.environmentId !== project.environmentId || t.projectId !== project.id)
      return [];
    const issue = linkedTicket(t);
    return issue ? [{ t, issue }] : [];
  });
  return (
    <div className="space-y-5">
      <label className="grid gap-2 text-sm font-medium">
        Destination project
        <select
          className={inputClass}
          disabled={busy}
          value={destination}
          onChange={(e) => setDestination(e.target.value)}
        >
          <option value="">Choose a connected Git project</option>
          {projects.map((p) => (
            <option key={projectKey(p)} value={projectKey(p)}>
              {label(p)} · {p.workspaceRoot}
            </option>
          ))}
        </select>
      </label>
      <section className="space-y-2">
        <h3 className="text-sm font-medium">Start from an issue</h3>
        <div className="flex flex-wrap gap-2">
          <input
            className={inputClass + " flex-1"}
            aria-label="Issue URL"
            value={paste}
            onChange={(e) => setPaste(e.target.value)}
            placeholder="GitHub, Linear or Jira Cloud issue URL"
          />
          <button
            className={buttonClass}
            disabled={!ticket || !project || busy}
            onClick={() => ticket && void launch(ticket)}
          >
            Prepare draft
          </button>
        </div>
        <p className="text-xs text-muted-foreground">
          {paste && !ticket
            ? "Enter an HTTPS issue link from github.com, linear.app or your-site.atlassian.net."
            : "Review the draft before sending. Sending starts a new worktree. Only the issue link and selected title go into the draft."}
        </p>
      </section>
      {reader && (
        <section className="rounded-xl border p-4">
          <h3 className="mb-3 text-sm font-medium">Browse open issues</h3>
          <form
            className="grid gap-3"
            key={provider}
            onSubmit={async (e) => {
              e.preventDefault();
              if (busy) return;
              const data = new FormData(e.currentTarget);
              const value = (key: string) => String(data.get(key) ?? "").trim();
              e.currentTarget.reset();
              setBusy(true);
              setRows(null);
              setMessage("");
              try {
                const items = await reader({
                  provider,
                  scope: value("scope"),
                  email: value("email"),
                  secret: value("secret"),
                });
                if (!items) throw Error();
                setRows(items);
              } catch {
                setMessage(
                  "Could not load issues. Check access, project and credentials, or paste an issue URL.",
                );
              } finally {
                setBusy(false);
              }
            }}
          >
            <div className="flex flex-wrap gap-2">
              <select
                className={inputClass}
                aria-label="Issue provider"
                disabled={busy}
                value={provider}
                onChange={(e) => {
                  setProvider(e.target.value);
                  setRows(null);
                  setMessage("");
                }}
              >
                <option>GitHub</option>
                <option>Linear</option>
                <option>Jira</option>
              </select>
              {provider !== "Linear" && (
                <input
                  name="scope"
                  required
                  className={inputClass + " flex-1"}
                  aria-label={provider === "Jira" ? "Jira site name" : "GitHub repository"}
                  placeholder={
                    provider === "GitHub" ? "owner/repository" : "Site name before .atlassian.net"
                  }
                />
              )}
              {provider === "Jira" && (
                <input
                  name="email"
                  required
                  type="email"
                  className={inputClass}
                  aria-label="Atlassian email"
                  placeholder="Atlassian email"
                />
              )}
              <input
                name="secret"
                className={inputClass + " flex-1"}
                required={provider !== "GitHub"}
                aria-label="API credential"
                type="password"
                autoComplete="off"
                placeholder={
                  provider === "GitHub"
                    ? "Token (optional for public repos)"
                    : provider === "Linear"
                      ? "Personal API key"
                      : "API token"
                }
              />
              <button disabled={busy} className={buttonClass}>
                Load issues
              </button>
            </div>
            <p className="text-xs text-muted-foreground">
              {provider === "GitHub"
                ? "Recent open repository issues"
                : "Open issues assigned to you"}{" "}
              · Up to 50 results. Credentials go directly to {provider} from this computer and are
              never saved by Blackcrab.
            </p>
          </form>
          {rows?.length === 0 && <p className="mt-3 text-sm">No open issues found.</p>}
          {rows?.map((item) => (
            <button
              key={item.url}
              className="mt-2 flex w-full items-center gap-3 rounded-lg p-2 text-left text-sm hover:bg-muted disabled:opacity-50"
              disabled={!project || busy}
              onClick={() => void launch(item)}
            >
              <span className="font-mono text-xs">{item.key}</span>
              <span className="flex-1">{item.title}</span>
              <span className="text-xs">Prepare draft →</span>
            </button>
          ))}
        </section>
      )}
      {busy && <p role="status">Working…</p>}
      {message && (
        <p role="alert" className="text-sm text-destructive">
          {message}
        </p>
      )}
      {links.length > 0 && (
        <section>
          <h3 className="mb-2 text-sm font-medium">Linked threads on this device</h3>
          {links.map(({ t, issue }) => (
            <button
              key={t.id}
              onClick={() => open(t)}
              className="flex w-full items-center gap-3 rounded-lg p-2 text-sm hover:bg-muted"
            >
              <span className="font-mono text-xs">{issue.key}</span>
              <span className="flex-1 truncate text-left">{t.title}</span>
              <span className="text-xs text-muted-foreground">
                {t.pullRequests.length
                  ? t.pullRequests.map((pr) => "#" + pr.number).join(", ")
                  : t.branch}
              </span>
            </button>
          ))}
        </section>
      )}
    </div>
  );
}
