import { describe, expect, it, vi } from "vitest";
import { colors, crabSvg, faces, parsePrefs, projectKey, resolveCrab, threadKey } from
  "../.generated/native-ui/apps/mobile/src/features/crabs/crab";
import { createCrabPreferences, editCrabPrefs, resolveRowCrab } from
  "../.generated/native-ui/apps/mobile/src/features/crabs/crabPreferences";

const first = { environmentId: "mac", projectId: "product", id: "abc" };
const second = { ...first, id: "def" };
const otherHost = { ...first, environmentId: "desktop" };
const resolve = (target: typeof first, prefs: ReturnType<typeof parsePrefs>) =>
  resolveCrab(target.environmentId, target.projectId, target.id, prefs);

describe("Agent crabs", () => {
  it("keeps appearance defaults deterministic, scoped and independent of conversation titles", () => {
    const defaults = parsePrefs(null);
    expect(defaults.enabled).toBe(true);
    expect(resolve(first, defaults)).toEqual(resolve(first, parsePrefs(null)));
    expect(resolve(second, defaults).color).toBe(resolve(first, defaults).color);
    expect(threadKey("a:b", "c")).not.toBe(threadKey("a", "b:c"));
    expect(projectKey("a:b", "c")).not.toBe(projectKey("a", "b:c"));
  });

  it("keeps explicit project artwork in Threads without suppressing Mission Control", () => {
    const defaults = parsePrefs(null);
    expect(resolveRowCrab(first, defaults, { projectIcon: { kind: "emoji", emoji: "🎨" } })).toBeNull();
    expect(resolveRowCrab(first, defaults, { faviconPath: "public/favicon.ico" })).toBeNull();
    expect(resolveRowCrab(first, defaults, { projectIcon: null, faviconPath: null })).toEqual(resolve(first, defaults));
    expect(resolveRowCrab(first, defaults)).toEqual(resolve(first, defaults));
  });

  it("prioritizes deliberate overrides and restores artwork when the last override is cleared", () => {
    const artwork = { faviconPath: "brand.svg" };
    for (const [field, value] of [["color", "Sky"], ["face", "Sunny"], ["project", "Honey"]] as const) {
      const prefs = editCrabPrefs(parsePrefs(null), { field, value, target: first });
      expect(resolveRowCrab(first, prefs, artwork)).toEqual(resolve(first, prefs));
      expect(resolveRowCrab(second, prefs, artwork)).toEqual(field === "project" ? resolve(second, prefs) : null);
      expect(resolveRowCrab(otherHost, prefs, artwork)).toBeNull();
      expect(resolveRowCrab(first, { ...prefs, enabled: false }, artwork)).toBeNull();
      const reset = editCrabPrefs(prefs, { field, value: null, target: first });
      expect(resolveRowCrab(first, reset, artwork)).toBeNull();
    }
  });

  it("supports separate project, color and expression resets without discarding other choices", () => {
    const defaults = parsePrefs(null);
    let prefs = editCrabPrefs(defaults, { field: "project", value: "Sky", target: first });
    prefs = editCrabPrefs(prefs, { field: "color", value: "Mint", target: first });
    prefs = editCrabPrefs(prefs, { field: "face", value: "Wink", target: first });
    expect(resolve(first, prefs)).toEqual({ color: "Mint", face: "Wink" });
    expect(resolve(second, prefs).color).toBe("Sky");
    expect(resolve(otherHost, prefs)).toEqual(resolve(otherHost, defaults));
    prefs = editCrabPrefs(prefs, { field: "color", value: null, target: first });
    expect(resolve(first, prefs)).toEqual({ color: "Sky", face: "Wink" });
    prefs = editCrabPrefs(prefs, { field: "face", value: null, target: first });
    prefs = editCrabPrefs(prefs, { field: "project", value: null, target: first });
    expect(prefs).toEqual(defaults);
    expect(defaults.agents).toEqual({});
  });

  it("loads once across recycled rows, serializes changes and restores after a restart", async () => {
    let raw: string | null = null;
    const storage = {
      getItem: vi.fn(async () => raw),
      setItem: vi.fn(async (_key: string, next: string) => { raw = next; }),
    };
    const store = createCrabPreferences(storage);
    const stop = store.subscribe(() => {});
    store.subscribe(() => {});
    stop();
    await Promise.all([
      store.edit({ field: "project", value: "Rose", target: first }),
      store.edit({ field: "face", value: "Dreamy", target: first }),
      store.edit({ field: "enabled", value: false }),
    ]);
    expect(storage.getItem).toHaveBeenCalledTimes(1);
    const restarted = createCrabPreferences(storage);
    await restarted.load();
    expect(restarted.snapshot().prefs.enabled).toBe(false);
    await restarted.edit({ field: "enabled", value: true });
    expect(resolve(first, restarted.snapshot().prefs)).toEqual({ color: "Rose", face: "Dreamy" });
  });

  it("preserves unreadable bytes, allows a retry and rolls back a failed write", async () => {
    const storage = {
      getItem: vi.fn().mockResolvedValueOnce("{").mockResolvedValue(null),
      setItem: vi.fn().mockRejectedValueOnce(new Error("disk full")).mockResolvedValue(undefined),
    };
    const store = createCrabPreferences(storage);
    await store.load();
    await store.edit({ field: "enabled", value: false });
    expect(store.snapshot().state).toBe("read-error");
    expect(storage.setItem).not.toHaveBeenCalled();
    await store.load();
    await store.edit({ field: "enabled", value: false });
    expect(store.snapshot()).toMatchObject({ state: "write-error", prefs: { enabled: true } });
    await store.edit({ field: "enabled", value: false });
    expect(store.snapshot()).toMatchObject({ state: "ready", prefs: { enabled: false } });
  });

  it("uses only offline, fixed artwork, including for unexpected values in preferences", () => {
    const artwork = colors.flatMap((color) => faces.map((face) => crabSvg(color, face)));
    expect(new Set(artwork).size).toBe(colors.length * faces.length);
    for (const svg of artwork) {
      expect(svg).toContain('viewBox="0 0 64 56"');
      expect(svg).not.toMatch(/<image|<script|href=|url\(/);
    }
    expect(crabSvg("<image>", "<script>")).toEqual(crabSvg("Coral", "Sunny"));
  });
});
