import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { applyRecordedAdapter, digest } from "./generator.mjs";

const read = (path) => readFileSync(new URL(path, import.meta.url));
const registry = JSON.parse(read("./registry.json"));
function adapted(path) {
  return applyRecordedAdapter(
    read("../../vendor/t3-mobile/apps/mobile/" + path),
    registry.adapters.find((item) => item.path === path),
  ).toString();
}

test("Threads and its native sidebar both expose the registered Mission Control route", () => {
  const home = adapted("src/features/home/HomeScreen.tsx");
  const sidebar = adapted("src/features/threads/ThreadNavigationSidebar.tsx");
  const stack = adapted("src/Stack.tsx");
  assert.match(home, /<MissionControlEntry threads=\{props.threads\} now=\{now\}/);
  assert.match(sidebar, /<MissionControlEntry threads=\{threads\} now=\{now\}/);
  assert.match(stack, /MissionControl: createNativeStackScreen\(\{\s*screen: MissionControlScreen,/);
  assert.match(stack, /Thread: createNativeStackScreen/);
  for (const name of ["MissionControlScreen.tsx", "missionControl.ts"]) {
    const addition = registry.additions.find((item) => item.path === "src/features/mission/" + name);
    assert.equal(digest(read(addition.template)), addition.sha256);
  }
});

test("desktop and mobile share the same scoped working subagent selection and press checks", () => {
  function selector(path) {
    const source = read(path).toString();
    const offset = source.indexOf("function workingParent(");
    assert.notEqual(offset, -1);
    return source.slice(offset);
  }
  assert.equal(
    selector("./adapters/missionControl.ts"),
    selector("../../managed-desktop/patches/mission/missionRows.ts"),
  );
});
