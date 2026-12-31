// Keep comparison data ephemeral. Diffs and tool output may contain private source.
interface Candidate {
  readonly environmentId: string;
  readonly projectId: string;
  readonly id: string;
  readonly createdAt: string;
  readonly worktreePath: string | null;
}

export const candidateKey = (thread: Candidate) =>
  JSON.stringify([thread.environmentId, thread.id]);

export function sameProject(a: Candidate, b: Candidate) {
  return a.environmentId === b.environmentId && a.projectId === b.projectId;
}

// The multi-model sender supplies a shared creation timestamp. Titles can be regenerated.
export function suggestedGroups<T extends Candidate>(threads: readonly T[]) {
  const groups = new Map<string, T[]>();
  for (const thread of threads) {
    if (!thread.worktreePath) continue;
    const key = JSON.stringify([thread.environmentId, thread.projectId, thread.createdAt]);
    const group = groups.get(key) ?? [];
    if (!group.some((other) => other.worktreePath === thread.worktreePath)) group.push(thread);
    groups.set(key, group);
  }
  return [...groups.values()].filter((group) => group.length > 1);
}

interface Change {
  readonly side: "+" | "-";
  readonly number: number;
  readonly text: string;
}
interface Range {
  start: number;
  end: number;
}
export interface FilePatch {
  path: string;
  original: string;
  baseBlob: string | null;
  added: number;
  removed: number;
  preview: Change[];
  ranges: Range[];
}

function filename(header: string) {
  const path = header.split("\t", 1)[0] ?? "";
  return path.replace(/^[ab]\//, "");
}

// Use original file coordinates. Even positions are lines, odd positions are insertion
// points between lines. Context and an adjacent edit never count as a shared change.
function mark(file: FilePatch, position: number) {
  const last = file.ranges.at(-1);
  if (last && position <= last.end + 1) last.end = Math.max(last.end, position);
  else file.ranges.push({ start: position, end: position });
}

export function readPatch(input: string) {
  const files: FilePatch[] = [];
  let file: FilePatch | undefined;
  let oldLine = 0;
  let newLine = 0;
  let inHunk = false;
  let replacing = false;
  let incomplete = input.length > 2_000_000 || input.endsWith("\n[truncated]");
  // Bound both work and allocations, including patches with millions of blank lines.
  const lines = input.slice(0, 2_000_000).split("\n", 50_001);
  if (lines.length > 50_000) incomplete = true;
  for (const line of lines) {
    if (line.startsWith("diff --git ")) {
      if (files.length === 250) {
        incomplete = true;
        break;
      }
      const path = line.slice(11);
      const split = path.indexOf(" b/");
      file = {
        path: split === -1 ? path : path.slice(split + 3),
        original: split === -1 ? path : filename(path.slice(0, split)),
        baseBlob: null,
        added: 0,
        removed: 0,
        preview: [],
        ranges: [],
      };
      files.push(file);
      inHunk = false;
      continue;
    }
    if (!file) {
      if (line) incomplete = true;
      continue;
    }
    const hunk = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,\d+)? @@/.exec(line);
    if (hunk) {
      oldLine = Number(hunk[1]) + (hunk[2] === "0" ? 1 : 0);
      newLine = Number(hunk[3]);
      inHunk = true;
      replacing = false;
    } else if (!inHunk) {
      if (line.startsWith("index "))
        file.baseBlob = /^index ([\da-f]+)\.\./.exec(line)?.[1] ?? null;
      if (line.startsWith("--- ")) file.original = filename(line.slice(4));
      if (line.startsWith("+++ ")) {
        file.path = filename(line.slice(4));
        if (file.path === "/dev/null") file.path = file.original;
        if (file.original === "/dev/null") file.original = file.path;
      }
    } else if (line.startsWith(" ")) {
      oldLine++;
      newLine++;
      replacing = false;
    } else if (line.startsWith("+") || line.startsWith("-")) {
      const add = line.startsWith("+");
      if (add) {
        if (!replacing) mark(file, oldLine * 2 - 1);
        file.added++;
      } else {
        replacing = true;
        mark(file, oldLine * 2);
        file.removed++;
      }
      const number = add ? newLine++ : oldLine++;
      if (file.preview.length < 160) {
        file.preview.push({ side: add ? "+" : "-", number, text: line.slice(1) });
      }
    }
  }
  return { files, incomplete };
}

export function overlap(a: FilePatch, b: FilePatch) {
  if (a.path !== b.path && a.original !== b.original) return null;
  if (a.original !== b.original || !a.baseBlob || a.baseBlob !== b.baseBlob) {
    return "Compare bases";
  }
  if (a.ranges.length === 0 || b.ranges.length === 0) return "Inspect file";
  let i = 0;
  let j = 0;
  while (i < a.ranges.length && j < b.ranges.length) {
    const x = a.ranges[i]!;
    const y = b.ranges[j]!;
    if (x.end < y.start) i++;
    else if (y.end < x.start) j++;
    else {
      const point = Math.max(x.start, y.start);
      if (/^0+$/.test(a.baseBlob)) return "Both added this file";
      return point % 2 ? `Insert after line ${(point - 1) / 2}` : `Base line ${point / 2}`;
    }
  }
  return null;
}

export function relativeToolPath(name: string, root: string | null) {
  if (root?.includes("\\")) {
    root = root.replaceAll("\\", "/");
    name = name.replaceAll("\\", "/");
  }
  return root && name.startsWith(root + "/") ? name.slice(root.length + 1) : name;
}

type ToolEdit = {
  model: string;
  fileName: string;
  diff: string;
};

// Match only completed file tools with the same path, side, coordinate and exact text.
// Unmatched lines could be shell, editor or imported edits. Never infer a human author.
export function toolEvidence(edits: readonly ToolEdit[], root: string | null) {
  const matches = new Map<string, string | null>();
  let budget = 2_000_000;
  for (const edit of edits) {
    if (edit.diff.length > budget) break;
    budget -= edit.diff.length;
    const path = relativeToolPath(edit.fileName, root);
    const patch = edit.diff.startsWith("@@ ")
      ? "diff --git a/file b/file\n" + edit.diff
      : edit.diff;
    for (const file of readPatch(patch).files) {
      if (file.path !== path && !edit.diff.startsWith("@@ ")) continue;
      for (const line of file.preview) {
        const key = changeKey(path, line);
        const prior = matches.get(key);
        matches.set(key, prior === undefined || prior === edit.model ? edit.model : null);
      }
    }
  }
  return (path: string, line: Change) => matches.get(changeKey(path, line)) ?? null;
}

function changeKey(path: string, line: Change) {
  return JSON.stringify([path, line.side, line.number, line.text]);
}

export function testActivity(
  commands: readonly {
    input: string;
    exitCode?: number | undefined;
    outputIndicatesFailure?: boolean | undefined;
    status: string;
  }[],
) {
  let successful = 0;
  let failed = 0;
  let unknown = 0;
  for (const command of commands) {
    // Classify simple invocations only. Do not interpret quoted shell strings or pipelines.
    const text = command.input.trim();
    if (
      /[\n;&|`]/.test(text) ||
      !/^(?:(?:npm|pnpm|yarn|bun) (?:run )?test|(?:npx )?(?:vitest|jest|playwright test)|(?:cargo|go) test|(?:python3? -m )?pytest|node --test)(?:\s|$)/.test(
        text,
      )
    )
      continue;
    if (
      command.status === "failed" ||
      command.outputIndicatesFailure ||
      (command.exitCode ?? 0) !== 0
    ) {
      failed++;
    } else if (command.exitCode === 0 && command.status === "completed") {
      successful++;
    } else {
      unknown++;
    }
  }
  return { successful, failed, unknown };
}
