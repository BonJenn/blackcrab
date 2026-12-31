import assert from "node:assert/strict";
import test from "node:test";
import {
  candidateKey,
  overlap,
  readPatch,
  relativeToolPath,
  sameProject,
  suggestedGroups,
  testActivity,
  toolEvidence,
} from "./patches/mission/arenaLogic.ts";

const diff = (body, path = "app.ts", base = "dbbef01") =>
  `diff --git a/${path} b/${path}\nindex ${base}..abc3333 100644\n--- a/${path}\n+++ b/${path}\n${body}\n`;
const one = (...args) => readPatch(diff(...args)).files[0];
const patch = "@@ -5,3 +5,4 @@\n context\n-old\n+new\n+other\n trailing";

test("parallel suggestions do not mix environments, projects or shared worktrees", () => {
  const first = {
    environmentId: "local",
    projectId: "a",
    createdAt: "now",
    id: "1",
    worktreePath: "/one",
  };
  const second = { ...first, id: "2", worktreePath: "/two" };
  const remote = { ...second, environmentId: "remote" };
  assert.notEqual(candidateKey(remote), candidateKey(second));
  assert.equal(sameProject(first, remote), false);
  assert.deepEqual(
    suggestedGroups([
      first,
      second,
      remote,
      { ...second, id: "3" },
      { ...second, worktreePath: null },
      { ...second, projectId: "other" },
      { ...second, createdAt: "later" },
    ]),
    [[first, second]],
  );
});

test("parse actual change coordinates, excluding context and headers", () => {
  const { files, incomplete } = readPatch(
    diff(patch, "file name.ts") + diff("@@ -2 +2 @@\n--- old\n+++ new"),
  );
  assert.equal(incomplete, false);
  assert.equal(files[0].path, "file name.ts");
  assert.deepEqual(
    files.map((f) => [f.added, f.removed]),
    [
      [2, 1],
      [1, 1],
    ],
  );
  assert.deepEqual(files[0].preview, [
    { side: "-", number: 6, text: "old" },
    { side: "+", number: 6, text: "new" },
    { side: "+", number: 7, text: "other" },
  ]);
  assert.equal(files[1].preview[0].text, "-- old");
});

test("context, adjacent edits, different files and different base blobs cannot prove an overlap", () => {
  const file = one(patch);
  assert.equal(overlap(file, one("@@ -5,2 +5,2 @@\n-old\n+new\n context")), null);
  assert.equal(overlap(file, one(patch, "other.ts")), null);
  assert.equal(overlap(file, one(patch, "app.ts", "fffffff")), "Compare bases");
  assert.equal(overlap(file, one("@@ -6 +6 @@\n-old\n+different")), "Base line 6");
});

test("insertion points match with or without unified context, including newly added files", () => {
  const insertion = one("@@ -2,0 +3 @@\n+new");
  assert.equal(overlap(insertion, one("@@ -2,1 +2,2 @@\n context\n+other")), "Insert after line 2");
  assert.equal(overlap(insertion, one("@@ -3,0 +4 @@\n+later")), null);
  const addition = readPatch(
    diff("@@ -0,0 +1 @@\n+new", "README", "0000000").replace("--- a/README", "--- /dev/null"),
  ).files[0];
  assert.equal(overlap(addition, addition), "Both added this file");
});

test("attribution requires path, line, text, change side and a unique model", () => {
  const change = one(patch).preview[1];
  const tool = { fileName: "/repo/a/app.ts", model: "alpha", diff: patch };
  const match = toolEvidence([tool], "/repo/a");
  assert.equal(match("app.ts", change), "alpha");
  assert.equal(match("app.ts", { ...change, side: "-" }), null);
  assert.equal(match("app.ts", { ...change, text: "altered" }), null);
  assert.equal(match("app.ts", { ...change, number: 5 }), null);
  assert.equal(match("other/app.ts", change), null);
  assert.equal(
    toolEvidence([{ ...tool, diff: diff(patch, "other.ts") }], "/repo/a")("app.ts", change),
    null,
  );
  const ambiguous = toolEvidence([tool, { ...tool, model: "beta" }, tool], "/repo/a");
  assert.equal(ambiguous("app.ts", change), null);
  assert.equal(relativeToolPath("C:\\repo\\a\\app.ts", "C:\\repo\\a"), "app.ts");
  assert.equal(relativeToolPath("/repo/abc/file", "/repo/a"), "/repo/abc/file");
});

test("display truncation and incomplete checkpoint responses are explicit", () => {
  const added = "@@ -0,0 +1,300 @@\n" + "+value\n".repeat(300);
  const file = one(added);
  assert.equal(file.added, 300);
  assert.equal(file.preview.length, 160);
  assert.equal(readPatch(diff(patch) + "\n[truncated]").incomplete, true);
  assert.equal(readPatch("+x\n".repeat(60_000)).incomplete, true);
  assert.equal(readPatch(diff(patch).repeat(260)).files.length, 250);
});

test("test reports count observed commands only, excluding pipelines and misleading text", () => {
  const command = { status: "completed", input: "pnpm test", exitCode: 0 };
  assert.deepEqual(
    testActivity([
      command,
      { ...command, input: "npm run test", exitCode: 1 },
      { ...command, input: "pytest -k test", exitCode: undefined },
      { ...command, input: "echo pnpm test" },
      { ...command, input: "pnpm test || true" },
      { ...command, input: "npm test", status: "interrupted" },
    ]),
    { successful: 1, failed: 1, unknown: 2 },
  );
});
