import { videoMimeType } from "@t3tools/shared/video";
import { requestRecordingPermissionsAsync } from "expo-audio";
import type * as ImagePicker from "expo-image-picker";
import { withVideoRecording } from "./audioSession";

type RecordedVideo = ImagePicker.ImagePickerAsset & { fileName: string; mimeType: string };

export function captureVideo(
  picker: typeof ImagePicker,
  maxSeconds: number,
): Promise<RecordedVideo | null> {
  return withVideoRecording(() => openVideoCamera(picker, maxSeconds));
}

/** Use a video-only intent. Android opens the still camera for a mixed media request. */
async function openVideoCamera(
  picker: typeof ImagePicker,
  maxSeconds: number,
): Promise<RecordedVideo | null> {
  const camera = await picker.requestCameraPermissionsAsync().catch(() => null);
  if (!camera?.granted) {
    throw new Error("Allow camera access for Blackcrab in Settings to record video.");
  }
  const microphone = await requestRecordingPermissionsAsync().catch(() => null);
  if (!microphone?.granted) {
    throw new Error("Allow microphone access for Blackcrab in Settings to record video with sound.");
  }

  const result = await picker.launchCameraAsync({
    mediaTypes: ["videos"],
    videoQuality: picker.UIImagePickerControllerQualityType.Medium,
    videoMaxDuration: maxSeconds,
    base64: false,
  }).catch(() => {
    throw new Error("Could not open the video camera. Try again or choose a video from Files.");
  });
  if (result.canceled) return null;

  const clip = result.assets[0];
  if (!clip?.uri || (clip.type != null && clip.type !== "video")) {
    throw new Error("Could not read the video. Try recording it again.");
  }
  // iOS often omits fileName for a new QuickTime movie. Keep the container
  // extension so both the draft preview and the host can identify the clip.
  const localName = clip.uri.split(/[?#]/, 1)[0].split("/").pop() || "";
  const name = clip.fileName?.trim() || localName;
  const mimeType = videoMimeType({
    name: name.includes(".") ? name : localName,
    mimeType: clip.mimeType ?? "",
  });
  if (!mimeType) throw new Error("Could not identify the video format. Try recording it again.");
  const extension = mimeType === "video/quicktime" ? ".mov" : mimeType === "video/mp4" ? ".mp4" : "";
  const fileName = name.includes(".") ? name : `video-${Date.now()}${extension}`;
  return { ...clip, type: "video", mimeType, fileName };
}
