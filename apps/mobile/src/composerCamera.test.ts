import { beforeEach, expect, it, vi } from "vitest";
import { PROVIDER_SEND_TURN_MAX_ATTACHMENTS } from "@t3tools/contracts";
import { composerStripAttachments, pickComposerImages, pickComposerMedia } from "../.generated/native-ui/apps/mobile/src/lib/composerImages";
import { isForegroundHandoffActive } from "../.generated/native-ui/apps/mobile/src/lib/foreground-handoff";
import { ComposerAttachmentButton } from "../.generated/native-ui/apps/mobile/src/features/threads/ComposerAttachmentButton";
import { canUploadComposerAttachment } from "../.generated/native-ui/apps/mobile/src/lib/composerAttachmentUploadQueue";
import {
  acquireAudioSession, isAudioSessionOwner, releaseAudioSession,
} from "../.generated/native-ui/apps/mobile/src/lib/audioSession";

const picker = vi.hoisted(() => ({
  requestCameraPermissionsAsync: vi.fn(),
  UIImagePickerControllerQualityType: { Medium: 1 },
  launchCameraAsync: vi.fn(),
  launchImageLibraryAsync: vi.fn(),
}));
vi.mock("expo-image-picker", () => picker);
vi.mock("expo-crypto", () => ({ randomUUID: () => "photo-id" }));
const mic = vi.hoisted(() => vi.fn());
vi.mock("expo-audio", () => ({
  AudioModule: {},
  requestRecordingPermissionsAsync: mic,
  setAudioModeAsync: async () => {},
  setIsAudioActiveAsync: async () => {},
}));
const files = vi.hoisted(() => ({ copy: vi.fn(), base64: vi.fn(), size: vi.fn() }));
vi.mock("expo-file-system", () => ({
  FileMode: { ReadOnly: "r", WriteOnly: "w" },
  Paths: { document: { uri: "file:///documents" } },
  Directory: class {
    uri: string;
    constructor(root: { uri: string }, name: string) { this.uri = root.uri + "/" + name; }
    create() {}
  },
  File: class {
    uri: string;
    constructor(root: string | { uri: string }, name?: string) {
      this.uri = typeof root === "string" ? root : root.uri + "/" + name;
    }
    get size() { return files.size(this.uri); }
    async copy(destination: { uri: string }) { files.copy(this.uri, destination.uri); }
    async base64() { return files.base64(); }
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
  mic.mockResolvedValue({ granted: true });
  files.size.mockReturnValue(3);
  files.base64.mockReturnValue("YWJj");
});

it("offers camera and library with or without file support and respects the draft lock", () => {
  const onPickMedia = vi.fn();
  const onPickFiles = vi.fn();
  const images = ComposerAttachmentButton({ onPickMedia });
  expect(images.props.actions.map((a: { title: string }) => a.title)).toEqual(["Take Photo", "Photo Library"]);
  images.props.onPressAction({ nativeEvent: { event: "camera" } });
  expect(onPickMedia).toHaveBeenCalledWith("camera");
  const all = ComposerAttachmentButton({ onPickMedia, onPickFiles });
  expect(all.props.actions.map((a: { id: string }) => a.id)).toEqual(["camera", "photos", "files"]);
  const onRecordVideo = vi.fn();
  const videoMenu = ComposerAttachmentButton({ onPickMedia, onPickFiles, onRecordVideo });
  expect(videoMenu.props.actions.map((a: { title: string }) => a.title)).toEqual([
    "Take Photo", "Record Video", "Photo Library", "Choose Files",
  ]);
  videoMenu.props.onPressAction({ nativeEvent: { event: "video" } });
  expect(onRecordVideo).toHaveBeenCalledOnce();
  expect(onPickMedia).toHaveBeenCalledTimes(1);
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
  expect(mic).not.toHaveBeenCalled();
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
  expect(mic).not.toHaveBeenCalled();
});

it("keeps multi-select and video support for library picks without camera permission", async () => {
  picker.launchImageLibraryAsync.mockResolvedValue({ canceled: true });
  await pickComposerMedia({ source: "library", existingCount: 1, maxVideoBytes: 1024 });
  expect(picker.launchImageLibraryAsync).toHaveBeenCalledWith(expect.objectContaining({
    allowsMultipleSelection: true, mediaTypes: ["images", "videos"],
    selectionLimit: PROVIDER_SEND_TURN_MAX_ATTACHMENTS - 1,
  }));
  expect(picker.requestCameraPermissionsAsync).not.toHaveBeenCalled();
  expect(mic).not.toHaveBeenCalled();
});

const video = { source: "video", existingCount: 0, maxVideoBytes: 1024 } as const;

it.each([
  ["clip.MOV", "video/quicktime"],
  ["clip.mp4", "video/mp4"],
])("copies %s to the preview strip without base64 or library access", async (name, mimeType) => {
  const uri = "file:///camera/" + name;
  const stopReading = vi.fn();
  acquireAudioSession("speech", stopReading);
  picker.launchCameraAsync.mockImplementation(async () => {
    expect(isForegroundHandoffActive()).toBe(true);
    expect(isAudioSessionOwner(acquireAudioSession("speech"))).toBe(false);
    return { canceled: false, assets: [{ uri, type: "video", fileName: null }] };
  });
  const { attachments, error } = await pickComposerMedia(video);
  expect(error).toBeNull();
  expect(stopReading).toHaveBeenCalledOnce();
  expect(mic).toHaveBeenCalledOnce();
  expect(picker.launchCameraAsync).toHaveBeenCalledWith({
    mediaTypes: ["videos"], base64: false, videoQuality: 1, videoMaxDuration: 60,
  });
  const fileUri = "file:///documents/t3-composer-attachments/photo-id-" + name;
  expect(files.copy).toHaveBeenCalledWith(uri, fileUri);
  expect(files.base64).not.toHaveBeenCalled();
  expect(picker.launchImageLibraryAsync).not.toHaveBeenCalled();
  expect(canUploadComposerAttachment(attachments[0], {
    environment: { capabilities: { fileAttachments: { maxUploadBytes: video.maxVideoBytes } } },
  })).toBe(true);
  expect(composerStripAttachments(attachments)).toEqual([{
    type: "file", id: "photo-id", name, fileUri, mimeType, sizeBytes: 3,
  }]);
  expect(isForegroundHandoffActive()).toBe(false);
});

it("requires a file-capable host and an available slot before opening the video camera", async () => {
  const unsupported = await pickComposerMedia({ source: "video", existingCount: 0 });
  expect(unsupported.error).toMatch(/unavailable/);
  const full = await pickComposerMedia({ ...video, existingCount: PROVIDER_SEND_TURN_MAX_ATTACHMENTS });
  expect(full.error).toMatch(/attach up to/);
  expect(picker.requestCameraPermissionsAsync).not.toHaveBeenCalled();
  expect(mic).not.toHaveBeenCalled();
});

it("keeps an ongoing dictation in another thread in control of the microphone", async () => {
  const recording = acquireAudioSession("recording");
  try {
    expect((await pickComposerMedia(video)).error).toMatch(/Finish recording/);
    expect(isAudioSessionOwner(recording)).toBe(true);
    expect(picker.requestCameraPermissionsAsync).not.toHaveBeenCalled();
  } finally {
    await releaseAudioSession(recording);
  }
});

it("checks camera then microphone permission, and restores audio and foreground on cancel", async () => {
  picker.requestCameraPermissionsAsync.mockResolvedValueOnce({ granted: false });
  expect((await pickComposerMedia(video)).error).toMatch(/camera.*Settings/);
  expect(mic).not.toHaveBeenCalled();
  mic.mockResolvedValueOnce({ granted: false });
  expect((await pickComposerMedia(video)).error).toMatch(/microphone.*Settings/);
  expect(picker.launchCameraAsync).not.toHaveBeenCalled();
  picker.launchCameraAsync.mockResolvedValue({ canceled: true, assets: null });
  expect(await pickComposerMedia(video)).toEqual({ attachments: [], error: null });
  expect(files.copy).not.toHaveBeenCalled();
  expect(isForegroundHandoffActive()).toBe(false);
  const playback = acquireAudioSession("playback");
  expect(isAudioSessionOwner(playback)).toBe(true);
  await releaseAudioSession(playback);
});

it("rejects failed, non-video and oversized camera results without creating a draft file", async () => {
  picker.launchCameraAsync.mockRejectedValueOnce(new Error("private native details"));
  expect((await pickComposerMedia(video)).error).toMatch(/^Could not open the video camera/);
  picker.launchCameraAsync.mockResolvedValueOnce({
    canceled: false, assets: [{ type: "image", uri: "file:///capture.jpg" }],
  });
  expect((await pickComposerMedia(video)).error).toMatch(/Could not read/);
  files.size.mockReturnValue(1025);
  picker.launchCameraAsync.mockResolvedValueOnce({
    canceled: false, assets: [{ type: "video", uri: "file:///capture.mov", fileSize: 10 }],
  });
  const oversized = await pickComposerMedia(video);
  expect(oversized.attachments).toEqual([]);
  expect(oversized.error).toMatch(/limit|larger|exceed/i);
  expect(files.copy).not.toHaveBeenCalled();
  expect(isForegroundHandoffActive()).toBe(false);
});
