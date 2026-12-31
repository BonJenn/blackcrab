import { beforeEach, expect, it, vi } from "vitest";
import { PROVIDER_SEND_TURN_MAX_ATTACHMENTS } from "@t3tools/contracts";
import { pickComposerImages, pickComposerMedia } from "../.generated/native-ui/apps/mobile/src/lib/composerImages";
import { isForegroundHandoffActive } from "../.generated/native-ui/apps/mobile/src/lib/foreground-handoff";
import { ComposerAttachmentButton } from "../.generated/native-ui/apps/mobile/src/features/threads/ComposerAttachmentButton";

const picker = vi.hoisted(() => ({
  requestCameraPermissionsAsync: vi.fn(),
  launchCameraAsync: vi.fn(),
  launchImageLibraryAsync: vi.fn(),
}));
vi.mock("expo-image-picker", () => picker);
vi.mock("expo-crypto", () => ({ randomUUID: () => "photo-id" }));
vi.mock("expo-file-system", () => ({
  File: class {
    size = 3;
    async base64() { return "YWJj"; }
  },
}));
vi.mock("../.generated/native-ui/apps/mobile/src/lib/composerImageFit", () => ({
  fitComposerImage: async () => null,
}));
vi.mock("react-native", () => ({ Pressable: "Pressable" }));
vi.mock("../.generated/native-ui/apps/mobile/src/components/ui/AppSymbol", () => ({ SymbolView: "SymbolView" }));
vi.mock("../.generated/native-ui/apps/mobile/src/components/ui/Menu", () => ({ Menu: "Menu" }));
vi.mock("../.generated/native-ui/apps/mobile/src/components/ui/useAndroidControlSizing", () => ({
  useAndroidControlSizing: () => ({ scale: 1 }),
}));

const camera = { existingCount: 0, source: "camera" } as const;

beforeEach(() => {
  vi.resetAllMocks();
  picker.requestCameraPermissionsAsync.mockResolvedValue({ granted: true });
});

it("offers camera and library with or without file support and respects the draft lock", () => {
  const onPickMedia = vi.fn();
  const onPickFiles = vi.fn();
  const images = ComposerAttachmentButton({ onPickMedia });
  expect(images.props.actions.map((a: { title: string }) => a.title)).toEqual(["Take Photo", "Photo Library"]);
  images.props.onPressAction({ nativeEvent: { event: "camera" } });
  expect(onPickMedia).toHaveBeenCalledWith("camera");
  const all = ComposerAttachmentButton({ onPickMedia, onPickFiles });
  expect(all.props.actions).toContainEqual(expect.objectContaining({ id: "files" }));
  all.props.onPressAction({ nativeEvent: { event: "photos" } });
  all.props.onPressAction({ nativeEvent: { event: "files" } });
  expect(onPickMedia).toHaveBeenLastCalledWith("library");
  expect(onPickFiles).toHaveBeenCalledOnce();
  expect(ComposerAttachmentButton({ disabled: true, onPickMedia }).props.disabled).toBe(true);
});

it("uses the camera alone and converts the captured photo into a previewable attachment", async () => {
  picker.launchCameraAsync.mockImplementation(async () => {
    expect(isForegroundHandoffActive()).toBe(true);
    return {
      canceled: false,
      assets: [{ uri: "file:///capture.jpg", type: "image", mimeType: "image/jpeg", fileName: null }],
    };
  });
  const result = await pickComposerImages(camera);
  expect(result.error).toBeNull();
  expect(result.images).toMatchObject([{
    type: "image", previewUri: "file:///capture.jpg", dataUrl: "data:image/jpeg;base64,YWJj",
  }]);
  expect(picker.launchCameraAsync).toHaveBeenCalledWith(expect.objectContaining({ mediaTypes: ["images"] }));
  expect(picker.launchImageLibraryAsync).not.toHaveBeenCalled();
  expect(isForegroundHandoffActive()).toBe(false);
});

it("leaves the draft unchanged on cancellation and releases the foreground guard", async () => {
  picker.launchCameraAsync.mockResolvedValue({ canceled: true, assets: null });
  expect(await pickComposerMedia(camera)).toEqual({ attachments: [], error: null });
  expect(isForegroundHandoffActive()).toBe(false);
});

it("explains denied camera access without opening a picker", async () => {
  picker.requestCameraPermissionsAsync.mockResolvedValue({ granted: false });
  expect(await pickComposerMedia(camera)).toEqual({ attachments: [], error: expect.stringMatching(/Settings/) });
  expect(picker.launchCameraAsync).not.toHaveBeenCalled();
  expect(picker.launchImageLibraryAsync).not.toHaveBeenCalled();
  expect(isForegroundHandoffActive()).toBe(false);
});

it("handles unavailable cameras without exposing native errors", async () => {
  picker.launchCameraAsync.mockRejectedValue(new Error("native failure"));
  expect(await pickComposerMedia(camera)).toEqual({ attachments: [], error: expect.stringMatching(/open the camera/) });
  expect(isForegroundHandoffActive()).toBe(false);
});

it("checks attachment capacity before requesting permission", async () => {
  const result = await pickComposerMedia({ ...camera, existingCount: PROVIDER_SEND_TURN_MAX_ATTACHMENTS });
  expect(result.error).toMatch(/attach up to/);
  expect(picker.requestCameraPermissionsAsync).not.toHaveBeenCalled();
});

it("keeps multi-select and video support for library picks without camera permission", async () => {
  picker.launchImageLibraryAsync.mockResolvedValue({ canceled: true });
  await pickComposerMedia({ source: "library", existingCount: 1, maxVideoBytes: 1024 });
  expect(picker.launchImageLibraryAsync).toHaveBeenCalledWith(expect.objectContaining({
    allowsMultipleSelection: true, mediaTypes: ["images", "videos"],
    selectionLimit: PROVIDER_SEND_TURN_MAX_ATTACHMENTS - 1,
  }));
  expect(picker.requestCameraPermissionsAsync).not.toHaveBeenCalled();
});
