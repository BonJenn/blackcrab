import { beforeEach, expect, it, vi } from "vitest";
import { recordVideo, videoMessageTooLarge } from "./attachments";

const camera = vi.hoisted(() => ({
  requestCameraPermissionsAsync: vi.fn(),
  launchCameraAsync: vi.fn(),
  UIImagePickerControllerQualityType: { Medium: 1 },
}));
const files = vi.hoisted(() => ({ getInfoAsync: vi.fn(), readAsStringAsync: vi.fn() }));
vi.mock("expo-document-picker", () => ({}));
vi.mock("expo-audio", () => ({
  AudioModule: {},
  setAudioModeAsync: async () => {},
  setIsAudioActiveAsync: async () => {},
  requestRecordingPermissionsAsync: async () => ({ granted: true }),
}));
vi.mock("expo-file-system/legacy", () => files);
vi.mock("expo-image-picker", () => camera);

const uri = "file:///cache/capture.mov";
beforeEach(() => {
  vi.resetAllMocks();
  camera.requestCameraPermissionsAsync.mockResolvedValue({ granted: true });
  camera.launchCameraAsync.mockResolvedValue({
    canceled: false,
    assets: [{ uri, type: "video", fileName: "clip.mov", mimeType: "video/quicktime" }],
  });
  files.getInfoAsync.mockResolvedValue({ exists: true, isDirectory: false, size: 3 });
  files.readAsStringAsync.mockResolvedValue("YWJj");
});

it("encodes a camera recording as a legacy file attachment with the original video type", async () => {
  expect(await recordVideo()).toEqual({
    name: "clip.mov", mimeType: "video/quicktime", dataBase64: "YWJj",
  });
  expect(camera.launchCameraAsync).toHaveBeenCalledWith(expect.objectContaining({
    mediaTypes: ["videos"], videoMaxDuration: 30, base64: false,
  }));
  expect(files.getInfoAsync).toHaveBeenCalledWith(uri);
  expect(files.readAsStringAsync).toHaveBeenCalledWith(uri, { encoding: "base64" });
});

it("leaves the legacy composer unchanged on cancellation", async () => {
  camera.launchCameraAsync.mockResolvedValue({ canceled: true, assets: null });
  expect(await recordVideo()).toBeNull();
  expect(files.getInfoAsync).not.toHaveBeenCalled();
  expect(files.readAsStringAsync).not.toHaveBeenCalled();
});

it("rejects oversized clips before reading them into memory", async () => {
  files.getInfoAsync.mockResolvedValue({ exists: true, size: 8 * 1024 * 1024 + 1 });
  await expect(recordVideo()).rejects.toThrow(/8 MB/);
  expect(files.readAsStringAsync).not.toHaveBeenCalled();
});

it.each([{ exists: false }, { exists: true, size: 0 }, { exists: true, isDirectory: true, size: 1 }])(
  "does not stage an invalid recording (%o)", async info => {
    files.getInfoAsync.mockResolvedValue(info);
    await expect(recordVideo()).rejects.toThrow(/Could not read the video/);
    expect(files.readAsStringAsync).not.toHaveBeenCalled();
  },
);

it("does not leak a native file path if reading the clip fails", async () => {
  files.readAsStringAsync.mockRejectedValue(new Error(uri));
  await expect(recordVideo()).rejects.toThrow("Could not read the video. Try recording it again.");
});

it("limits the entire legacy video message before the relay encodes it a second time", () => {
  const clip = { name: "clip.mov", mimeType: "video/quicktime", dataBase64: "A".repeat(6 * 1024 * 1024) };
  const photo = { ...clip, name: "photo.jpg", mimeType: "image/jpeg" };
  expect(videoMessageTooLarge("Send", [clip])).toBe(false);
  expect(videoMessageTooLarge("Send", [photo, clip])).toBe(true);
  expect(videoMessageTooLarge("Send", [photo, photo])).toBe(false);
});
