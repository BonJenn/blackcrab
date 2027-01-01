// Runs only in the desktop main process. No generic URL, headers or queries cross IPC.
type Row = Record<string, unknown>;
function record(value: unknown): Row {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw Error();
  return value as Row;
}
function field(value: unknown, limit = 256) {
  if (typeof value !== "string" || value.length > limit || /[\r\n\0]/.test(value)) throw Error();
  return value.trim();
}
function title(value: unknown) {
  if (typeof value !== "string" || !value.trim()) throw Error();
  return value.replace(/\s+/g, " ").trim().slice(0, 320);
}

export function trustedWindow(event: unknown) {
  const e = event as {
    sender?: { mainFrame?: unknown; getType?: () => string };
    senderFrame?: { url: string };
  };
  try {
    if (
      !e?.senderFrame ||
      e.senderFrame !== e.sender?.mainFrame ||
      e.sender.getType?.() !== "window"
    )
      return false;
    const url = new URL(e.senderFrame.url);
    return url.protocol === "blackcrab:" && url.host === "app" && !url.username && !url.password;
  } catch {
    return false;
  }
}

async function request(url: string, auth: string, data?: object) {
  // @effect-diagnostics-next-line globalFetch:off - Enforce no redirects or cookies and a byte limit on this main-process stream.
  const response = await fetch(url, {
    method: data ? "POST" : "GET",
    redirect: "error",
    credentials: "omit",
    signal: AbortSignal.timeout(15000),
    headers: {
      Accept: "application/json",
      ...(auth && { Authorization: auth }),
      ...(data && { "Content-Type": "application/json" }),
    },
    ...(data && { body: JSON.stringify(data) }),
  });
  if (!response.ok || !response.body) throw Error();
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    for (;;) {
      const part = await reader.read();
      if (part.done) break;
      size += part.value.length;
      if (size > 4 * 1024 * 1024) throw Error();
      chunks.push(part.value);
    }
  } finally {
    await reader.cancel();
  }
  return JSON.parse(Buffer.concat(chunks).toString("utf8")) as unknown;
}

async function list(input: unknown) {
  const { provider, scope, email, secret } = record(input);
  const key = field(secret, 4096);
  const project = field(scope);
  if (provider === "GitHub" && /^[\w-]+\/[\w.-]+$/.test(project) && !/\/\.{1,2}$/.test(project)) {
    const raw = await request(
      "https://api.github.com/repos/" + project + "/issues?state=open&per_page=50",
      key ? "Bearer " + key : "",
    );
    if (!Array.isArray(raw)) throw Error();
    return raw
      .map(record)
      .filter((r) => !r.pull_request)
      .map((r) => {
        if (!Number.isSafeInteger(r.number) || Number(r.number) < 1) throw Error();
        return {
          key: "#" + r.number,
          title: title(r.title),
          url: "https://github.com/" + project + "/issues/" + r.number,
        };
      });
  }
  if (!key) throw Error();
  if (provider === "Linear") {
    const result = record(
      await request("https://api.linear.app/graphql", key, {
        query:
          '{ viewer { assignedIssues(first: 50, filter: { state: { type: { nin: ["completed", "canceled"] } } }) { nodes { identifier title url } } } }',
      }),
    );
    const rows = record(record(record(result.data).viewer).assignedIssues).nodes;
    if (result.errors || !Array.isArray(rows)) throw Error();
    return rows.map(record).map((r) => {
      const url = new URL(field(r.url, 2048));
      if (
        url.origin !== "https://linear.app" ||
        url.username ||
        url.password ||
        !/^\/[\w-]+\/issue\/[\w-]+(?:\/|$)/.test(url.pathname)
      )
        throw Error();
      return {
        key: field(r.identifier),
        title: title(r.title),
        url: url.origin + url.pathname.split("/").slice(0, 4).join("/"),
      };
    });
  }
  if (provider === "Jira" && /^[a-z0-9][a-z0-9-]{0,61}$/i.test(project)) {
    const user = field(email);
    if (!/^[^\s:@]+@[^\s:@]+$/.test(user)) throw Error();
    const base = "https://" + project + ".atlassian.net";
    const { issues } = record(
      await request(
        base + "/rest/api/3/search/jql",
        "Basic " + Buffer.from(user + ":" + key).toString("base64"),
        {
          jql: "assignee = currentUser() AND statusCategory != Done ORDER BY updated DESC",
          fields: ["summary"],
          maxResults: 50,
        },
      ),
    );
    if (!Array.isArray(issues)) throw Error();
    return issues.map(record).map((r) => {
      const id = field(r.key);
      if (!/^[A-Z][A-Z0-9_]*-\d+$/.test(id)) throw Error();
      return { key: id, title: title(record(r.fields).summary), url: base + "/browse/" + id };
    });
  }
  throw Error();
}

export async function readIssues(input: unknown, event: unknown) {
  if (!trustedWindow(event)) return null;
  try {
    return await list(input);
  } catch {
    return null;
  } // Never surface network errors, response bodies or authorization headers.
}
