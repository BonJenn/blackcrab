import "../src/index.css";
import { expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";
import { render } from "../test/render";
import { scopedThreadKey } from "@t3tools/client-runtime/environment";
import {
  VoiceSetupButton,
  ReplyControls,
  ReadMessage,
  useSpokenReplies,
} from "../src/components/voice/ReplyVoice";
import { beginVoiceCapture, voiceSnapshot } from "../src/components/voice/spokenReplies";

const navigate = vi.hoisted(() => vi.fn());
vi.mock("@tanstack/react-router", async (importOriginal) => ({
  ...(await importOriginal()),
  useNavigate: () => navigate,
}));
const button = (name) => page.getByRole("button", { name, exact: true });
const thread = { environmentId: "machine-a", threadId: "thread" };
const reply = {
  id: "message",
  role: "assistant",
  runId: "run",
  text: "Finished",
  streaming: false,
};
function Voice({ status = "completed", active = thread }) {
  useSpokenReplies(
    scopedThreadKey(active),
    { runId: "run", status },
    [{ kind: "message", message: reply }],
    true,
  );
  return (
    <>
      <VoiceSetupButton />
      <ReplyControls thread={active} />
      <ReadMessage thread={active} id={reply.id} text={reply.text} />
    </>
  );
}
it("offers voice setup without recording and uses only local voices for explicit and automatic playback", async () => {
  const engine = new EventTarget();
  const parts = [];
  const cancel = vi.fn();
  Object.assign(engine, {
    cancel,
    getVoices: () => [
      { default: true, lang: "en-US", localService: false },
      { lang: "en-GB", localService: true },
    ],
    speak: (part) => parts.push(part),
  });
  vi.stubGlobal("speechSynthesis", engine);
  vi.stubGlobal(
    "SpeechSynthesisUtterance",
    class {
      constructor(text) {
        this.text = text;
      }
    },
  );
  try {
    await using screen = await render(<Voice />);
    await button("Set up voice input").click();
    expect(navigate).toHaveBeenCalledWith({
      to: "/settings/voice",
      hash: "voice-transcription-destination",
    });
    await button("Read this reply aloud").click();
    expect(parts[0].voice.localService).toBe(true);
    expect(parts[0].text).toBe("Finished");
    await button("Stop reading aloud").click();
    expect(cancel).toHaveBeenCalledOnce();
    await button("Read new replies aloud in this thread").click();
    expect(parts).toHaveLength(1);
    await screen.rerender(<Voice status="running" />);
    await screen.rerender(<Voice />);
    await expect.element(button("Stop reading aloud")).toBeVisible();
    expect(parts).toHaveLength(2);
    const release = beginVoiceCapture();
    try {
      await expect.element(button("Read this reply aloud")).toBeDisabled();
      expect(cancel).toHaveBeenCalledTimes(2);
    } finally {
      release();
    }
    await screen.rerender(<Voice active={{ ...thread, environmentId: "machine-b" }} />);
    expect(voiceSnapshot().enabled).toBe(null);
    expect(parts).toHaveLength(2);
  } finally {
    vi.unstubAllGlobals();
  }
});
