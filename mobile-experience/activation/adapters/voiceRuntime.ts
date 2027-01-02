import { requireOptionalNativeModule } from "expo";
import { Platform } from "react-native";
import { acquireAudioSession, activateAudioSession, isAudioSessionOwner, releaseAudioSession } from "../../lib/audioSession";
import { beginForegroundHandoff } from "../../lib/foreground-handoff";
import { uuidv4 } from "../../lib/uuid";

type Speech = {
  speak(id: string, text: string): Promise<boolean>;
  stop(id: string): Promise<void>;
  beginCompletion(id: string): Promise<void>;
  endCompletion(id: string): Promise<void>;
  addListener(name: "onVoiceExpired" | "onVoiceInterrupted" | "onVoiceStarted", handler: (event: { id?: string }) => void): { remove(): void };
};
export const speech = Platform.OS === "ios"
  ? requireOptionalNativeModule<Speech>("BlackcrabSpeech") : null;

// Deliberately session-only. A cold start must not re-arm background capture or
// announce private replies in a new listening environment.
let preferences = { background: false, read: false };
const listeners = new Set<() => void>();
export const voicePreferences = {
  subscribe(listener: () => void) {
    listeners.add(listener);
    return () => { listeners.delete(listener); };
  },
  get: () => preferences,
  update(change: Partial<typeof preferences>) {
    preferences = { ...preferences, ...change };
    for (const listener of listeners) listener();
  },
};

export function beginCompletion(onExpired: () => void) {
  const native = speech;
  if (!native) return () => {};
  const id = uuidv4();
  const releaseHandoff = beginForegroundHandoff();
  let ended = false;
  const finish = () => {
    if (ended) return;
    ended = true;
    releaseHandoff();
    expiry.remove();
    clearTimeout(timeout);
    void native.endCompletion(id).catch(() => {});
  };
  const expire = () => {
    if (ended) return;
    finish();
    onExpired();
  };
  const expiry = native.addListener("onVoiceExpired", (event) => {
    if (event.id === id) expire();
  });
  const timeout = setTimeout(expire, 25_000);
  void native.beginCompletion(id).catch(expire);
  return finish;
}

export function speakReply(text: string, done: () => void, started: () => void) {
  const native = speech!;
  const id = uuidv4();
  const releaseHandoff = beginForegroundHandoff();
  let ended = false;
  const startListener = native.addListener("onVoiceStarted", (event) => {
    if (!ended && event.id === id) started();
  });
  const stop = () => {
    if (ended) return;
    ended = true;
    releaseHandoff();
    startListener.remove();
    clearTimeout(timeout);
    void native.stop(id).catch(() => {});
    void releaseAudioSession(token).catch(() => {});
    done();
  };
  const token = acquireAudioSession("speech", stop);
  const timeout = setTimeout(stop, 5 * 60_000);
  void (async () => {
    if (await activateAudioSession(token) && isAudioSessionOwner(token) && !ended) {
      await native.speak(id, text);
    }
  })().finally(stop).catch(() => {});
  return stop;
}
