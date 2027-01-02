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

test("the native and desktop crabs have identical art, colors, faces and assignment rules", () => {
  assert.equal(
    read("./adapters/crab.ts").toString(),
    read("../../managed-desktop/patches/crabs/crab.ts").toString(),
  );
  for (const name of ["crab.ts", "crabPreferences.ts", "AgentCrab.tsx"]) {
    const addition = registry.additions.find((item) => item.path === "src/features/crabs/" + name);
    assert.equal(digest(read(addition.template)), addition.sha256);
  }
});

test("native list variants and Mission Control expose the picker and retain their original actions", () => {
  const rows = adapted("src/features/threads/thread-list-v2-items.tsx");
  assert.match(rows, /const crab = useAgentCrab\(thread, props.project\)/);
  assert.match(read("./adapters/AgentCrab.tsx").toString(), /const icon = useAgentCrab\(thread\);/);
  assert.equal(rows.match(/<CrabArt /g)?.length, 2);
  assert.equal(rows.match(/<ProjectFavicon/g)?.length, 3);
  assert.match(rows, /<ProviderInstanceIcon/);
  assert.match(rows, /name=\{statusLabel.icon\}/);
  assert.match(rows, /if \(!canOperateThread\)[^]*?actions=\{\[\{ id: "agent-icon"[^\]]+\]\}/);
  assert.match(rows, /if \(nativeEvent.event === "agent-icon"\) return editCrab\(\)/);
  assert.match(rows, /accessibilityActions=\{rowAccessibilityActions\}/);
  assert.match(adapted("src/features/settings/SettingsAppearanceRouteScreen.tsx"), /<AgentCrabSettings/);
  assert.match(adapted("src/Stack.tsx"), /AgentCrab: createNativeStackScreen\(\{\s*screen: AgentCrabSheet/);
  const mission = read("./adapters/MissionControlScreen.tsx").toString();
  assert.match(mission, /<AgentCrabIcon thread=\{thread\}/);
  assert.match(mission, /onLongPress=\{editIcon\}/);
  assert.match(mission, /onPress=\{\(\) => open\(item\)\}/);
});

test("native crab motion is foreground-only and never competes with interaction or narration", () => {
  const adapter = read("./adapters/AgentCrab.tsx").toString();
  assert.match(adapter, /pose: crabPose\(thread, thread\.runtime\?\.status === "idle" && backgroundWorkHoldsCompletion\(thread\.pendingBackgroundTasks \?\? \[\]\)\)/);
  assert.match(adapter, /props\.pose === "dance" \|\| props\.pose === "think"/);
  assert.match(adapter, /const moving = active && focused && !reduced/);
  assert.match(adapter, /useReduceMotionEnabled\(\)/);
  assert.match(adapter, /useNativeDriver: true/);
  assert.match(adapter, /isInteraction: false/);
  assert.match(adapter, /return \(\) => animation\.stop\(\)/);
  assert.match(adapter, /accessibilityElementsHidden/);
  assert.doesNotMatch(adapter, /requestAnimationFrame|setInterval|setTimeout/);
});
