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
