import assert from "node:assert/strict";
import test from "node:test";
import {
  colors,
  faces,
  parsePrefs,
  projectKey,
  resolveCrab,
  threadKey,
  crabSvg,
  crabPose,
} from "./patches/crabs/crab.ts";

test("automatic shells group a project while faces remain stable across moves and renames", () => {
  const prefs = parsePrefs(null);
  const one = resolveCrab("host", "project", "one", prefs);
  const peers = Array.from({ length: 40 }, (_, i) =>
    resolveCrab("host", "project", String(i), prefs),
  );
  assert.ok(peers.every(({ color }) => color === one.color));
  assert.equal(new Set(peers.map(({ face }) => face)).size, faces.length);
  assert.equal(resolveCrab("host", "moved", "one", prefs).face, one.face);
  assert.notEqual(projectKey("ab", "c:d"), projectKey("ab:c", "d"));
  assert.notEqual(threadKey("ab", "c:d"), threadKey("ab:c", "d"));
});

test("preferences have separate project and thread scopes with local overrides", () => {
  const defaults = parsePrefs(null);
  const prefs = parsePrefs(
    JSON.stringify({
      enabled: false,
      projects: { [projectKey("mac", "a")]: "Mint" },
      agents: {
        [threadKey("mac", "one")]: { face: "Scout", color: "Violet" },
        [threadKey("mac", "two")]: { face: "Dreamy" },
      },
    }),
  );
  assert.equal(prefs.enabled, false);
  assert.deepEqual(resolveCrab("mac", "a", "one", prefs), { face: "Scout", color: "Violet" });
  assert.deepEqual(resolveCrab("mac", "a", "two", prefs), { face: "Dreamy", color: "Mint" });
  assert.deepEqual(
    resolveCrab("remote", "a", "one", prefs),
    resolveCrab("remote", "a", "one", defaults),
  );
  assert.deepEqual(parsePrefs(JSON.stringify(prefs)), prefs);
});

test("damaged settings cannot inject markup or external images into crab artwork", () => {
  const id = threadKey("env", "id");
  const invalid = '"><image href="https://invalid.example">';
  assert.deepEqual(parsePrefs("{"), parsePrefs(null));
  assert.deepEqual(
    parsePrefs(
      JSON.stringify({
        projects: { [id]: invalid },
        agents: { [id]: { color: "toString", face: invalid } },
      }),
    ),
    parsePrefs(null),
  );
  assert.equal(crabSvg("__proto__", invalid), crabSvg("Coral", "Sunny"));
  const icons = new Set(colors.flatMap((color) => faces.map((face) => crabSvg(color, face))));
  assert.equal(icons.size, 48);
  for (const svg of icons) {
    assert.match(svg, /viewBox="0 0 64 56"/);
    assert.doesNotMatch(svg, /<(?:script|image|foreignObject)|href=|url\(/i);
  }
});

test("only ongoing work dances and explicit requests always take precedence", () => {
  const running = { runtime: { status: "running", activeRunId: "now" } };
  assert.equal(crabPose(running), "dance");
  assert.equal(crabPose({ ...running, blockedOnThreadWait: true }), "think");
  for (const status of ["preparing", "starting", "queued", "waiting"]) {
    assert.equal(crabPose({ runtime: { status } }), "think");
  }
  for (const flags of [
    { hasPendingApprovals: true },
    { hasPendingUserInput: true },
    { pendingSubagentRequest: "approval" },
    { pendingSubagentRequest: "user_input" },
    { pendingGuestMessageCount: 1 },
  ]) {
    assert.equal(crabPose({ ...running, ...flags }), "still");
  }
  const ended = { status: "running", turnEnded: true, runId: "now" };
  assert.equal(crabPose({ ...running, latestRun: ended }), "relax");
  assert.equal(crabPose({ ...running, latestRun: { ...ended, runId: "old" } }), "dance");
});

test("resting crabs sleep on idle and keep their assigned identity on wake", () => {
  assert.equal(crabPose({}), "still");
  assert.equal(crabPose({ runtime: null, latestRun: null }), "sleep");
  assert.equal(crabPose({ runtime: { status: "idle" } }), "sleep");
  assert.equal(crabPose({ runtime: { status: "idle" } }, true), "think");
  const done = { runtime: null, latestRun: { status: "completed" } };
  assert.equal(crabPose(done), "relax");
  assert.equal(crabPose({ ...done, settledOverride: "settled" }), "sleep");
  assert.equal(crabPose({ ...done, hasActionableProposedPlan: true }), "still");
  for (const status of ["failed", "interrupted"]) {
    assert.equal(crabPose({ runtime: { status } }), "still");
  }
  const normal = crabSvg("Sky", "Starry");
  const relaxed = crabSvg("Sky", "Starry", "relax");
  const sleeping = crabSvg("Sky", "Starry", "sleep");
  assert.equal(new Set([normal, relaxed, sleeping]).size, 3);
  assert.match(sleeping, /#64c6ff/);
  assert.doesNotMatch(sleeping, /#fff4a6/);
  assert.match(relaxed, /#fff4a6/);
  assert.equal(crabSvg("Sky", "Starry", "dance"), normal);
});
